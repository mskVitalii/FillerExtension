import type {
  CustomField,
  CvLibrary,
  CvMeta,
  FaqEntry,
  GenerationRules,
  LanguageLevel,
  LegendLibrary,
  OutreachRules,
  PersonalLegend,
  Profile,
} from "@/types/profile";
import type { UrlActivation } from "@/types/application";
import type { CvTemplateLibrary } from "@/types/cv-template";
import type { Job, JobBrief } from "@/types/job";
import type { JobAnalysis } from "@/features/openai/job-analysis";

export interface JobAnalysisCacheEntry {
  /** Fingerprint of the posting's position, company and description the entry was made for. */
  fp: string;
  brief?: JobBrief;
  analysis?: JobAnalysis;
  at: string;
}
import type { ModelCatalog } from "@/features/openai/model-catalog";
import { mergeBackfilledActivations } from "@/features/applications/stats";
import { todayISO } from "@/lib/date-format";
import { projectStorageKey } from "@/features/projects/scope";
import { scopedStorageKey } from "@/features/projects/registry";

/**
 * chrome.storage.local — small local-only data: the user's OpenAI API key
 * and offline caches of Drive-backed documents (spec section 20).
 * Never store large documents here; the source of truth for CV/legend/
 * profile is Google Drive appDataFolder.
 */
export interface LocalStorageSchema {
  openaiApiKey: string;
  /** Models with prices and capabilities from OpenRouter's public list (`features/openai/model-catalog.ts`), refreshed daily. */
  modelCatalogCache: ModelCatalog;
  /** Settings → AI fallback: the user's Anthropic key for answering with Claude when OpenAI fails. Same "local only, never synced" tier as the OpenAI key. */
  anthropicApiKey: string;
  /** spec_5 section C — optional secondary job-search providers, same "local only" trust tier as the OpenAI key. */
  tavilyApiKey: string;
  adzunaAppId: string;
  adzunaAppKey: string;
  profileCache: Profile;
  /** @deprecated superseded by `cvLibraryCache` — read once for migration, never written again. */
  cvMetaCache: CvMeta;
  cvLibraryCache: CvLibrary;
  /** @deprecated superseded by `legendLibraryCache` — read once for migration, never written again. */
  legendCache: PersonalLegend;
  legendLibraryCache: LegendLibrary;
  customFieldsCache: CustomField[];
  languageLevelsCache: LanguageLevel[];
  faqAnswersCache: FaqEntry[];
  generationRulesCache: GenerationRules;
  outreachRulesCache: OutreachRules;
  /** Per-CV `{{placeholder}}` templates (Adapt CV tab), keyed by CvMeta.id — Drive `cvTemplates.json` is the source of truth. */
  cvTemplatesCache: CvTemplateLibrary;
  /** Most recently generated/edited cover letter, so the context menu can insert it. */
  lastCoverLetter: string;
  /** spec_6 — every job URL the extension was activated on, one entry per unique URL, for the submissions chart. */
  activationLog: UrlActivation[];
  /**
   * Once a job posting's position/company/location/description has been
   * determined for a URL (DOM heuristics or the paid AI fallback), keyed by
   * that exact URL so re-opening the panel on it later — a new tab, a
   * restart, a bookmark revisited days later — reuses it instead of paying
   * for `extractJobWithAi` again. `chrome.storage.session`'s per-tab
   * `TabState` already avoids re-detecting within one tab's lifetime; this
   * covers everything that outlives a tab.
   */
  jobExtractionCache: Record<string, Job>;
  /**
   * What the AI already said about a posting (`job-extraction/analysis-cache.ts`): its brief and its
   * cover-letter analysis, keyed by URL and kept only while the posting's text is the same — so
   * opening it again or re-generating a letter doesn't pay for the same analysis twice.
   */
  jobAnalysisCache: Record<string, JobAnalysisCacheEntry>;
  /** spec_7 item 17 — job-search result URLs the user has clicked into, so a repeat search can highlight them; not a timestamped log, just membership. */
  jobSearchVisitedLinks: string[];
  /** AI-suggested search query/tags, keyed by a hash of the CV/legend/profile they were derived from (`job-search/suggestion-cache.ts`). */
  jobSearchSuggestionCache: JobSearchSuggestionCacheEntry[];
  /**
   * Cache keys of Drive-backed documents edited on this device whose Drive
   * write failed (offline, Google not connected). Until they're pushed, the
   * local copy is the newer one: `refreshDriveCaches` uploads it instead of
   * pulling Drive's older copy over it (`storage/drive-cache.ts`).
   */
  driveSyncPending: string[];
  /**
   * Per cache key, the copy of that Drive document this device last saw in Drive (pulled or
   * written) — the base of the three-way merge every Drive write does, so a stale cache can't
   * bring back what another device or the FillerAgent app deleted (`storage/merge3.ts`).
   */
  driveSyncBase: Record<string, unknown>;
  /** When the extension first read each job posting URL (ISO) — the start of its time-to-apply (`ApplicationTiming`). Pruned after `WORK_START_TTL_DAYS`. */
  workStarts: Record<string, string>;
}

export interface JobSearchSuggestionCacheEntry {
  key: string;
  what: string;
  where: string;
  /** Absent until an Adzuna search or suggestion first asked for tags. */
  tags?: string[];
}

/**
 * Keys holding project data (`PROJECT_STORAGE_KEYS`: the Drive caches, the last cover letter, …)
 * are stored per project — `profileCache` in Default, `p:<id>:profileCache` in another one
 * (`features/projects/`). Callers use the plain key; the active project picks the stored one.
 */
export async function getLocal<K extends keyof LocalStorageSchema>(
  key: K,
): Promise<LocalStorageSchema[K] | undefined> {
  const stored = await projectStorageKey(key);
  const result = await chrome.storage.local.get(stored);
  return result[stored];
}

export async function setLocal<K extends keyof LocalStorageSchema>(
  key: K,
  value: LocalStorageSchema[K],
): Promise<void> {
  await chrome.storage.local.set({ [await projectStorageKey(key)]: value });
}

export async function removeLocal<K extends keyof LocalStorageSchema>(key: K): Promise<void> {
  await chrome.storage.local.remove(await projectStorageKey(key));
}

export async function getOpenAiApiKey(): Promise<string | undefined> {
  return getLocal("openaiApiKey");
}

export async function setOpenAiApiKey(key: string): Promise<void> {
  await setLocal("openaiApiKey", key);
}

export async function deleteOpenAiApiKey(): Promise<void> {
  await removeLocal("openaiApiKey");
}

export async function getAnthropicApiKey(): Promise<string | undefined> {
  return getLocal("anthropicApiKey");
}

/** An empty key removes it. */
export async function setAnthropicApiKey(key: string): Promise<void> {
  if (key) await setLocal("anthropicApiKey", key);
  else await removeLocal("anthropicApiKey");
}

/** The search providers' keys — global, not per project. An empty key turns its source off. */
export interface JobSearchCredentials {
  tavilyApiKey: string;
  adzunaAppId: string;
  adzunaAppKey: string;
  /** TheirStack Jobs API (`theirstack-provider.ts`): 1 credit per job returned. */
  theirstackApiKey: string;
  /** LoopCV B2B API (`loopcv-provider.ts`). */
  loopcvApiKey: string;
}

export async function getJobSearchCredentials(): Promise<JobSearchCredentials> {
  const result = await chrome.storage.local.get(["tavilyApiKey", "adzunaAppId", "adzunaAppKey", "theirstackApiKey", "loopcvApiKey"]);
  return {
    tavilyApiKey: result.tavilyApiKey ?? "",
    adzunaAppId: result.adzunaAppId ?? "",
    adzunaAppKey: result.adzunaAppKey ?? "",
    theirstackApiKey: result.theirstackApiKey ?? "",
    loopcvApiKey: result.loopcvApiKey ?? "",
  };
}

export async function setJobSearchCredentials(credentials: JobSearchCredentials): Promise<void> {
  await chrome.storage.local.set(credentials);
}

/**
 * Records that the user actually acted on `url` — ran Autofill or started a
 * cover letter — not merely that the panel was opened there (spec_6); a
 * no-op for a URL already logged, so repeating either action on the same
 * job posting never inflates the count. Query-string/hash variations of the
 * same posting are deliberately NOT normalized here: the caller passes
 * whatever `tab.url` the browser reports, matching how `applicationIdForUrl`
 * treats URLs elsewhere in the extension.
 */
export async function recordUrlActivation(url: string): Promise<void> {
  const log = (await getLocal("activationLog")) ?? [];
  if (log.some((entry) => entry.url === url)) return;
  await setLocal("activationLog", [...log, { url, date: todayISO() }]);
}

export async function getUrlActivations(): Promise<UrlActivation[]> {
  return (await getLocal("activationLog")) ?? [];
}

/** Every project's activations together (Applications → "All projects"), one entry per URL — the earliest. */
export async function getAllProjectsActivations(projectIds: string[]): Promise<UrlActivation[]> {
  const keys = projectIds.map((id) => scopedStorageKey("activationLog", id));
  const stored = await Promise.all(keys.map(async (key) => ((await chrome.storage.local.get(key))?.[key] as UrlActivation[] | undefined) ?? []));
  const byUrl = new Map<string, UrlActivation>();
  for (const entry of stored.flat()) {
    const prev = byUrl.get(entry.url);
    if (!prev || entry.date < prev.date) byUrl.set(entry.url, entry);
  }
  return [...byUrl.values()];
}

/** Removes one URL's activation entry — used when the user deletes it from the Applications list. */
export async function removeUrlActivation(url: string): Promise<void> {
  const log = (await getLocal("activationLog")) ?? [];
  await setLocal(
    "activationLog",
    log.filter((entry) => entry.url !== url),
  );
}

/**
 * Persists `mergeBackfilledActivations`' result so a returning user's
 * pre-existing Drive applications only need backfilling into the log once —
 * every load after the first is a plain read. See that function for why
 * backfilling matters at all.
 */
export async function getUrlActivationsWithBackfill(
  applications: { url: string; createdAt: string }[],
): Promise<UrlActivation[]> {
  const log = await getUrlActivations();
  const merged = mergeBackfilledActivations(log, applications);
  if (merged !== log) await setLocal("activationLog", merged);
  return merged;
}

export async function getCachedJob(url: string): Promise<Job | undefined> {
  const cache = await getLocal("jobExtractionCache");
  return cache?.[url];
}

export async function setCachedJob(url: string, job: Job): Promise<void> {
  const cache = (await getLocal("jobExtractionCache")) ?? {};
  await setLocal("jobExtractionCache", { ...cache, [url]: job });
}

/**
 * Job-search result links the user has actually clicked into (spec_7 item
 * 17) — recorded on click, not derived from a full browsing history, so a
 * later search that resurfaces the same posting can highlight it as
 * already-seen without keeping a growing timestamped log.
 */
export async function getJobSearchVisitedLinks(): Promise<string[]> {
  return (await getLocal("jobSearchVisitedLinks")) ?? [];
}

export async function recordJobSearchLinkVisit(url: string): Promise<void> {
  const visited = await getJobSearchVisitedLinks();
  if (visited.includes(url)) return;
  await setLocal("jobSearchVisitedLinks", [...visited, url]);
}

/** A posting not applied to within this many days is dropped from `workStarts`, keeping it small at thousands of postings a month. */
export const WORK_START_TTL_DAYS = 45;

/** Remembers when work on `url` began — only the first time, so revisiting a posting keeps its original start. */
export async function recordWorkStart(url: string, now = new Date()): Promise<void> {
  if (!url) return;
  const starts = (await getLocal("workStarts")) ?? {};
  if (starts[url]) return;
  const cutoff = now.getTime() - WORK_START_TTL_DAYS * 24 * 60 * 60 * 1000;
  const kept = Object.fromEntries(Object.entries(starts).filter(([, iso]) => Date.parse(iso) >= cutoff));
  await setLocal("workStarts", { ...kept, [url]: now.toISOString() });
}

export async function getWorkStart(url: string): Promise<string | undefined> {
  return (await getLocal("workStarts"))?.[url];
}
