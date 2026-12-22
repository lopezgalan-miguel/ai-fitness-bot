import { describe, expect, it } from "vitest";
import { createLogger } from "../../../logger.ts";
import type { WebSearchSource } from "../../../web/search.ts";
import { createWebSession, withSources } from "../web-search.ts";

const result = (n: number) => ({ title: `R${n}`, snippet: `Texto ${n}`, url: `https://ejemplo.es/${n}` });

function session(opts: { results?: number[]; error?: string; maxSearches?: number; blocked?: () => string | null } = {}) {
  const queries: string[] = [];
  const lines: string[] = [];
  const source: WebSearchSource = {
    async search(query) {
      queries.push(query);
      return opts.error === undefined ? { ok: true, results: (opts.results ?? [1, 2, 3, 4]).map(result) } : { ok: false, error: opts.error };
    },
  };
  const web = createWebSession({
    source,
    maxSearches: opts.maxSearches ?? 2,
    agent: "dietitian",
    logger: createLogger("debug", (line) => lines.push(line)),
    ...(opts.blocked === undefined ? {} : { blocked: opts.blocked }),
  });
  return { web, queries, lines };
}

describe("web search of one request", () => {
  it("returns the results with their address and finds them again only by that address", async () => {
    const { web } = session();
    expect(await web.search({ query: "avena" })).toMatchObject({ ok: true, results: [result(1), result(2), result(3), result(4)] });
    expect(web.find("https://ejemplo.es/2")).toEqual(result(2));
    expect(web.find("https://ejemplo.es/otra")).toBeNull();
  });

  it("stops at the limit, counting the searches that fail", async () => {
    const { web, queries } = session({ error: "Brave Search respondió 429" });
    expect(await web.search({ query: "a" })).toEqual({ ok: false, error: "Brave Search respondió 429" });
    await web.search({ query: "b" });
    expect(await web.search({ query: "c" })).toMatchObject({ ok: false, error: expect.stringMatching(/máximo/) });
    expect(queries).toEqual(["a", "b"]);
  });

  it("neither searches nor spends a search while it is blocked", async () => {
    let reason: string | null = "Sin diagnóstico.";
    const { web, queries } = session({ maxSearches: 1, blocked: () => reason });
    expect(await web.search({ query: "a" })).toEqual({ ok: false, error: "Sin diagnóstico." });
    expect(queries).toEqual([]);
    reason = null;
    expect(await web.search({ query: "a" })).toMatchObject({ ok: true });
  });

  it("rejects an empty query without spending a search", async () => {
    const { web, queries } = session({ maxSearches: 1 });
    expect(await web.search({ query: "  " })).toMatchObject({ ok: false });
    expect(queries).toEqual([]);
  });

  it("logs the search without its text", async () => {
    const { web, lines } = session();
    await web.search({ query: "tendinopatía rotuliana" });
    expect(lines.join("\n")).toContain("search_web");
    expect(lines.join("\n")).not.toContain("rotuliana");
  });

  it("reports the pages of the saved data or, without any, the first three consulted", async () => {
    const { web } = session();
    expect(web.sources()).toBeNull();
    await web.search({ query: "a" });
    expect(web.sources()).toEqual({ kind: "consulted", urls: [1, 2, 3].map((n) => result(n).url) });
    web.markSaved(result(4).url);
    web.markSaved(result(4).url);
    expect(web.sources()).toEqual({ kind: "saved", urls: [result(4).url] });
  });
});

describe("sources in a reply", () => {
  const [a, b] = [result(1).url, result(2).url];

  it("adds the pages of the saved data that the text does not cite", () => {
    expect(withSources(`Guardado (${a}).`, { kind: "saved", urls: [a, b] })).toBe(`Guardado (${a}).\n\nFuentes:\n${b}`);
    expect(withSources(`${a} y ${b}`, { kind: "saved", urls: [a, b] })).toBe(`${a} y ${b}`);
  });

  it("adds the consulted pages only if the text cites none", () => {
    expect(withSources("Sí.", { kind: "consulted", urls: [a, b] })).toBe(`Sí.\n\nResultados consultados:\n${a}\n${b}`);
    expect(withSources(`Según ${b}`, { kind: "consulted", urls: [a, b] })).toBe(`Según ${b}`);
  });

  it("does not take a longer address for a cited one", () => {
    expect(withSources("Ver https://ejemplo.es/10", { kind: "saved", urls: [a] })).toContain(`Fuentes:\n${a}`);
    expect(withSources(`Ver ${a}. Más texto`, { kind: "saved", urls: [a] })).not.toContain("Fuentes");
  });

  it("leaves the text alone without sources", () => {
    expect(withSources("Hola", undefined)).toBe("Hola");
    expect(withSources("Hola", null)).toBe("Hola");
  });
});
