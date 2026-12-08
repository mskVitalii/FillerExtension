import type { Job } from "@/types/job";
import type { InterviewPrep, InterviewPrepRun } from "@/types/interview-prep";
import * as drive from "@/features/google-drive/client";
import { applicationIdForUrl } from "@/features/applications/id";

/** Next to the application, outside `applications/` (`listApplicationFiles` treats every name there as a record). */
export function interviewPrepDriveName(id: string): string {
  return `interviewPrep/${id}.json`;
}

const localKey = (id: string) => `interviewPrep:${id}`;
const runKey = (id: string) => `interviewPrepRun:${id}`;

/** The posting's application id — a posting read from pasted text has no URL, so its company and title stand in. */
export function interviewPrepId(job: Pick<Job, "url" | "company" | "position">): Promise<string> {
  return applicationIdForUrl(job.url || `prep:${job.company}|${job.position}`);
}

/** Local copy first (the panel opens instantly), else Drive — another browser's or the agent's. */
export async function getInterviewPrep(id: string, fresh = false): Promise<InterviewPrep | null> {
  if (!fresh) {
    const local = (await chrome.storage.local.get(localKey(id)))[localKey(id)] as InterviewPrep | undefined;
    if (local) return local;
  }
  try {
    const remote = await drive.readJsonFile<InterviewPrep>(interviewPrepDriveName(id));
    if (remote) await chrome.storage.local.set({ [localKey(id)]: remote });
    return remote;
  } catch {
    // Drive not connected or unreachable: the local copy (if any) is all there is.
    if (!fresh) return null;
    return ((await chrome.storage.local.get(localKey(id)))[localKey(id)] as InterviewPrep | undefined) ?? null;
  }
}

/** Saved locally always, and to Drive when it's connected — a failed Drive write keeps the local copy. */
export async function saveInterviewPrep(prep: InterviewPrep): Promise<void> {
  await chrome.storage.local.set({ [localKey(prep.id)]: prep });
  await drive.writeJsonFile(interviewPrepDriveName(prep.id), prep).catch(() => undefined);
}

export async function deleteInterviewPrep(id: string): Promise<void> {
  await chrome.storage.local.remove(localKey(id));
  await drive.deleteFile(interviewPrepDriveName(id)).catch(() => undefined);
}

export async function getInterviewPrepRun(id: string): Promise<InterviewPrepRun | undefined> {
  return (await chrome.storage.session.get(runKey(id)))[runKey(id)] as InterviewPrepRun | undefined;
}

export async function setInterviewPrepRun(id: string, run: InterviewPrepRun): Promise<void> {
  await chrome.storage.session.set({ [runKey(id)]: run });
}

/** Calls `onChange` whenever the run for `id` changes (the background writes it as it goes). */
export function watchInterviewPrepRun(id: string, onChange: (run: InterviewPrepRun | undefined) => void): () => void {
  const listener = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
    if (area === "session" && runKey(id) in changes) onChange(changes[runKey(id)].newValue as InterviewPrepRun | undefined);
  };
  chrome.storage.onChanged.addListener(listener);
  return () => chrome.storage.onChanged.removeListener(listener);
}
