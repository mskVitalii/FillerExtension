/**
 * Three-way merge of one Drive-backed document: `base` is the copy this device last saw in Drive
 * (pulled or written), `local` is this device's copy now, `remote` is what Drive holds now.
 *
 * Only what changed on this device since `base` is applied onto `remote`, so:
 * - an entry deleted elsewhere (in `base`, gone from `remote`) stays deleted even though this
 *   device's stale copy still has it — unless this device edited that very entry meanwhile;
 * - an entry deleted here (in `base`, gone from `local`) is removed from Drive;
 * - edits on both sides to different entries/fields both survive;
 * - the same field edited on both sides: this device's edit wins (it's the user's latest action
 *   here, and a write is only ever made right after it).
 *
 * Arrays whose items all carry a string `id` (FAQ, custom fields, CV and legend libraries' items)
 * merge per id; arrays of `{ language }` (language levels) per language; plain objects per key;
 * anything else is a value. Without a `base` (nothing seen yet) it's a union: nothing is deleted.
 *
 * The FillerAgent desktop app carries the same rules (`src/google/merge3.ts` there), so either
 * side writing Drive can't bring back what the other deleted.
 */

type Json = unknown;

function same(a: Json, b: Json): boolean {
  return JSON.stringify(a) === JSON.stringify(b);
}

function isPlainObject(value: Json): value is Record<string, Json> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** The identity of a list item, or null when the list isn't keyed. */
function itemKey(item: Json): string | null {
  if (!isPlainObject(item)) return null;
  if (typeof item.id === "string" && item.id) return `id:${item.id}`;
  if (typeof item.language === "string" && item.language && !("id" in item)) return `lang:${item.language.toLowerCase()}`;
  return null;
}

function keyedList(list: Json): Map<string, Json> | null {
  if (!Array.isArray(list)) return null;
  const out = new Map<string, Json>();
  for (const item of list) {
    const key = itemKey(item);
    if (key === null || out.has(key)) return null;
    out.set(key, item);
  }
  return out;
}

function mergeLists(base: Json[] | undefined, local: Json[], remote: Json[]): Json[] | null {
  const b = base === undefined ? new Map<string, Json>() : keyedList(base);
  const l = keyedList(local);
  const r = keyedList(remote);
  if (!b || !l || !r) return null;
  const out: Json[] = [];
  for (const [key, remoteItem] of r) {
    const inBase = b.has(key);
    if (!l.has(key)) {
      // Deleted here (it was seen) — or added elsewhere since (never seen): keep only the latter.
      if (!inBase) out.push(remoteItem);
      continue;
    }
    out.push(merge3(b.get(key), l.get(key), remoteItem));
  }
  for (const [key, localItem] of l) {
    if (r.has(key)) continue;
    // Added here — or deleted elsewhere: keep it only if it's new, or this device edited it since.
    if (!b.has(key) || !same(b.get(key), localItem)) out.push(localItem);
  }
  return out;
}

function mergeObjects(base: Record<string, Json> | undefined, local: Record<string, Json>, remote: Record<string, Json>): Record<string, Json> {
  const out: Record<string, Json> = {};
  const keys = new Set([...Object.keys(remote), ...Object.keys(local)]);
  for (const key of keys) {
    const inLocal = key in local && local[key] !== undefined;
    const inRemote = key in remote && remote[key] !== undefined;
    const inBase = base !== undefined && key in base && base[key] !== undefined;
    if (inLocal && inRemote) out[key] = merge3(base?.[key], local[key], remote[key]);
    else if (inRemote) {
      // Removed here since base → stays removed; otherwise added elsewhere.
      if (!inBase) out[key] = remote[key];
    } else if (inLocal) {
      // Removed elsewhere since base → stays removed unless changed here; otherwise added here.
      if (!inBase || !same(base![key], local[key])) out[key] = local[key];
    }
  }
  return out;
}

export function merge3<T>(base: T | undefined | null, local: T, remote: T): T {
  const b = base ?? undefined;
  if (b !== undefined && same(local, b)) return remote;
  if (b !== undefined && same(remote, b)) return local;
  if (same(local, remote)) return local;
  if (Array.isArray(local) && Array.isArray(remote) && (b === undefined || Array.isArray(b))) {
    return (mergeLists(b as Json[] | undefined, local, remote) ?? local) as T;
  }
  if (isPlainObject(local) && isPlainObject(remote) && (b === undefined || isPlainObject(b))) {
    return mergeObjects(b as Record<string, Json> | undefined, local, remote) as T;
  }
  return local;
}
