import type { AdaptedCvRecord, Application, ApplicationStatus, ApplicationTiming, JobPostingRecord } from "@/types/application";
import type { Job } from "@/types/job";
import * as drive from "@/features/google-drive/client";
import { applicationIdForUrl } from "./id";
import { formatJobPosting, jobPostingFileName } from "./job-posting";
import { DEFAULT_PROJECT_ID, projectOf } from "@/features/projects/registry";
import { currentProjectId } from "@/features/projects/scope";
import { deleteInterviewPrep } from "@/features/interview-prep/repository";

function fileName(id: string): string {
  return `applications/${id}.json`;
}

/** Deliberately *not* under `applications/` — `listApplicationFiles` treats every name containing that as a record. */
function adaptedCvDriveName(id: string): string {
  return `adaptedCv/${id}.pdf`;
}

/** Same reason as {@link adaptedCvDriveName} for staying outside `applications/`. */
function jobPostingDriveName(id: string): string {
  return `jobPosting/${id}.md`;
}

/**
 * Serializes read-modify-write updates per application within this page:
 * the cover-letter autosave and an adapted-CV save can land on the same
 * record at the same moment, and without this the second write would drop
 * the first one's field.
 */
const pendingWrites = new Map<string, Promise<unknown>>();

function updateApplication<T>(id: string, update: () => Promise<T>): Promise<T> {
  const previous = pendingWrites.get(id) ?? Promise.resolve();
  const next = previous.catch(() => undefined).then(update);
  pendingWrites.set(id, next);
  void next.finally(() => {
    if (pendingWrites.get(id) === next) pendingWrites.delete(id);
  });
  return next;
}

/** A fresh record for `job`, or `existing` with the job details refreshed — every other field carries over. */
function baseRecord(id: string, job: Job, existing: Application | null, now: string, projectId: string): Application {
  // A record stays in the project it was first saved in.
  const owner = existing ? projectOf(existing) : projectId;
  return {
    coverLetter: "",
    createdAt: now,
    status: "draft",
    ...existing,
    ...(owner !== DEFAULT_PROJECT_ID ? { projectId: owner } : {}),
    id,
    company: job.company,
    position: job.position,
    url: job.url,
    job,
    updatedAt: now,
  };
}

/**
 * Writes the posting's Markdown copy next to the record. The cover-letter
 * autosave lands here on every edit, so the file is only rewritten when the
 * job itself changed since the last save (or was never saved as a file).
 */
async function syncJobPosting(id: string, job: Job, existing: Application | null, now: string): Promise<JobPostingRecord> {
  const markdown = formatJobPosting(job);
  if (existing?.jobPosting && formatJobPosting(existing.job) === markdown) {
    return { ...existing.jobPosting, fileName: jobPostingFileName(job) };
  }
  const driveName = jobPostingDriveName(id);
  await drive.writeTextFile(driveName, markdown);
  return { driveName, fileName: jobPostingFileName(job), savedAt: now };
}

export async function getApplicationByUrl(url: string): Promise<Application | null> {
  if (!url) return null;
  const id = await applicationIdForUrl(url);
  return drive.readJsonFile<Application>(fileName(id));
}

/** Every saved application, most recently updated first — the source list for a "jobs applied to" view. */
export async function getAllApplications(): Promise<Application[]> {
  const names = await drive.listApplicationFiles();
  const applications = await Promise.all(names.map((name) => drive.readJsonFile<Application>(name)));
  return applications
    .filter((app): app is Application => app !== null)
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
}

/**
 * Saves the current job + cover-letter draft to Drive (spec sections 6, 19)
 * — application data must live in the user's own `appDataFolder`, not stay
 * extension-local. Re-generating/editing the letter for the same job URL
 * updates the same record (keyed by `applicationIdForUrl`) instead of
 * creating a new one each time; `createdAt`/`status`/`adaptedCv` carry over.
 */
export async function saveCoverLetterDraft(
  job: Job,
  coverLetter: string,
  translation?: { language: string; content: string } | null,
): Promise<void> {
  if (!job.url || !coverLetter) return;
  const id = await applicationIdForUrl(job.url);
  await updateApplication(id, async () => {
    const existing = await drive.readJsonFile<Application>(fileName(id));
    const now = new Date().toISOString();
    const application: Application = {
      ...baseRecord(id, job, existing, now, await currentProjectId()),
      coverLetter,
      translation: translation ?? existing?.translation,
      jobPosting: await syncJobPosting(id, job, existing, now),
    };
    await drive.writeJsonFile(fileName(id), application);
  });
}

/**
 * Keeps the adapted CV sent for this posting next to its application —
 * creating the record if no cover letter was saved yet. One PDF per
 * posting: a newer adaptation replaces the previous one.
 */
export async function saveAdaptedCv(
  job: Job,
  pdf: File,
  source: Pick<AdaptedCvRecord, "cvId" | "cvFileName" | "values">,
): Promise<AdaptedCvRecord | null> {
  if (!job.url) return null;
  const id = await applicationIdForUrl(job.url);
  return updateApplication(id, async () => {
    const driveName = adaptedCvDriveName(id);
    await drive.writeBinaryFile(driveName, pdf);
    const now = new Date().toISOString();
    const record: AdaptedCvRecord = { driveName, fileName: pdf.name, ...source, savedAt: now };
    const existing = await drive.readJsonFile<Application>(fileName(id));
    const jobPosting = await syncJobPosting(id, job, existing, now);
    await drive.writeJsonFile(fileName(id), { ...baseRecord(id, job, existing, now, await currentProjectId()), adaptedCv: record, jobPosting });
    return record;
  });
}

export async function getAdaptedCvFile(record: AdaptedCvRecord): Promise<File | null> {
  const blob = await drive.readBinaryFile(record.driveName);
  return blob ? new File([blob], record.fileName, { type: "application/pdf" }) : null;
}

/**
 * The posting as it was when the application was saved. Records from before
 * postings were kept as files fall back to their embedded `job`, so every
 * application in the list can show one.
 */
export async function getJobPostingFile(application: Application): Promise<File> {
  const record = application.jobPosting;
  const markdown = (record && (await drive.readTextFile(record.driveName))) ?? formatJobPosting(application.job);
  const name = record?.fileName ?? jobPostingFileName(application);
  // text/plain, not text/markdown: Chrome shows the former in a tab, but downloads the latter.
  return new File([markdown], name, { type: "text/plain;charset=utf-8" });
}

/**
 * The record's timing once it's marked applied: kept if it already has one
 * (re-marking mustn't stretch it), else from `startedAt` (when the posting
 * was first read; the record's creation as a stand-in) to now.
 */
export function timingOnApplied(existing: Pick<Application, "timing" | "createdAt"> | null, startedAt: string | undefined, now: Date): ApplicationTiming {
  if (existing?.timing) return existing.timing;
  const start = startedAt ?? existing?.createdAt ?? now.toISOString();
  const durationMs = Math.max(0, now.getTime() - Date.parse(start));
  return { startedAt: start, submittedAt: now.toISOString(), durationMs };
}

/** `startedAt` — when work on the posting began (`getWorkStart`), used the first time a record turns "applied". */
export async function setApplicationStatus(id: string, status: ApplicationStatus, startedAt?: string): Promise<Application | null> {
  return updateApplication(id, async () => {
    const existing = await drive.readJsonFile<Application>(fileName(id));
    if (!existing) return null;
    const now = new Date();
    const next: Application = { ...existing, status, updatedAt: now.toISOString() };
    if (status === "applied") next.timing = timingOnApplied(existing, startedAt, now);
    await drive.writeJsonFile(fileName(id), next);
    return next;
  });
}

/**
 * "Mark as applied" in the main view — the signal that ends the posting's
 * time-to-apply. Creates the record when nothing was saved for it yet (an
 * application made with Autofill alone).
 */
export async function markJobApplied(job: Job, startedAt: string | undefined): Promise<Application | null> {
  if (!job.url) return null;
  const id = await applicationIdForUrl(job.url);
  return updateApplication(id, async () => {
    const existing = await drive.readJsonFile<Application>(fileName(id));
    const now = new Date();
    const iso = now.toISOString();
    const base = baseRecord(id, job, existing, existing?.createdAt ?? startedAt ?? iso, await currentProjectId());
    const application: Application = {
      ...base,
      status: "applied",
      updatedAt: iso,
      timing: timingOnApplied(existing, startedAt, now),
      jobPosting: await syncJobPosting(id, job, existing, iso),
    };
    await drive.writeJsonFile(fileName(id), application);
    return application;
  });
}

/** Removes a saved application record from Drive — the "delete" action on an Applications list row — along with its adapted CV, posting copy and interview preparation. */
export async function deleteApplication(id: string): Promise<void> {
  await updateApplication(id, async () => {
    await drive.deleteFile(adaptedCvDriveName(id)).catch(() => undefined);
    await drive.deleteFile(jobPostingDriveName(id)).catch(() => undefined);
    await deleteInterviewPrep(id).catch(() => undefined);
    await drive.deleteFile(fileName(id));
  });
}
