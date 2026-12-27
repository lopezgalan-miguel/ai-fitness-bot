import { wrapLanguageModel, type LanguageModel } from "ai";
import { localIsoDate } from "../../domain/dates.ts";
import type { Logger } from "../../logger.ts";
import type { UsageRepo } from "../../storage/repos/usage-repo.ts";
import type { TranscriptionModel } from "./model.ts";

export type SpendDeps = {
  usage: UsageRepo;
  /** Calls a day among all the agents, retries included. */
  dailyCallLimit: number;
  /** Input and output tokens of one message of the user, among all the agents: it stops a runaway loop. */
  maxTurnTokens: number;
  timezone: string;
  now: () => Date;
  logger: Logger;
};

/** A call that was not made because it would go over a limit. */
export class SpendLimitError extends Error {
  readonly kind: "daily" | "turn";
  readonly limit: number;

  constructor(kind: "daily" | "turn", limit: number) {
    super(kind === "daily" ? `Tope diario de ${limit} llamadas alcanzado` : `Máximo de ${limit} tokens por turno alcanzado`);
    this.name = "SpendLimitError";
    this.kind = kind;
    this.limit = limit;
  }
}

export const AGENT_NAMES = {
  manager: "Manager",
  dietitian: "Dietista",
  trainer: "Entrenador",
  physio: "Fisioterapeuta",
  translator: "Traductor",
  vision: "Fotos",
  transcriber: "Audios",
} as const;
export type SpendingAgent = keyof typeof AGENT_NAMES;

type Model = Exclude<LanguageModel, string>;
const es = new Intl.NumberFormat("es-ES", { useGrouping: "always" });

/** The spending of the whole team: every model goes through `meter`, so no agent escapes the limits. */
export function createSpend({ usage, dailyCallLimit, maxTurnTokens, timezone, now, logger }: SpendDeps) {
  let turnTokens = 0;
  const today = () => localIsoDate(now(), timezone);

  function admit(agent: SpendingAgent): string {
    const date = today();
    const kind = usage.callsOn(date) >= dailyCallLimit ? "daily" : turnTokens >= maxTurnTokens ? "turn" : null;
    if (kind !== null) {
      logger.warn("spend_limit_reached", { kind, agent });
      throw new SpendLimitError(kind, kind === "daily" ? dailyCallLimit : maxTurnTokens);
    }
    usage.begin(date, agent);
    return date;
  }

  return {
    /** Each message of the user starts its own count of tokens. */
    beginTurn(): void {
      turnTokens = 0;
    },
    meter(agent: SpendingAgent, model: Model): Model {
      return wrapLanguageModel({
        model: model as Parameters<typeof wrapLanguageModel>[0]["model"],
        middleware: {
          specificationVersion: "v4",
          wrapGenerate: async ({ doGenerate }) => {
            const date = admit(agent);
            try {
              const result = await doGenerate();
              const { inputTokens, outputTokens } = result.usage;
              const tokens = { inputTokens: inputTokens.total ?? 0, cacheReadTokens: inputTokens.cacheRead ?? 0, outputTokens: outputTokens.total ?? 0 };
              turnTokens += tokens.inputTokens + tokens.outputTokens;
              usage.finish(date, agent, tokens);
              return result;
            } catch (error) {
              usage.fail(date, agent);
              throw error;
            }
          },
          // Nothing streams today: if something does, it must be metered first.
          wrapStream: async () => {
            throw new Error("Las llamadas en streaming no pasan por el tope de gasto");
          },
        },
      });
    },
    /** The same for speech to text, by calls only: it has no part in the tokens of a turn. */
    meterTranscription(agent: SpendingAgent, model: TranscriptionModel): TranscriptionModel {
      return {
        specificationVersion: "v4",
        provider: model.provider,
        modelId: model.modelId,
        doGenerate: async (options) => {
          const date = admit(agent);
          try {
            return await model.doGenerate(options);
          } catch (error) {
            usage.fail(date, agent);
            throw error;
          }
        },
      };
    },
    /** What /gasto answers, by code. */
    report(): string {
      const agents = usage.ofDay(today());
      const calls = agents.reduce((sum, a) => sum + a.calls, 0);
      return [
        `Hoy llevas ${calls} de ${dailyCallLimit} llamadas al modelo. La cuenta vuelve a cero a medianoche.`,
        ...agents.map((a) => {
          const name = AGENT_NAMES[a.agent as SpendingAgent] ?? a.agent;
          const failed = a.failures === 0 ? "" : ` Fallidas: ${a.failures}.`;
          // The audios are counted by calls, without tokens.
          const tokens = a.agent === "transcriber" ? "" : `, ${es.format(a.inputTokens)} tokens de entrada y ${es.format(a.outputTokens)} de salida`;
          return `- ${name}: ${a.calls} ${a.calls === 1 ? "llamada" : "llamadas"}${tokens}.${failed}`;
        }),
      ].join("\n");
    },
  };
}
export type Spend = ReturnType<typeof createSpend>;
