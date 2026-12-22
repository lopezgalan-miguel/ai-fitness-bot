import { describe, expect, it } from "vitest";
import { createBraveSearchSource } from "../../src/web/brave.ts";
import { fakeFetch, type Route } from "../helpers/fake-fetch.ts";

const API_KEY = "test-brave-key";
const sourceWith = (route: Route) => {
  const net = fakeFetch([route]);
  return { source: createBraveSearchSource({ apiKey: API_KEY, fetch: net.fetch }), calls: net.calls };
};
const page = (results: unknown[]) => ({ type: "search", web: { type: "search", results } });

describe("Brave Search", () => {
  it("asks for five web results for Spain, in Spanish, with the key only in its header", async () => {
    const { source, calls } = sourceWith({ match: /brave/, body: page([]) });
    await source.search("kcal copos de avena");
    const url = new URL(calls[0]!.url);
    expect(url.origin + url.pathname).toBe("https://api.search.brave.com/res/v1/web/search");
    expect(Object.fromEntries(url.searchParams)).toEqual({
      q: "kcal copos de avena",
      country: "ES",
      search_lang: "es",
      ui_lang: "es-ES",
      count: "5",
      result_filter: "web",
      text_decorations: "false",
    });
    expect(calls[0]!.headers["x-subscription-token"]).toBe(API_KEY);
    expect(calls[0]!.url).not.toContain(API_KEY);
  });

  it("joins the description and the extra snippets as plain text", async () => {
    const { source } = sourceWith({
      match: /brave/,
      body: page([
        {
          title: "Avena &amp; más",
          url: "https://ejemplo.es/avena",
          description: "Por <strong>100 g</strong>: 370&nbsp;kcal",
          extra_snippets: ["L&#x27;avena", "Prote&#237;nas 13 g"],
        },
      ]),
    });
    expect(await source.search("avena")).toEqual({
      ok: true,
      results: [{ title: "Avena & más", url: "https://ejemplo.es/avena", snippet: "Por 100 g: 370 kcal … L'avena … Proteínas 13 g" }],
    });
  });

  it("drops results without a web address and keeps at most five", async () => {
    const good = Array.from({ length: 6 }, (_, i) => ({ title: `R${i}`, url: `https://ejemplo.es/${i}` }));
    const { source } = sourceWith({ match: /brave/, body: page([{ title: "Malo", url: "javascript:alert(1)" }, { title: "Sin URL" }, ...good]) });
    const result = await source.search("x");
    expect(result.ok && result.results.map((r) => r.title)).toEqual(["R0", "R1", "R2", "R3", "R4"]);
  });

  it("reads a response without web results as an empty list", async () => {
    const { source } = sourceWith({ match: /brave/, body: { type: "search" } });
    expect(await source.search("x")).toEqual({ ok: true, results: [] });
  });

  it.each<[string, Route]>([
    ["quota", { match: /brave/, status: 429, body: {} }],
    ["network", { match: /brave/, error: new TypeError(`failed ${API_KEY}`) }],
    ["unexpected body", { match: /brave/, body: { web: "no" } }],
  ])("returns a failure as data without the key: %s", async (_name, route) => {
    const result = await sourceWith(route).source.search("x");
    expect(result).toEqual({ ok: false, error: expect.stringContaining("Brave Search") });
    expect(JSON.stringify(result)).not.toContain(API_KEY);
  });
});
