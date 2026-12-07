import type { JobSearchQuery, JobSearchResult } from "@/types/job-search";
import { formatSalaryRange } from "@/lib/salary";
import { adzunaLocation, ADZUNA_MARKETS, type AdzunaLocation } from "./adzuna-country";
import { dropStalePostings, MAX_POSTING_AGE_DAYS } from "./freshness";
import { titleFitsGrades } from "./grades";
import { adzunaExcludeWords } from "./negative";
import { searchTerms } from "./terms";

interface AdzunaJob {
  title: string;
  company?: { display_name?: string };
  location?: { display_name?: string };
  redirect_url: string;
  salary_min?: number;
  salary_max?: number;
  description?: string;
  /** ISO timestamp of when Adzuna first saw the posting, e.g. "2013-11-08T18:07:39Z". */
  created?: string;
}

interface AdzunaResponse {
  results: AdzunaJob[];
}

/** Reuses the app's one canonical salary-range display format (`lib/salary.ts`) rather than a second one. */
function formatSalary(min?: number, max?: number): string {
  if (!min && !max) return "";
  return formatSalaryRange({ low: Math.round(min ?? max ?? 0), high: Math.round(max ?? min ?? 0) });
}

export interface AdzunaCredentials {
  appId: string;
  appKey: string;
}

/**
 * spec_5 section C, option 3: Adzuna's own job-search API — structured
 * listings, no AI parse pass. Every parameter below is from Adzuna's own
 * spec (developer.adzuna.com/swagger/spec/test2.json) and was checked against
 * the live API on the German endpoint:
 *
 *  - `title_only`: every word must be in the job title. The search terms are
 *    job titles, so this is what they mean: "Backend Engineer" in `what` also
 *    matches any posting whose text mentions a backend engineer (474 hits,
 *    "Senior Embedded Software Engineer" among them), in the title 302. A term
 *    that finds nothing in titles on page 1 ("Golang") is asked again as
 *    `what`, which searches the whole posting.
 *  - The grade never goes into the query: "junior Backend Engineer" finds 19
 *    postings (mostly not junior), "mid Backend Engineer" 2. The grades filter
 *    the titles afterwards instead (`titleFitsGrades`), and the request count
 *    no longer multiplies by them.
 *  - `where` is the city alone; the country is the endpoint (`adzunaLocation`).
 *  - Remote only: `what_or` with the country's words for it — any of them in
 *    the posting ("Backend Engineer remote" as `what` finds 6, this 90).
 *  - `max_days_old` = the app's freshness cut, `sort_by=date`, 50 per page
 *    (Adzuna's maximum), so a page is the newest matching postings.
 *  - `what_exclude`: the single words of "what I don't want" (`negative.ts`).
 *
 * `what_and`/`what_phrase`/`category`/`salary_*`/`full_time`/`permanent`/
 * `distance` aren't used: the panel has no field for them, `category` drops
 * the many postings Adzuna leaves "unknown", and `distance` (default 5 km)
 * changed nothing for Berlin or Munich.
 */
function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

/** Gap between sequential Adzuna requests (see `searchAdzunaJobs`) — enough to stay clear of their per-second rate limit. */
const REQUEST_GAP_MS = 350;
/** Upper bound on searches (search terms) per run. */
export const MAX_ADZUNA_REQUESTS = 12;
/** Adzuna's own maximum. */
export const ADZUNA_RESULTS_PER_PAGE = 50;
/** One Adzuna request; it normally answers in under 2 s. */
const ADZUNA_TIMEOUT_MS = 15_000;

/** How postings in each market say "remote", for `what_or` (any of them matches). */
const REMOTE_WORDS: Record<string, string> = {
  de: "remote homeoffice",
  at: "remote homeoffice",
  ch: "remote homeoffice télétravail",
  fr: "remote télétravail",
  be: "remote télétravail thuiswerk",
  nl: "remote thuiswerken thuiswerk",
  es: "remote remoto teletrabajo",
  mx: "remote remoto",
  it: "remote remoto",
  br: "remote remoto",
  pl: "remote zdalna zdalnie",
};

/** `title`: the term must be in the job title (the default); `anywhere`: in the title or the description. */
export type AdzunaMatch = "title" | "anywhere";

export function buildAdzunaUrl(
  term: string,
  query: Pick<JobSearchQuery, "remoteOnly" | "negative">,
  credentials: AdzunaCredentials,
  location: { country: string; where: string },
  page: number,
  match: AdzunaMatch = "title",
): string {
  const url = new URL(`https://api.adzuna.com/v1/api/jobs/${location.country}/search/${page}`);
  url.searchParams.set("app_id", credentials.appId);
  url.searchParams.set("app_key", credentials.appKey);
  url.searchParams.set("results_per_page", String(ADZUNA_RESULTS_PER_PAGE));
  url.searchParams.set("content-type", "application/json");
  if (term) url.searchParams.set(match === "title" ? "title_only" : "what", term);
  if (location.where) url.searchParams.set("where", location.where);
  if (query.remoteOnly) url.searchParams.set("what_or", REMOTE_WORDS[location.country] ?? "remote");
  const exclude = adzunaExcludeWords(query.negative);
  if (exclude) url.searchParams.set("what_exclude", exclude);
  url.searchParams.set("max_days_old", String(MAX_POSTING_AGE_DAYS));
  url.searchParams.set("sort_by", "date");
  return url.toString();
}

/** Waits between retries of a failed request (5xx, 429): Adzuna's outages are often a few seconds long. */
export const ADZUNA_RETRY_DELAYS_MS = [1000, 3000];
/** The longest `Retry-After` honoured; a longer one gives up at once instead of stalling the search. */
const MAX_RETRY_AFTER_MS = 10_000;

/**
 * A request Adzuna answered with an error. `message` is short and readable — never the response
 * body itself (an outage answers with a whole HTML page); `fatal` means every other request of
 * this search would fail the same way (down, bad key, rate limit), so the search stops asking.
 */
export class AdzunaError extends Error {
  constructor(
    readonly status: number,
    message: string,
    readonly fatal: boolean,
  ) {
    super(message);
    this.name = "AdzunaError";
  }
}

/**
 * A short message for an Adzuna error response. Adzuna's JSON errors carry `exception`/`display`
 * text worth showing; an HTML page (its "Uh oh, something isn't right" outage page) or anything
 * else is reduced to the status.
 */
export function adzunaErrorMessage(status: number, body: string): string {
  const detail = adzunaErrorDetail(body);
  const tail = detail ? `: ${detail}` : "";
  if (status === 401 || status === 403) return `Adzuna rejected the app ID / key (${status}) — check them in Settings${tail}`;
  if (status === 429) return `Adzuna's rate limit was hit (429) — try again in a minute`;
  if (status >= 500) return `Adzuna is temporarily unavailable (${status}) — try again later`;
  if (status === 400) return `Adzuna didn't accept the search (400)${tail}`;
  return `Adzuna search failed (${status})${tail}`;
}

/** The readable part of an error body: JSON `display`/`exception`/`message`, or short plain text; never HTML. */
function adzunaErrorDetail(body: string): string {
  const text = body.trim();
  if (!text || /^<|<html|<!doctype/i.test(text)) return "";
  try {
    const json = JSON.parse(text) as Record<string, unknown>;
    const pick = [json.display, json.exception, json.message, json.error].find((v) => typeof v === "string" && v.trim());
    return pick ? String(pick).trim().slice(0, 160) : "";
  } catch {
    return text.length <= 160 && !/[<>{}]/.test(text) ? text : "";
  }
}

function retryAfterMs(res: Response): number | null {
  const raw = res.headers.get("retry-after");
  if (!raw) return null;
  const secs = Number(raw);
  if (Number.isFinite(secs)) return secs * 1000;
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : Math.max(0, at - Date.now());
}

function abortableSleep(ms: number, signal?: AbortSignal): Promise<void> {
  if (!signal) return sleep(ms);
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const timer = setTimeout(resolve, ms);
    signal.addEventListener("abort", () => (clearTimeout(timer), reject(signal.reason)), { once: true });
  });
}

/** One request, retried with backoff (`ADZUNA_RETRY_DELAYS_MS`) while Adzuna answers 5xx or 429. */
async function fetchAdzuna(url: string, signal?: AbortSignal): Promise<AdzunaResponse> {
  for (let attempt = 0; ; attempt++) {
    const timeout = AbortSignal.timeout(ADZUNA_TIMEOUT_MS);
    let res: Response;
    try {
      res = await fetch(url, { signal: signal ? AbortSignal.any([signal, timeout]) : timeout });
    } catch (err) {
      if (timeout.aborted) throw new Error(`timed out after ${ADZUNA_TIMEOUT_MS / 1000} s`);
      throw err;
    }
    if (res.ok) return (await res.json()) as AdzunaResponse;
    const transient = res.status >= 500 || res.status === 429;
    const wait = res.status === 429 ? (retryAfterMs(res) ?? ADZUNA_RETRY_DELAYS_MS[attempt]) : ADZUNA_RETRY_DELAYS_MS[attempt];
    if (transient && wait !== undefined && wait <= MAX_RETRY_AFTER_MS && !signal?.aborted) {
      await res.body?.cancel().catch(() => undefined);
      await abortableSleep(wait, signal);
      continue;
    }
    const body = await res.text().catch(() => "");
    throw new AdzunaError(res.status, adzunaErrorMessage(res.status, body), transient || res.status === 401 || res.status === 403);
  }
}

async function searchOneTag(
  tag: string,
  query: JobSearchQuery,
  credentials: AdzunaCredentials,
  location: AdzunaLocation,
  page: number,
  signal?: AbortSignal,
): Promise<JobSearchResult[]> {
  let data = await fetchAdzuna(buildAdzunaUrl(tag, query, credentials, location, page), signal);
  // Nothing has the term in its title (a skill like "Golang" rather than a title): look in the whole posting.
  if (data.results.length === 0 && page === 1 && !signal?.aborted) {
    await sleep(REQUEST_GAP_MS);
    data = await fetchAdzuna(buildAdzunaUrl(tag, query, credentials, location, page, "anywhere"), signal);
  }
  const jobs = data.results
    .filter((job) => titleFitsGrades(job.title, query.grades))
    .map((job) => ({
      title: job.title,
      company: job.company?.display_name ?? "",
      location: job.location?.display_name ?? "",
      url: job.redirect_url,
      salary: formatSalary(job.salary_min, job.salary_max),
      snippet: (job.description ?? "").slice(0, 300),
      postedAt: job.created ?? "",
      source: "adzuna" as const,
      tag,
    }));
  return dropStalePostings(jobs);
}

export interface AdzunaSearchOutcome {
  results: JobSearchResult[];
  /** One message per tag whose request failed (spec_7 item 13) — a 429 on one tag no longer aborts the whole search. */
  warnings: string[];
}

/**
 * `query.tags`, when set (see `suggest-search-tags.ts`), is a small set of
 * title synonyms/per-language variants — run as one Adzuna search per tag
 * and merged (`title_only`/`what_or` match single words, not phrases, so the
 * tags can't share one request). Falls back to the query's own terms
 * (`terms`, or the single `what`) when no tags were resolved.
 *
 * Requests run **sequentially**, not `Promise.all` — firing every tag at
 * once routinely tripped Adzuna's rate limit (spec_7 item 13). Each tag is
 * independently try/caught: one 429 no longer aborts the whole search, it
 * just contributes a warning and the rest still come back. `onTagResults`
 * sees each tag's new results as soon as they arrive, so the panel can show
 * them before the last tag is done.
 */
export async function searchAdzunaJobs(
  query: JobSearchQuery,
  credentials: AdzunaCredentials,
  profileCountry: string,
  page = 1,
  onTagResults?: (results: JobSearchResult[]) => void,
  signal?: AbortSignal,
): Promise<AdzunaSearchOutcome> {
  const location = adzunaLocation(query.where, profileCountry);
  if (!location.country) {
    return { results: [], warnings: [`Adzuna has no jobs in "${location.unsupported}" — it covers ${ADZUNA_MARKETS}.`] };
  }
  const terms = searchTerms(query);
  const allTags = query.tags && query.tags.length > 0 ? query.tags : terms.length > 0 ? terms : [query.what];
  const tags = allTags.slice(0, MAX_ADZUNA_REQUESTS);

  const seen = new Set<string>();
  const merged: JobSearchResult[] = [];
  const warnings: string[] = [];
  if (allTags.length > tags.length) {
    warnings.push(`Adzuna searched only the first ${tags.length} of ${allTags.length} search terms.`);
  }

  let failed = 0;
  let firstError: unknown = null;
  let succeeded = 0;
  for (let i = 0; i < tags.length; i++) {
    if (signal?.aborted) break;
    const tag = tags[i];
    try {
      const jobs = await searchOneTag(tag, query, credentials, location, page, signal);
      const fresh = jobs.filter((job) => !seen.has(job.url));
      for (const job of fresh) seen.add(job.url);
      merged.push(...fresh);
      succeeded++;
      if (fresh.length > 0) onTagResults?.(fresh);
    } catch (err) {
      failed++;
      firstError ??= err;
      // Adzuna down, the key rejected or the rate limit still hit after the retries: the other
      // terms would fail the same way, so one line says it once instead of one per term.
      if (err instanceof AdzunaError && err.fatal && (succeeded === 0 || err.status === 429 || err.status === 401 || err.status === 403)) {
        if (succeeded === 0) throw err;
        warnings.push(`${err.message} — ${tags.length - i} of ${tags.length} search terms weren't searched.`);
        break;
      }
      warnings.push(`"${tag}" — ${err instanceof Error ? err.message : "search failed"}`);
    }
    if (i < tags.length - 1) await sleep(REQUEST_GAP_MS);
  }

  // Every request failed (bad key, Adzuna down): that's an error, not "no postings".
  if (failed === tags.length && firstError) throw firstError;
  return { results: merged, warnings };
}
