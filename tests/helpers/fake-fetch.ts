/** A fetch double: answers each URL with the first matching route and records every call. */
export type Route = { match: RegExp; status?: number; body: unknown } | { match: RegExp; error: Error };

export function fakeFetch(routes: Route[]) {
  const calls: { url: string; headers: Record<string, string> }[] = [];
  const fetch = async (input: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const url = String(input instanceof Request ? input.url : input);
    calls.push({ url, headers: Object.fromEntries(new Headers(init?.headers).entries()) });
    const route = routes.find((r) => r.match.test(url));
    if (route === undefined) return new Response("not found", { status: 404 });
    if ("error" in route) throw route.error;
    return new Response(JSON.stringify(route.body), {
      status: route.status ?? 200,
      headers: { "content-type": "application/json" },
    });
  };
  return { fetch: fetch as typeof globalThis.fetch, calls };
}
