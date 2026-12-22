// The vision benchmark of phase 5: which model reads the photos of meals better. Each model reads the
// photos of the dishes the author weighed, and the report gives its error in grams and kcal. It is run
// by hand, on the author's machine, with `npm run bench:vision` (models as arguments, optional); it is
// not part of the Docker image. Its data and its results stay in data/, out of git.
//
// data/vision-bench/dishes.json:
//   { "dishes": [{ "photo": "01.jpg", "caption": "opcional", "items": [{ "name": "Arroz blanco cocido", "grams": 180 }] }] }
// Each name must be in the food list (config/foods.seed.json) or be found by USDA (USDA_API_KEY).
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { extname } from "node:path";
import { fileURLToPath } from "node:url";
import { parseBenchDishes, renderVisionBench, runVisionBench } from "./agents/dietitian/vision-bench.ts";
import { analyzeMealPhoto } from "./agents/dietitian/vision.ts";
import { resolveModel } from "./agents/shared/model.ts";
import { loadFoodsSeed } from "./domain/foods.ts";
import { createLookup } from "./foods/lookup.ts";
import { createUsdaClient } from "./foods/usda.ts";
import { createLogger } from "./logger.ts";
import { openDatabase } from "./storage/db.ts";
import { FoodsRepo } from "./storage/repos/foods-repo.ts";

const DEFAULT_MODELS = ["anthropic:claude-sonnet-5-5", "anthropic:claude-opus-5-5"];
const MEDIA_TYPES: Record<string, string> = { ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".png": "image/png", ".webp": "image/webp" };

const benchDir = fileURLToPath(new URL("../data/vision-bench/", import.meta.url));
const seedPath = fileURLToPath(new URL("../config/foods.seed.json", import.meta.url));

function fail(message: string): never {
  process.stderr.write(`${message}\n`);
  process.exit(1);
}

const dishesPath = `${benchDir}dishes.json`;
if (!existsSync(dishesPath)) fail(`No existe ${dishesPath}. Formato al principio de src/bench-vision.ts.`);
const dishes = parseBenchDishes(JSON.parse(readFileSync(dishesPath, "utf8")));
if (!dishes.ok) fail(`dishes.json no es válido: ${dishes.detail}`);

const models = process.argv.slice(2).length > 0 ? process.argv.slice(2) : DEFAULT_MODELS;
const logger = createLogger("warn", (line) => process.stderr.write(line));

// The food list in a database of its own, in memory: the bot's database is never touched.
const foods = new FoodsRepo(openDatabase(":memory:"), 0);
const seed = loadFoodsSeed(seedPath);
if (seed.ok) foods.upsertSeed(seed.foods);
else process.stderr.write(`Sin lista de alimentos (${seed.detail}): solo USDA.\n`);
const usdaKey = process.env.USDA_API_KEY?.trim();
const lookup = createLookup({ foods, usda: usdaKey ? createUsdaClient({ apiKey: usdaKey }) : null, off: null, logger });

const readPhoto = (file: string) => {
  const mediaType = MEDIA_TYPES[extname(file).toLowerCase()];
  if (mediaType === undefined) throw new Error("no es .jpg, .png ni .webp");
  return { data: new Uint8Array(readFileSync(`${benchDir}${file}`)), mediaType };
};

const runs = [];
for (const model of models) {
  process.stderr.write(`${model}: ${dishes.dishes.length} platos…\n`);
  const vision = resolveModel(model);
  const result = await runVisionBench({ lookup, readPhoto, analyze: (input) => analyzeMealPhoto({ model: vision, logger }, input) }, dishes.dishes);
  if (!result.ok) fail(result.error);
  runs.push({ model, outcomes: result.outcomes, failed: result.failed });
}

const report = `# Prueba de visión, ${new Date().toISOString().slice(0, 10)}\n\n${renderVisionBench(runs)}`;
const out = `${benchDir}resultados-${new Date().toISOString().slice(0, 10)}.md`;
writeFileSync(out, report);
process.stdout.write(`${report}\nGuardado en ${out}\n`);
