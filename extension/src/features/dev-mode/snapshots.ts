import type { FormSnapshot } from "@/features/autofill/dev-snapshot-types";
import { applicationIdForUrl } from "@/features/applications/id";

/**
 * Developer mode's form snapshots, kept in `chrome.storage.local` only (debugging data, never
 * synced to Drive): the latest one per application (keyed like the Drive record,
 * `applicationIdForUrl`), and only the most recent few applications — each can be a few hundred KB.
 */

const KEY_PREFIX = "formSnapshot:";
const INDEX_KEY = "formSnapshotIndex";
const KEEP = 12;

export interface SnapshotIndexEntry {
  appId: string;
  url: string;
  at: string;
  fields: number;
}

async function readIndex(): Promise<SnapshotIndexEntry[]> {
  const stored = (await chrome.storage.local.get(INDEX_KEY))[INDEX_KEY] as SnapshotIndexEntry[] | undefined;
  return Array.isArray(stored) ? stored : [];
}

export async function listFormSnapshots(): Promise<SnapshotIndexEntry[]> {
  return readIndex();
}

export async function saveFormSnapshot(jobUrl: string, snapshot: FormSnapshot): Promise<void> {
  const appId = await applicationIdForUrl(jobUrl || snapshot.url);
  const entry: SnapshotIndexEntry = { appId, url: jobUrl || snapshot.url, at: snapshot.at, fields: snapshot.fields.length };
  const index = [entry, ...(await readIndex()).filter((e) => e.appId !== appId)];
  const dropped = index.slice(KEEP);
  await chrome.storage.local.set({ [KEY_PREFIX + appId]: snapshot, [INDEX_KEY]: index.slice(0, KEEP) });
  if (dropped.length > 0) await chrome.storage.local.remove(dropped.map((e) => KEY_PREFIX + e.appId));
}

export async function getFormSnapshotById(appId: string): Promise<FormSnapshot | null> {
  const key = KEY_PREFIX + appId;
  return ((await chrome.storage.local.get(key))[key] as FormSnapshot | undefined) ?? null;
}

export async function getFormSnapshot(jobUrl: string): Promise<FormSnapshot | null> {
  if (!jobUrl) return null;
  return getFormSnapshotById(await applicationIdForUrl(jobUrl));
}

export async function deleteFormSnapshot(appId: string): Promise<void> {
  const index = (await readIndex()).filter((e) => e.appId !== appId);
  await chrome.storage.local.set({ [INDEX_KEY]: index });
  await chrome.storage.local.remove(KEY_PREFIX + appId);
}

/** Fields the snapshot flags for a look: a list that may not have loaded every option, a fill that failed. */
export function snapshotWarnings(snapshot: FormSnapshot): { lazyLists: number; failed: number; unclassified: number } {
  let lazyLists = 0;
  let failed = 0;
  let unclassified = 0;
  for (const f of snapshot.fields) {
    if (listLooksPartial(f)) lazyLists++;
    if (f.trace?.outcome === "failed") failed++;
    if (f.trace?.outcome === "unclassified") unclassified++;
  }
  return { lazyLists, failed, unclassified };
}

/** A dropdown whose list declares more rows than it rendered, grew on scroll, or scrolls/loads with rows hidden. */
export function listLooksPartial(field: FormSnapshot["fields"][number]): boolean {
  const lists = [...(field.trace?.lists ?? []), ...(field.probe ? [field.probe] : [])];
  return lists.some(
    (l) =>
      (l.setSize !== null && l.setSize > l.rows) ||
      (l.afterScroll !== undefined && l.afterScroll.rows > l.rows) ||
      l.loading ||
      (l.scrollable && l.how !== "probe" && l.how !== "search"),
  );
}
