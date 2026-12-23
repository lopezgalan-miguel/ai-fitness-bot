import { generateText } from "ai";
import { APICallError } from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { beforeEach, describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import { openDatabase } from "../../../storage/db.ts";
import { UsageRepo } from "../../../storage/repos/usage-repo.ts";
import { scriptedModel, textResult } from "../../../../tests/helpers/mock-model.ts";
import { userFacingError } from "../errors.ts";
import { createSpend, SpendLimitError, type SpendDeps } from "../spend.ts";

let deps: SpendDeps;
let clock: Date;
beforeEach(() => {
  clock = new Date("2026-01-15T12:00:00Z");
  deps = {
    usage: new UsageRepo(openDatabase(":memory:"), 111111111),
    dailyCallLimit: 3, maxTurnTokens: 1000, timezone: "Europe/Madrid", now: () => clock, logger: createLogger("error", () => {}),
  };
});
const answers = (count: number, tokens = { input: 100, output: 20 }) => scriptedModel(Array.from({ length: count }, () => textResult("ok", tokens)));
const call = (model: Parameters<typeof generateText>[0]["model"]) => generateText({ model, prompt: "hola" });

describe("spend", () => {
  it("counts the calls and tokens of each agent, and cuts all of them at the daily limit", async () => {
    const spend = createSpend(deps);
    const inner = answers(5);
    const manager = spend.meter("manager", inner);
    const trainer = spend.meter("trainer", answers(5, { input: 200, output: 10, cacheRead: 150 } as never));
    await call(manager);
    await call(trainer);
    await call(manager);
    await expect(call(trainer)).rejects.toThrow(SpendLimitError);
    await expect(call(manager)).rejects.toThrow(SpendLimitError);
    expect(inner.doGenerateCalls).toHaveLength(2);
    expect(deps.usage.ofDay("2026-01-15")).toEqual([
      { agent: "manager", calls: 2, failures: 0, inputTokens: 200, cacheReadTokens: 0, outputTokens: 40 },
      { agent: "trainer", calls: 1, failures: 0, inputTokens: 200, cacheReadTokens: 150, outputTokens: 10 },
    ]);
  });

  it("does not let calls at the same time go over it", async () => {
    const spend = createSpend(deps);
    const inner = answers(6);
    const results = await Promise.allSettled(Array.from({ length: 6 }, () => call(spend.meter("dietitian", inner))));
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(3);
    expect(inner.doGenerateCalls).toHaveLength(3);
  });

  it("survives a restart, and starts again at midnight in Madrid", async () => {
    await call(createSpend(deps).meter("manager", answers(1)));
    await call(createSpend(deps).meter("manager", answers(1)));
    await call(createSpend(deps).meter("manager", answers(1)));
    clock = new Date("2026-01-15T22:59:00Z");
    await expect(call(createSpend(deps).meter("manager", answers(1)))).rejects.toThrow(SpendLimitError);
    clock = new Date("2026-01-15T23:01:00Z");
    await expect(call(createSpend(deps).meter("manager", answers(1)))).resolves.toBeDefined();
  });

  it("counts a failed call and its retries: they may have been charged", async () => {
    const failing = new MockLanguageModelV4({
      doGenerate: async () => { throw new APICallError({ message: "x", url: "u", requestBodyValues: {}, statusCode: 500, isRetryable: true }); },
    });
    await expect(generateText({ model: createSpend(deps).meter("physio", failing), prompt: "hola", maxRetries: 1 })).rejects.toThrow();
    expect(deps.usage.ofDay("2026-01-15")).toMatchObject([{ agent: "physio", calls: 2, failures: 2 }]);
  });

  it("cuts a turn that uses too many tokens among all the agents, not the next one", async () => {
    deps.dailyCallLimit = 100;
    const spend = createSpend(deps);
    spend.beginTurn();
    await call(spend.meter("manager", answers(1, { input: 500, output: 100 })));
    await call(spend.meter("dietitian", answers(1, { input: 300, output: 100 })));
    await expect(call(spend.meter("manager", answers(1)))).rejects.toThrow(SpendLimitError);
    spend.beginTurn();
    await expect(call(spend.meter("manager", answers(1)))).resolves.toBeDefined();
  });

  it("is still the limit when it is reached on a retry", async () => {
    deps.dailyCallLimit = 1;
    const failing = new MockLanguageModelV4({
      doGenerate: async () => { throw new APICallError({ message: "x", url: "u", requestBodyValues: {}, statusCode: 529, isRetryable: true }); },
    });
    const error = await generateText({ model: createSpend(deps).meter("manager", failing), prompt: "hola", maxRetries: 2 }).catch((e: unknown) => e);
    expect(userFacingError(error)).toMatch(/tope de 1 llamadas/);
  });

  it("tells the user why, and what still works", async () => {
    expect(userFacingError(new SpendLimitError("daily", 200))).toMatch(/200 llamadas[\s\S]*medianoche[\s\S]*\/hoy/);
    expect(userFacingError(new SpendLimitError("turn", 1000))).toMatch(/más pequeñ/);
  });

  it("/gasto: the calls left and the use of each agent", async () => {
    const spend = createSpend(deps);
    expect(spend.report()).toContain("0 de 3 llamadas");
    await call(spend.meter("manager", answers(1, { input: 12_345, output: 20 })));
    expect(spend.report()).toContain("1 de 3 llamadas");
    expect(spend.report()).toContain("- Manager: 1 llamada, 12.345 tokens de entrada y 20 de salida.");
  });
});
