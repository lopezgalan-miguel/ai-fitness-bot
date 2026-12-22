// Phase 6 acceptance (SPEC «Fases de implementación»):
// - a search returns results with their source cited;
// - a nutrition value or a price taken from the web is saved as an estimate with its address;
// - no search goes out without BRAVE_SEARCH_API_KEY (the tests of each agent);
// - the tests never call the API.
import { expect, it } from "vitest";
import { createDietitian } from "../../src/agents/dietitian/agent.ts";
import { dietFixture } from "../../src/agents/dietitian/tests/fixtures.ts";
import { createAgent } from "../../src/agents/manager/agent.ts";
import { TelegramChannel } from "../../src/channels/telegram.ts";
import { createCoachHandler } from "../../src/coach.ts";
import { MessageRepo } from "../../src/storage/repos/message-repo.ts";
import { SettingsRepo } from "../../src/storage/repos/settings-repo.ts";
import { createBraveSearchSource } from "../../src/web/brave.ts";
import { TEST_CRITERIA } from "../helpers/criteria.ts";
import { fakeFetch } from "../helpers/fake-fetch.ts";
import { ALLOWED_USER_ID, createFakeTelegram, messageUpdate, TEST_TOKEN } from "../helpers/fake-telegram.ts";
import { scriptedModel, textResult, toolCallResult } from "../helpers/mock-model.ts";
import { idleTrainingChannel, idleTrainingTeam } from "../helpers/team.ts";

const USER_ID = 111111111;
const PAGE = "https://ejemplo.es/teff";

it("saves a value and a price from the web as estimates, cites the page and lets the user correct them", async () => {
  const { db, deps, lines } = dietFixture();
  const net = fakeFetch([
    {
      match: /api\.search\.brave\.com/,
      body: {
        web: { results: [{ title: "Harina de teff 500 g", url: PAGE, description: "4,50 €. Por 100 g: 366 kcal, proteínas 12,2 g, hidratos 71 g, grasas 3,7 g" }] },
      },
    },
  ]);
  const dietitianModel = scriptedModel([
    toolCallResult("search_web", { query: "harina de teff valor nutricional precio" }),
    toolCallResult("add_food", {
      name: "Harina de teff",
      origin: "estimated",
      web: { sourceUrl: PAGE, grams: 100, kcal: 366, proteinG: 12.2, carbsG: 71, fatG: 3.7 },
    }),
    toolCallResult("save_price", { food: "own:4", priceEur: 4.5, amount: 500, unit: "g", sourceUrl: PAGE }),
    textResult("La harina de teff tiene 366 kcal por 100 g y cuesta unos 9 €/kg (estimado)."),
    toolCallResult("save_price", { food: "own:4", priceEur: 6, amount: 1, unit: "kg" }),
    textResult("Guardado tu precio: 6 €/kg."),
  ]);
  const knowledge = { persona: "P", prompt: "D", criteria: null };
  const dietitian = createDietitian({
    ...deps,
    webSearch: createBraveSearchSource({ apiKey: "test-brave-key", fetch: net.fetch }),
    model: dietitianModel,
    knowledge,
    maxSteps: 12,
  });
  const agent = createAgent({
    model: scriptedModel([
      toolCallResult("ask_dietitian", { request: "Valores y precio de la harina de teff" }),
      textResult("La harina de teff: 366 kcal por 100 g, unos 9 €/kg. Son datos estimados."),
      toolCallResult("ask_dietitian", { request: "La harina de teff cuesta 6 €/kg" }),
      textResult("Apuntado: 6 €/kg."),
    ]),
    profiles: deps.profiles,
    messages: new MessageRepo(db, USER_ID),
    goalPhases: deps.goalPhases,
    goals: deps.goals,
    plans: deps.plans,
    ...idleTrainingTeam(db, USER_ID),
    dietitian,
    criteria: TEST_CRITERIA,
    knowledge,
    logger: deps.logger,
    maxSteps: 8,
    historyMaxMessages: 30,
    timezone: "Europe/Madrid",
    now: deps.now,
  });
  const telegram = createFakeTelegram();
  const channel = new TelegramChannel({ token: TEST_TOKEN, allowedUserId: ALLOWED_USER_ID, logger: deps.logger, botConfig: telegram.botConfig });
  const settings = new SettingsRepo(db, USER_ID);
  settings.set("disclaimer_shown", "2026-01-01T00:00:00.000Z");
  channel.install(createCoachHandler({ ...idleTrainingChannel(db, USER_ID), agent, settings, profiles: deps.profiles, formUrl: null, logger: deps.logger }));

  await channel.bot.handleUpdate(messageUpdate({ text: "¿Qué tiene la harina de teff y cuánto cuesta?" }));
  const food = deps.foods.findOwn("Harina de teff")[0]!;
  expect(food).toMatchObject({ ref: "own:4", origin: "estimated", sourceUrl: PAGE, per100g: { kcal: 366, proteinG: 12.2, carbsG: 71, fatG: 3.7 } });
  expect(await deps.prices.priceOf(food)).toEqual({ pricePerKg: 9, from: "web", sourceUrl: PAGE });
  expect(telegram.sent().at(-1)?.payload.text).toBe(
    `🥗 Dietista\nLa harina de teff: 366 kcal por 100 g, unos 9 €/kg. Son datos estimados.\n\nFuentes:\n${PAGE}`,
  );

  await channel.bot.handleUpdate(messageUpdate({ text: "A mí me cuesta 6 €/kg" }));
  expect(await deps.prices.priceOf(food)).toEqual({ pricePerKg: 6, from: "user" });
  expect(telegram.sent().at(-1)?.payload.text).toBe("🥗 Dietista\nApuntado: 6 €/kg.");

  expect(net.calls).toHaveLength(1);
  expect(lines.join("\n")).not.toMatch(/teff|test-brave-key/);
});
