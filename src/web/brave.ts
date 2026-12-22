import { z } from "zod";
import { getJson, type Fetch } from "../foods/http.ts";
import { MAX_WEB_RESULTS, type WebResult, type WebSearchSource } from "./search.ts";

const SEARCH_URL = "https://api.search.brave.com/res/v1/web/search";

const responseSchema = z.looseObject({ web: z.looseObject({ results: z.array(z.unknown()) }).nullish() });
const resultSchema = z.looseObject({
  title: z.string(),
  url: z.url({ protocol: /^https?$/ }),
  description: z.string().nullish(),
  extra_snippets: z.array(z.string()).nullish(),
});

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", euro: "€" };

/** Extracts can carry highlight tags and HTML entities: plain text, with single spaces. */
function plainText(html: string): string {
  return html
    .replace(/<[^>]*>/g, "")
    .replace(/&(?:#(\d+)|#x([\da-f]+)|(\w+));/gi, (entity, dec?: string, hex?: string, name?: string) => {
      if (name !== undefined) return ENTITIES[name.toLowerCase()] ?? entity;
      const code = dec === undefined ? Number.parseInt(hex as string, 16) : Number(dec);
      return code <= 0x10ffff ? String.fromCodePoint(code) : entity;
    })
    .replace(/\s+/g, " ")
    .trim();
}

/** Brave Search. The key travels only in its header. Results are never stored: see the SPEC. */
export function createBraveSearchSource(opts: { apiKey: string; fetch?: Fetch }): WebSearchSource {
  const fetch = opts.fetch ?? globalThis.fetch;
  return {
    async search(query) {
      const params = new URLSearchParams({
        q: query,
        country: "ES",
        search_lang: "es",
        ui_lang: "es-ES",
        count: String(MAX_WEB_RESULTS),
        result_filter: "web",
        text_decorations: "false",
      });
      const response = await getJson(fetch, `${SEARCH_URL}?${params}`, "Brave Search", { "X-Subscription-Token": opts.apiKey });
      if (!response.ok) return response;
      const parsed = responseSchema.safeParse(response.body);
      if (!parsed.success) return { ok: false, error: "Brave Search devolvió una respuesta inesperada." };
      const results = (parsed.data.web?.results ?? []).flatMap((raw): WebResult[] => {
        const result = resultSchema.safeParse(raw);
        if (!result.success) return [];
        const { title, url, description, extra_snippets } = result.data;
        const snippet = [description ?? "", ...(extra_snippets ?? [])].map(plainText).filter((text) => text !== "").join(" … ");
        return [{ title: plainText(title), snippet, url }];
      });
      return { ok: true, results: results.slice(0, MAX_WEB_RESULTS) };
    },
  };
}
