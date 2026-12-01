import type { Job, JobBrief } from "@/types/job";
import type { JobAnalysis } from "@/features/openai/job-analysis";
import { getLocal, setLocal, type JobAnalysisCacheEntry } from "@/features/storage/local";
import { jobFingerprint } from "./fingerprint";

export { jobFingerprint };

/**
 * The AI's reading of a posting, saved per URL: the brief (language, keywords, contact) and the
 * cover-letter analysis. A posting opened again, a letter written again, a run that got stuck and
 * goes again — none of them pays for the same analysis twice. An entry counts only while the
 * posting's own text is unchanged (`fingerprint`); an edited or re-published posting is read anew.
 */

const MAX_ENTRIES = 300;

async function entryFor(job: Job): Promise<JobAnalysisCacheEntry | undefined> {
  if (!job.url) return undefined;
  const entry = (await getLocal("jobAnalysisCache"))?.[job.url];
  return entry && entry.fp === jobFingerprint(job) ? entry : undefined;
}

async function update(job: Job, patch: Partial<Pick<JobAnalysisCacheEntry, "brief" | "analysis">>): Promise<void> {
  if (!job.url) return;
  const cache = (await getLocal("jobAnalysisCache")) ?? {};
  const fp = jobFingerprint(job);
  const old = cache[job.url];
  const entry: JobAnalysisCacheEntry = { ...(old && old.fp === fp ? old : {}), ...patch, fp, at: new Date().toISOString() };
  const next = { ...cache, [job.url]: entry };
  const urls = Object.keys(next);
  if (urls.length > MAX_ENTRIES) {
    urls.sort((a, b) => next[a].at.localeCompare(next[b].at));
    for (const url of urls.slice(0, urls.length - MAX_ENTRIES)) delete next[url];
  }
  await setLocal("jobAnalysisCache", next);
}

export async function getCachedBrief(job: Job): Promise<JobBrief | undefined> {
  return (await entryFor(job).catch(() => undefined))?.brief;
}

export function saveBrief(job: Job, brief: JobBrief): Promise<void> {
  return update(job, { brief }).catch(() => undefined);
}

export async function getCachedAnalysis(job: Job): Promise<JobAnalysis | undefined> {
  return (await entryFor(job).catch(() => undefined))?.analysis;
}

export function saveAnalysis(job: Job, analysis: JobAnalysis): Promise<void> {
  return update(job, { analysis }).catch(() => undefined);
}
