// USDA searches made before the results were filtered by the food's name may remember another food
// ("patata asada" as roasted chicken). They are forgotten, to be made again; the foods are kept.
export const sql = `
DELETE FROM food_search_cache WHERE source = 'usda';
DELETE FROM food_name_cache;
`;
