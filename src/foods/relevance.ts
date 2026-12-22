// USDA matches any word of a query, so "potatoes roasted cooked" brings roasted chicken and mutton and
// not one potato. These pure functions tell the words that name the food from those that say how it is
// prepared, and keep only the foods that match the name.

const RAW = "raw";
const COOKED = "cooked";
const PREPARATION = new Set([
  RAW, COOKED, "roasted", "roast", "baked", "grilled", "broiled", "boiled", "steamed", "fried", "stewed", "braised",
  "simmered", "sauteed", "microwaved", "toasted", "scrambled", "poached", "fresh", "canned", "frozen", "drained",
  "sliced", "diced", "chopped", "shredded", "plain", "with", "without", "and", "or", "in", "of", "the",
]);

const singular = (word: string) => {
  if (word.length <= 3 || word.endsWith("ss")) return word;
  if (word.endsWith("ies")) return `${word.slice(0, -3)}y`;
  if (/(o|sh|ch|x|ss)es$/.test(word)) return word.slice(0, -2);
  return word.endsWith("s") ? word.slice(0, -1) : word;
};
const wordsOf = (text: string): string[] => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").match(/[a-z]+/g) ?? [];
const foodWords = (query: string) => wordsOf(query).filter((word) => !PREPARATION.has(word));

/**
 * The foods that match some word of the food's name: first those that match more of them, then those
 * whose description starts with the first or the last word of the name, where the food itself is
 * ("rice white", "cherry tomatoes"), then in USDA's order. A query that only says how the food is prepared filters nothing.
 */
export function relevantFoods<T extends { name: string }>(query: string, foods: T[]): T[] {
  const wanted = [...new Set(foodWords(query).map(singular))];
  if (wanted.length === 0) return foods;
  const heads = [wanted[0], wanted.at(-1)];
  return foods
    .map((food) => {
      const words = wordsOf(food.name).map(singular);
      return { food, matches: wanted.filter((word) => words.includes(word)).length, leads: heads.includes(words[0]) ? 1 : 0 };
    })
    .filter(({ matches }) => matches > 0)
    .sort((a, b) => b.matches - a.matches || b.leads - a.leads)
    .map(({ food }) => food);
}

/** The query without the cooking method, only raw or cooked; null when that changes nothing. */
export function simplerQuery(query: string): string | null {
  const name = foodWords(query);
  if (name.length === 0) return null;
  const all = wordsOf(query);
  const state = all.includes(RAW) ? [RAW] : all.includes(COOKED) ? [COOKED] : [];
  const simpler = [...name, ...state].join(" ");
  return simpler === all.join(" ") ? null : simpler;
}
