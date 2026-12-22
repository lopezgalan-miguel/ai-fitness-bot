/** One web result: its title and extract, as plain text, and its address. */
export type WebResult = { title: string; snippet: string; url: string };

/** Another search engine can be added without touching the agents. Failures come back as data. */
export interface WebSearchSource {
  search(query: string): Promise<{ ok: true; results: WebResult[] } | { ok: false; error: string }>;
}

export const MAX_WEB_RESULTS = 5;
