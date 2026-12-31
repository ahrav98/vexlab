import Exa, { ExaError, ExaTimeoutError } from 'exa-js';
import { AiError, fetchJson, providerMessage } from './providers.ts';

export interface WebResult {
  title: string;
  url: string;
  snippet: string;
}

/** Exa goal for Search Mode: which pages should rank first and which facts to pull. */
export const EXA_SEARCH_OBJECTIVE =
  "Answer the VEX Lab user's question accurately with current sources. For VEX robotics questions, rank official VEX Robotics and REC Foundation pages (game manuals, rules, VEXcode API docs, official events, and products) first when they answer the question. For other topics, rank relevant, trustworthy sources first and recent reporting when the question is about current events. Exclude spam, shops, and content farms. Pull the specific facts, dates, version numbers, rule numbers, limits, and steps that the answer needs.";

const EXA_TIMEOUT_MS = 20_000;

/** Build an Exa client with the app timeout. The settings let tests use a fake fetch or a short timeout. */
export function createExaClient(key: string, settings: { fetch?: typeof fetch; timeoutMs?: number } = {}): Exa {
  return new Exa(key, {
    timeout: settings.timeoutMs ?? EXA_TIMEOUT_MS,
    ...(settings.fetch ? { fetch: settings.fetch } : {}),
  });
}

/** Run one JSON search request and turn its rows into clean web results. */
async function searchRows(
  name: string,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  getRows: (data: any) => any[],
  pick: (row: any) => WebResult,
): Promise<WebResult[]> {
  const r = await fetchJson(url, init, timeoutMs);
  if (!r.ok) throw new AiError(providerMessage(name, r.status, r.data, r.text), 'provider_error', r.status);
  return webRows(getRows(r.data), pick);
}

/**
 * Run one Exa search and return title, URL, and highlights for each result.
 * Request shape: the query, type "auto", highlights only, and an objective (the search is one step
 * in answering the question). It adds no domain filters, result count, or character budget.
 */
export async function exaSearchWith(client: Exa, query: string, objective = EXA_SEARCH_OBJECTIVE): Promise<WebResult[]> {
  try {
    const response = await client.search(query, {
      type: 'auto',
      contents: { highlights: true },
      objective,
    });
    return webRows(response.results, (row) => ({
      title: String(row.title || row.url || ''),
      url: String(row.url || ''),
      snippet: Array.isArray(row.highlights) ? row.highlights.join(' … ') : '',
    })).filter((result) => result.snippet.length > 0);
  } catch (e) {
    if (e instanceof ExaTimeoutError) {
      throw new AiError('Exa search timed out. Try again.', 'provider_error', 408);
    }
    if (e instanceof ExaError) {
      const data = { error: { message: e.message } };
      throw new AiError(providerMessage('Exa', e.statusCode, data, e.message), 'provider_error', e.statusCode);
    }
    throw new AiError(`Exa search failed. ${e instanceof Error ? e.message : String(e)}`.trim(), 'provider_error');
  }
}

/** Search the web with Exa for Search Mode. */
export function exaSearch(key: string, query: string): Promise<WebResult[]> {
  return exaSearchWith(createExaClient(key), query);
}

/**
 * Turn HTML tags and entities from search snippets into plain text.
 * Exact VEX rule codes such as <SG1> and <R5> stay, because they look like tags but are facts.
 */
function plainText(value: unknown): string {
  return String(value ?? '')
    .replace(/<([^<>]*)>/g, (match, inner: string) => (/^[A-Z]{1,3}\d{1,2}$/.test(inner) ? match : ' '))
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;|&#x27;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&#(\d+);/g, (_, n) => String.fromCharCode(Number(n)))
    .replace(/\s+/g, ' ')
    .trim();
}

/** Fix citation markers some models copy from search tools: 【1†L1-L7】 or 【1】 become [1]. */
export function cleanCitations(text: string): string {
  // Do not touch runs of spaces: indentation in code examples must stay as it is.
  return text
    .replace(/【\s*(\d+)[^】]*】/g, '[$1]')
    .replace(/【[^】]*】/g, '')
    .replace(/\[\s*(\d+)\s*†[^\]]*\]/g, '[$1]');
}

function webRows(rows: any[], pick: (row: any) => WebResult): WebResult[] {
  const out: WebResult[] = [];
  const seen = new Set<string>();
  for (const row of rows) {
    if (!row || typeof row !== 'object') continue;
    const item = pick(row);
    if (!/^https?:\/\//.test(item.url) || seen.has(item.url)) continue;
    seen.add(item.url);
    out.push({
      title: plainText(item.title || item.url).slice(0, 140),
      url: item.url,
      snippet: plainText(item.snippet).slice(0, 1200),
    });
  }
  return out;
}

/** Free keyless web search, source 1: Keenable public search endpoint (no key; tell it the app name). */
function keenableKeyless(query: string): Promise<WebResult[]> {
  return searchRows(
    'Keenable free search',
    'https://api.keenable.ai/v1/search/public',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Keenable-Title': 'VEX Lab' },
      body: JSON.stringify({ query }),
    },
    12000,
    (data) => (Array.isArray(data?.results) ? data.results : []),
    (x) => ({
      title: String(x.title || x.url || ''),
      url: String(x.url || ''),
      snippet: String(x.snippet || x.description || ''),
    }),
  );
}

/** Free keyless web search, source 2: Firecrawl public search endpoint (no key; daily limit per IP). */
function firecrawlKeyless(query: string): Promise<WebResult[]> {
  return searchRows(
    'Firecrawl free search',
    'https://api.firecrawl.dev/v2/search',
    { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ query, limit: 5 }) },
    12000,
    (data) => (Array.isArray(data?.data?.web) ? data.data.web : []),
    (x) => ({
      title: String(x.title || x.url || ''),
      url: String(x.url || ''),
      snippet: String(x.description || x.snippet || ''),
    }),
  );
}

/** Free keyless web search, source 3: Tavily public endpoint (no key; shared free limit). */
function tavilyKeyless(query: string): Promise<WebResult[]> {
  return searchRows(
    'Tavily free search',
    'https://api.tavily.com/search',
    {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'X-Tavily-Access-Mode': 'keyless' },
      body: JSON.stringify({ query, max_results: 5 }),
    },
    12000,
    (data) => (Array.isArray(data?.results) ? data.results : []),
    (x) => ({
      title: String(x.title || x.url || ''),
      url: String(x.url || ''),
      snippet: String(x.content || x.snippet || ''),
    }),
  );
}

/** Free keyless web search, source 4: Wikipedia search API (facts and background). */
function wikipediaSearch(query: string): Promise<WebResult[]> {
  return searchRows(
    'Wikipedia search',
    `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(query)}&format=json&srlimit=5&srprop=snippet`,
    { method: 'GET', headers: { 'user-agent': 'VEXLab/1.0 (educational robotics app)' } },
    10000,
    (data) => (Array.isArray(data?.query?.search) ? data.query.search : []),
    (x) => ({
      title: String(x.title || ''),
      url: x.title ? `https://en.wikipedia.org/wiki/${encodeURIComponent(String(x.title).replace(/ /g, '_'))}` : '',
      snippet: String(x.snippet || ''),
    }),
  );
}

/**
 * Free web search that needs no search key. Runs two keyless web engines in parallel and
 * merges their best results, then falls back to Tavily and Wikipedia. A chat model key
 * (for example GROQ_API_KEY) writes the answer from the results.
 */
export async function freeWebSearch(query: string): Promise<{ results: WebResult[]; source: string; errors: string[] }> {
  const errors: string[] = [];
  const [first, second] = await Promise.allSettled([keenableKeyless(query), firecrawlKeyless(query)]);
  const take = (settled: PromiseSettledResult<WebResult[]>, max: number): WebResult[] => {
    if (settled.status === 'fulfilled') return settled.value.slice(0, max);
    errors.push(settled.reason instanceof Error ? settled.reason.message : String(settled.reason));
    return [];
  };
  const keenable = take(first, 4);
  const firecrawl = take(second, 4);
  const merged: WebResult[] = [];
  const seen = new Set<string>();
  for (let i = 0; i < Math.max(keenable.length, firecrawl.length); i++) {
    for (const item of [keenable[i], firecrawl[i]]) {
      if (item && !seen.has(item.url)) {
        seen.add(item.url);
        merged.push(item);
      }
    }
  }
  if (merged.length > 0) {
    const names: string[] = [];
    if (keenable.length > 0) names.push('Keenable');
    if (firecrawl.length > 0) names.push('Firecrawl');
    return { results: merged, source: names.join(' + '), errors };
  }
  for (const provider of [
    { name: 'Tavily', run: tavilyKeyless },
    { name: 'Wikipedia', run: wikipediaSearch },
  ]) {
    try {
      const results = await provider.run(query);
      if (results.length > 0) return { results, source: provider.name, errors };
      errors.push(`${provider.name} gave no results.`);
    } catch (e) {
      errors.push(e instanceof Error ? e.message : String(e));
    }
  }
  return { results: [], source: '', errors };
}
