export type Fetch = typeof globalThis.fetch;
export type HttpResult = { ok: true; body: unknown } | { ok: false; error: string };

const TIMEOUT_MS = 8000;

/** GET a JSON document; every failure comes back as data naming the source. */
export async function getJson(fetch: Fetch, url: string, source: string, headers: Record<string, string> = {}): Promise<HttpResult> {
  try {
    const response = await fetch(url, { headers, signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return { ok: false, error: `${source} respondió ${response.status}; prueba más tarde.` };
    return { ok: true, body: await response.json() };
  } catch (error) {
    return { ok: false, error: `No se pudo consultar ${source} (${(error as Error).name}); prueba más tarde.` };
  }
}
