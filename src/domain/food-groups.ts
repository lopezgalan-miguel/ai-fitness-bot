/**
 * What a food is, from a closed list. It is not the exchange group: that one says what can replace
 * a food; this one is what the weekly frequencies count (see food-rules.ts).
 */
export const FOOD_GROUPS = [
  "poultry",
  "red_meat",
  "processed_meat",
  "white_fish",
  "oily_fish",
  "seafood",
  "eggs",
  "legumes",
  "vegetables",
  "fruit",
  "whole_grains",
  "refined_grains",
  "tubers",
  "nuts",
  "dairy",
  "olive_oil",
  "other_fats",
  "sweets",
  "protein_powder",
  "other",
] as const;
export type FoodGroup = (typeof FOOD_GROUPS)[number];

export const GROUP_LABELS: Record<FoodGroup, string> = {
  poultry: "ave y conejo",
  red_meat: "carne roja (ternera, cerdo, cordero)",
  processed_meat: "carne procesada (embutido, fiambre, salchichas)",
  white_fish: "pescado blanco",
  oily_fish: "pescado azul",
  seafood: "marisco",
  eggs: "huevos y claras",
  legumes: "legumbres",
  vegetables: "verduras y hortalizas",
  fruit: "fruta",
  whole_grains: "cereales integrales",
  refined_grains: "cereales refinados",
  tubers: "patata y otros tubérculos",
  nuts: "frutos secos",
  dairy: "lácteos",
  olive_oil: "aceite de oliva",
  other_fats: "otras grasas",
  sweets: "azúcares y dulces",
  protein_powder: "proteína en polvo",
  other: "otros",
};

/** The kind of carbohydrate a group mainly brings; groups without a relevant amount are absent. */
export const CARB_KIND: Partial<Record<FoodGroup, string>> = {
  legumes: "complejos, con fibra",
  whole_grains: "complejos, con fibra",
  tubers: "complejos",
  refined_grains: "complejos refinados, con poca fibra",
  fruit: "simples, propios de la fruta entera",
  dairy: "simples, propios de la leche",
  sweets: "simples, azúcares libres",
};
