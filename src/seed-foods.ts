// Builds config/foods.seed.json from config/foods.seed.sources.json with USDA's values.
// Run with `npm run foods:seed` (needs USDA_API_KEY in .env). It is not part of the Docker image:
// the list is built once, on the author's machine, and the bot only loads it.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { parseFoodsSeed, type SeedFoodInput } from "./domain/foods.ts";
import { buildFoodsSeed, fetchUsdaFoods, parseSeedSources } from "./foods/seed-builder.ts";
import { createUsdaClient } from "./foods/usda.ts";

const configFile = (name: string) => fileURLToPath(new URL(`../config/${name}`, import.meta.url));
const SOURCES = configFile("foods.seed.sources.json");
const SEED = configFile("foods.seed.json");

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const apiKey = process.env.USDA_API_KEY?.trim();
if (!apiKey) fail("Falta USDA_API_KEY en .env.");
if (!existsSync(SOURCES)) fail(`No existe ${SOURCES}. Plantilla: config/foods.seed.sources.example.json.`);

const sources = parseSeedSources(JSON.parse(readFileSync(SOURCES, "utf8")));
if (!sources.ok) fail(`foods.seed.sources.json no es válido: ${sources.detail}`);

// The current list, to keep the foods added by hand. If it does not load, nothing is overwritten.
let existing: SeedFoodInput[] = [];
if (existsSync(SEED)) {
  const current = parseFoodsSeed(JSON.parse(readFileSync(SEED, "utf8")));
  if (!current.ok) fail(`foods.seed.json no es válido y no se sobrescribe: ${current.detail}`);
  existing = current.foods;
}

const usda = createUsdaClient({ apiKey });
const fetched = await fetchUsdaFoods(usda, sources.sources.foods.map((food) => food.usdaFdcId));
if (fetched.errors.length) fail(`USDA no devolvió estos alimentos:\n- ${fetched.errors.join("\n- ")}`);

const built = buildFoodsSeed(sources.sources, fetched.foods, existing);
if (!built.ok) fail(`No se pudo construir la lista:\n- ${built.errors.join("\n- ")}`);
const checked = parseFoodsSeed({ foods: built.foods });
if (!checked.ok) fail(`La lista resultante no es válida: ${checked.detail}`);

const seed = {
  _generado: `Con npm run foods:seed desde foods.seed.sources.json, el ${new Date().toISOString()}. Valores por 100 g de USDA FoodData Central (CC0).`,
  foods: built.foods,
};
writeFileSync(SEED, `${JSON.stringify(seed, null, 2)}\n`);
process.stdout.write(`${built.foods.length} alimentos en ${SEED}.\n`);
