import { z } from "zod";
import { per100gSchema, type Per100g } from "../domain/foods.ts";
import { getJson, type Fetch } from "./http.ts";
import { SlidingWindowLimiter } from "./rate-limit.ts";

const PRODUCT_URL = "https://world.openfoodfacts.org/api/v2/product";
const FIELDS = "product_name,product_name_es,product_quantity,product_quantity_unit,nutriments";

const productSchema = z.looseObject({
  status: z.number(),
  product: z
    .looseObject({
      product_name: z.string().optional(),
      product_name_es: z.string().optional(),
      product_quantity: z.union([z.number(), z.string()]).optional(),
      product_quantity_unit: z.string().optional(),
      nutriments: z.record(z.string(), z.unknown()).default({}),
    })
    .optional(),
});

export type OffFood = { barcode: string; name: string; quantityG: number | null; per100g: Per100g };
export type OffClient = {
  product(barcode: string): Promise<{ ok: true; food: OffFood | null } | { ok: false; error: string }>;
};

const num = (value: unknown) => (typeof value === "number" ? value : typeof value === "string" ? Number(value) : NaN);

/** Packaged products by barcode. Data under ODbL: kept in its own table and credited in the README. */
export function createOffClient(opts: {
  userAgent: string;
  fetch?: Fetch;
  /** Published limit: 15 product reads per minute. */
  limiter?: SlidingWindowLimiter;
}): OffClient {
  const fetch = opts.fetch ?? globalThis.fetch;
  const limiter = opts.limiter ?? new SlidingWindowLimiter(15, 60_000);
  return {
    async product(barcode) {
      if (!limiter.tryTake()) return { ok: false, error: "Open Food Facts: alcanzado el límite por minuto; prueba en un minuto." };
      const url = `${PRODUCT_URL}/${encodeURIComponent(barcode)}?fields=${FIELDS}`;
      const response = await getJson(fetch, url, "Open Food Facts", { "User-Agent": opts.userAgent });
      if (!response.ok) return response;
      const parsed = productSchema.safeParse(response.body);
      if (!parsed.success) return { ok: false, error: "Open Food Facts devolvió una respuesta inesperada." };
      const product = parsed.data.product;
      if (parsed.data.status !== 1 || product === undefined) return { ok: true, food: null };
      const n = product.nutriments;
      const kcal = num(n["energy-kcal_100g"]);
      if (!Number.isFinite(kcal)) return { ok: true, food: null };
      // Community data: kJ typed as kcal and typos happen; impossible values count as no data.
      const values = per100gSchema.safeParse({
        kcal,
        proteinG: num(n.proteins_100g) || 0,
        carbsG: num(n.carbohydrates_100g) || 0,
        fatG: num(n.fat_100g) || 0,
      });
      if (!values.success) return { ok: true, food: null };
      const per100g = values.data;
      const quantity = num(product.product_quantity);
      const unit = product.product_quantity_unit?.toLowerCase();
      const quantityG = Number.isFinite(quantity) ? (unit === "kg" ? quantity * 1000 : unit === "g" || unit === undefined ? quantity : null) : null;
      const name = product.product_name_es || product.product_name || `Producto ${barcode}`;
      return { ok: true, food: { barcode, name, quantityG, per100g } };
    },
  };
}
