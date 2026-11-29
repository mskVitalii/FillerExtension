import * as drive from "@/features/google-drive/client";
import { isGoogleConnected } from "@/features/google-drive/auth";
import { getLocal, setLocal, type LocalStorageSchema } from "./local";
import { merge3 } from "./merge3";

/**
 * The cache-then-Drive pattern every Drive-backed document follows (spec
 * section 20): read the `chrome.storage.local` cache first, fall back to the
 * Drive appDataFolder file, populate the cache on a hit, and come back
 * `undefined` when neither has it — including when Google isn't connected yet.
 *
 * Cache-first alone never notices an edit made in another browser, so
 * `refreshDriveCaches` (run when the Side Panel opens and right after
 * "Connect Google") pulls every document below back from Drive.
 *
 * Drive is the single source of truth, shared with the FillerAgent desktop
 * app (which reads and writes the same files, never the extension directly).
 * A write therefore never uploads this device's whole copy over Drive's: it
 * re-reads Drive and applies only what changed here since the copy this
 * device last saw there (`driveSyncBase`, a three-way merge — `merge3.ts`).
 * So an FAQ entry deleted in the app (or another browser) can't come back
 * from this device's stale cache, and one deleted here is removed from Drive.
 */

/** Cache keys holding a plain-text Drive document (`.md`) wrapped as `{ content, updatedAt }`. */
type TextCacheKey = "generationRulesCache" | "outreachRulesCache";

type DriveDoc =
  | { cacheKey: Exclude<keyof LocalStorageSchema, TextCacheKey>; fileName: string; kind: "json" }
  | { cacheKey: TextCacheKey; fileName: string; kind: "text" };

/** Every Drive-backed document that has a local cache — what `refreshDriveCaches` keeps in step with Drive. */
const DRIVE_DOCS: DriveDoc[] = [
  { cacheKey: "profileCache", fileName: "profile.json", kind: "json" },
  { cacheKey: "cvLibraryCache", fileName: "cvLibrary.json", kind: "json" },
  { cacheKey: "legendLibraryCache", fileName: "legendLibrary.json", kind: "json" },
  { cacheKey: "customFieldsCache", fileName: "customFields.json", kind: "json" },
  { cacheKey: "languageLevelsCache", fileName: "languageLevels.json", kind: "json" },
  { cacheKey: "faqAnswersCache", fileName: "faq.json", kind: "json" },
  { cacheKey: "cvTemplatesCache", fileName: "cvTemplates.json", kind: "json" },
  { cacheKey: "generationRulesCache", fileName: "generationRules.md", kind: "text" },
  { cacheKey: "outreachRulesCache", fileName: "outreachRules.md", kind: "text" },
];

// Serializes read-modify-writes of `driveSyncPending` within this context.
let pendingQueue: Promise<unknown> = Promise.resolve();

function updatePending(update: (keys: Set<string>) => void): Promise<void> {
  const next = pendingQueue.then(async () => {
    const stored = (await getLocal("driveSyncPending")) ?? [];
    const keys = new Set(stored);
    update(keys);
    if (keys.size === stored.length && stored.every((key) => keys.has(key))) return;
    await setLocal("driveSyncPending", [...keys]);
  });
  pendingQueue = next.catch(() => undefined);
  return next;
}

// Serializes read-modify-writes of `driveSyncBase` within this context.
let baseQueue: Promise<unknown> = Promise.resolve();

/** The copy of `cacheKey`'s document this device last saw in Drive (pulled or written). */
async function getBase(cacheKey: string): Promise<unknown> {
  return ((await getLocal("driveSyncBase")) ?? {})[cacheKey];
}

/** Records `value` as what Drive holds for `cacheKey` now. */
export function setDriveBase(cacheKey: keyof LocalStorageSchema, value: unknown): Promise<void> {
  const next = baseQueue.then(async () => {
    const bases = (await getLocal("driveSyncBase")) ?? {};
    if (JSON.stringify(bases[cacheKey]) === JSON.stringify(value)) return;
    await setLocal("driveSyncBase", { ...bases, [cacheKey]: value });
  });
  baseQueue = next.catch(() => undefined);
  return next;
}

/** A copy read from Drive becomes both the local cache and the merge base. */
export async function adoptDriveCopy<K extends keyof LocalStorageSchema>(cacheKey: K, value: LocalStorageSchema[K]): Promise<void> {
  await setLocal(cacheKey, value);
  await setDriveBase(cacheKey, value);
}

// One Drive write per document at a time, so two quick saves merge in order instead of racing.
const writeQueues = new Map<string, Promise<unknown>>();

function queued<T>(cacheKey: string, task: () => Promise<T>): Promise<T> {
  const next = (writeQueues.get(cacheKey) ?? Promise.resolve()).then(task);
  writeQueues.set(cacheKey, next.catch(() => undefined));
  return next;
}

/**
 * Re-reads Drive, merges this device's changes since the base into it, writes the result and makes
 * it the new cache + base. `fallbackBase` stands in for a base never recorded (data cached by an
 * older build): the copy this device had before the edit, so the edit's own deletions still apply.
 */
async function mergeAndWriteJson<K extends keyof LocalStorageSchema>(
  cacheKey: K,
  fileName: string,
  value: LocalStorageSchema[K],
  fallbackBase?: unknown,
): Promise<LocalStorageSchema[K]> {
  const base = (await getBase(cacheKey)) ?? fallbackBase;
  const remote = await drive.readJsonFile<LocalStorageSchema[K]>(fileName);
  const merged = remote === null ? value : merge3(base as LocalStorageSchema[K] | undefined, value, remote);
  if (remote === null || JSON.stringify(merged) !== JSON.stringify(remote)) await drive.writeJsonFile(fileName, merged);
  await setDriveBase(cacheKey, merged);
  // A newer edit saved locally meanwhile stays (its own queued write merges it next).
  if (JSON.stringify(await getLocal(cacheKey)) === JSON.stringify(value)) await setLocal(cacheKey, merged);
  return merged;
}

/** True while this device holds an edit of `cacheKey` that never reached Drive — the local copy is then the newer one. */
export async function isDrivePending(cacheKey: keyof LocalStorageSchema): Promise<boolean> {
  return ((await getLocal("driveSyncPending")) ?? []).includes(cacheKey);
}

/** Runs a Drive write for `cacheKey`, remembering a failure so the local edit is pushed later instead of being overwritten. */
async function pushToDrive(cacheKey: keyof LocalStorageSchema, write: () => Promise<unknown>): Promise<void> {
  try {
    await write();
  } catch (err) {
    await updatePending((keys) => keys.add(cacheKey));
    throw err;
  }
  await updatePending((keys) => keys.delete(cacheKey));
}

/** A Drive read that tells "Drive has no such file" (`value: null`) apart from "Drive can't be reached" — only the first may be cached. */
export type DriveRead<T> = { reachable: false } | { reachable: true; value: T | null };

export async function tryReadDriveJson<T>(fileName: string): Promise<DriveRead<T>> {
  try {
    return { reachable: true, value: await drive.readJsonFile<T>(fileName) };
  } catch {
    return { reachable: false };
  }
}

export async function readCachedJson<K extends keyof LocalStorageSchema>(
  cacheKey: K,
  fileName: string,
): Promise<LocalStorageSchema[K] | undefined> {
  const cached = await getLocal(cacheKey);
  if (cached) return cached;
  const remote = await tryReadDriveJson<LocalStorageSchema[K]>(fileName);
  if (remote.reachable && remote.value) {
    await adoptDriveCopy(cacheKey, remote.value);
    return remote.value;
  }
  return undefined;
}

/**
 * Writes the local cache first, so the edit stays on this device even when the Drive write fails;
 * then merges it into Drive's current copy (never a blind overwrite — see the top of this file).
 */
export async function writeCachedJson<K extends keyof LocalStorageSchema>(
  cacheKey: K,
  fileName: string,
  value: LocalStorageSchema[K],
): Promise<void> {
  const previous = await getLocal(cacheKey);
  await setLocal(cacheKey, value);
  await queued(cacheKey, () => pushToDrive(cacheKey, () => mergeAndWriteJson(cacheKey, fileName, value, previous)));
}

/** {@link readCachedJson} for a Markdown document; `updatedAt` is the time it was read from Drive. */
export async function readCachedText(cacheKey: TextCacheKey, fileName: string): Promise<LocalStorageSchema[TextCacheKey] | null> {
  const cached = await getLocal(cacheKey);
  if (cached) return cached;
  try {
    const content = await drive.readTextFile(fileName);
    if (content !== null) {
      const doc = { content, updatedAt: new Date().toISOString() };
      await setLocal(cacheKey, doc);
      await setDriveBase(cacheKey, content);
      return doc;
    }
  } catch {
    // Google not connected yet.
  }
  return null;
}

/** `sourceFileName` — the uploaded file the text came from, kept on this device for downloading it back. */
export async function writeCachedText(
  cacheKey: TextCacheKey,
  fileName: string,
  content: string,
  sourceFileName?: string,
): Promise<void> {
  await setLocal(cacheKey, { content, updatedAt: new Date().toISOString(), ...(sourceFileName ? { sourceFileName } : {}) });
  await queued(cacheKey, () =>
    pushToDrive(cacheKey, async () => {
      await drive.writeTextFile(fileName, content);
      await setDriveBase(cacheKey, content);
    }),
  );
}

/** Brings one cached document in step with Drive; true when the local cache changed. */
async function refreshDoc(doc: DriveDoc): Promise<boolean> {
  return queued(doc.cacheKey, async () => {
    const local = await getLocal(doc.cacheKey);
    if (await isDrivePending(doc.cacheKey)) {
      // This device holds an edit Drive never got: merge it into Drive's current copy (a text
      // document is one value — the edit made here wins).
      if (local == null) return false;
      if (doc.kind === "text") {
        const content = (local as LocalStorageSchema[TextCacheKey]).content;
        await pushToDrive(doc.cacheKey, async () => {
          await drive.writeTextFile(doc.fileName, content);
          await setDriveBase(doc.cacheKey, content);
        });
        return false;
      }
      let merged: unknown = local;
      await pushToDrive(doc.cacheKey, async () => {
        merged = await mergeAndWriteJson(doc.cacheKey, doc.fileName, local as never);
      });
      return JSON.stringify(merged) !== JSON.stringify(local);
    }
    if (doc.kind === "text") {
      const content = await drive.readTextFile(doc.fileName);
      if (content === null) return false;
      await setDriveBase(doc.cacheKey, content);
      const localText = local as LocalStorageSchema[TextCacheKey] | undefined;
      if (localText?.content === content) return false;
      await setLocal(doc.cacheKey, { ...localText, content, updatedAt: new Date().toISOString() });
      return true;
    }
    const remote = await drive.readJsonFile<unknown>(doc.fileName);
    // No Drive file: keep whatever this device has rather than drop it.
    if (remote === null) return false;
    await setDriveBase(doc.cacheKey, remote);
    if (JSON.stringify(remote) === JSON.stringify(local)) return false;
    await setLocal(doc.cacheKey, remote as never);
    return true;
  });
}

/**
 * Re-reads every Drive-backed document into its local cache, so this browser
 * sees what was saved from another one, and pushes edits this device made
 * while Drive was unreachable. Returns true when any cache changed (the
 * caller then reloads what it shows). A no-op while Google isn't connected;
 * a document whose Drive call fails keeps its cache as it was.
 */
export async function refreshDriveCaches(): Promise<boolean> {
  if (!(await isGoogleConnected())) return false;
  const changed = await Promise.all(DRIVE_DOCS.map((doc) => refreshDoc(doc).catch(() => false)));
  return changed.some(Boolean);
}
