import type { FieldTrace, ListboxSeen } from "./dev-trace";

/**
 * Developer mode's form snapshot (`dev-snapshot.ts` builds it in the page). Its own module with no
 * DOM code, so the background (which merges a tab's frames) and the Side Panel can import it.
 */

export interface SnapshotOption {
  text: string;
  value?: string;
  selected?: boolean;
  disabled?: boolean;
}

export interface SnapshotField {
  /** Position on the page (frame-local), for ordering. */
  index: number;
  frameUrl: string;
  kind: string;
  tag: string;
  type?: string;
  role?: string;
  name?: string;
  id?: string;
  autocomplete?: string;
  placeholder?: string;
  /** What Filler reads as the field's question/label (`fieldQuestionText`). */
  label: string;
  required: boolean;
  disabled: boolean;
  visible: boolean;
  /** aria-* and data-* attributes, and class. */
  attrs: Record<string, string>;
  /** The profile field the offline detector matched, if any. */
  detected: string | null;
  value: string;
  /** A native `<select>`/radio group/datalist's options. */
  options?: SnapshotOption[];
  /** A dropdown read by opening it (probe). */
  probe?: ListboxSeen | null;
  /** What the last Autofill did with it (autofill snapshots only). */
  trace?: FieldTrace;
  /** A select2/selectmenu facade is filled through this native select (and vice versa). */
  facadeOf?: string;
  /** Static, styled HTML of the field with its label — for a sandboxed preview only. */
  html: string;
  box: { width: number; height: number };
}

export interface FormSnapshot {
  id: string;
  at: string;
  url: string;
  title: string;
  /** "agent": saved by FillerAgent during a run (a step left, a submit, a stop). */
  trigger: "autofill" | "manual" | "agent";
  /** Dropdowns were opened and scrolled to read every option. */
  probed: boolean;
  frames: string[];
  fields: SnapshotField[];
  /** Fields whose HTML copy was dropped to stay within the size budget. */
  truncatedHtml: number;
}

/** Several frames' snapshots as one (the background merges a tab's frames). */
export function mergeSnapshots(parts: FormSnapshot[], trigger: FormSnapshot["trigger"]): FormSnapshot | null {
  if (parts.length === 0) return null;
  const top = parts[0];
  return {
    ...top,
    trigger,
    probed: parts.some((p) => p.probed),
    frames: parts.flatMap((p) => p.frames),
    fields: parts.flatMap((p) => p.fields),
    truncatedHtml: parts.reduce((n, p) => n + p.truncatedHtml, 0),
  };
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
export function listLooksPartial(field: SnapshotField): boolean {
  const lists = [...(field.trace?.lists ?? []), ...(field.probe ? [field.probe] : [])];
  return lists.some(
    (l) =>
      (l.setSize !== null && l.setSize > l.rows) ||
      (l.afterScroll !== undefined && l.afterScroll.rows > l.rows) ||
      l.loading ||
      (l.scrollable && l.how !== "probe" && l.how !== "search"),
  );
}
