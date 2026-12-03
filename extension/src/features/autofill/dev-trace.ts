import { collapse } from "./field-signal";

/**
 * Developer mode's record of one Autofill run (Settings → Developer mode): what the engine decided
 * for every field and which dropdown options it actually saw while picking. Off unless a run is
 * started with `startTrace()` — every hook below is a no-op then, so the engine pays nothing.
 * Kept separate from `dev-snapshot.ts` (which reads the DOM) so the engine and the combobox code
 * can call it without importing the snapshot's DOM walking.
 */

export type TraceOutcome = "filled" | "failed" | "no-value" | "unclassified" | "skipped";

/** One dropdown list as the filler saw it — the facts that tell "the option wasn't there" from "it wasn't loaded yet". */
export interface ListboxSeen {
  /** How the list was read: opened by the filler, typed into (search), or probed by the snapshot. */
  how: "open" | "search" | "probe" | "native";
  /** The search term typed, for `how: "search"`. */
  query?: string;
  /** Option rows rendered when it was read. */
  rows: number;
  /** The total the list declares (`aria-setsize` on its rows), when it does — more than `rows` means a lazy/virtual list. */
  setSize: number | null;
  /** The list's box scrolls: more rows may only load (or render) once scrolled. */
  scrollable: boolean;
  /** Probe only: rows seen in all after scrolling the list to its end, and how many scroll steps it took to stop growing. */
  afterScroll?: { rows: number; steps: number };
  /** The list says it's still loading ("Loading…", a spinner's text, `aria-busy`). */
  loading: boolean;
  /** Option texts (deduplicated, capped). */
  options: string[];
}

export interface FieldTrace {
  /** The profile field it was filled as (or the AI classified it as). */
  field?: string;
  /** The value the filler tried to put in. */
  value?: string;
  outcome: TraceOutcome;
  /** The AI pass chose the option / classified the field. */
  ai?: boolean;
  /** Free-text detail: why it was skipped, what the AI picked. */
  note?: string;
  /** Value before the fill. */
  before?: string;
  /** Every list the filler opened for this field, in order. */
  lists?: ListboxSeen[];
}

const MAX_OPTIONS = 300;

let traces: Map<HTMLElement, FieldTrace> | null = null;
let current: HTMLElement | null = null;

export function startTrace(): void {
  traces = new Map();
  current = null;
}

/** Ends the run's trace and hands it over. */
export function stopTrace(): Map<HTMLElement, FieldTrace> {
  const out = traces ?? new Map();
  traces = null;
  current = null;
  return out;
}

/** The run's trace so far, left running (FillerAgent keeps one trace per page for its whole run). */
export function peekTrace(): Map<HTMLElement, FieldTrace> {
  return traces ?? new Map();
}

export function tracing(): boolean {
  return traces !== null;
}

/** Merges `patch` into `el`'s trace. */
export function traceField(el: HTMLElement, patch: Partial<FieldTrace>): void {
  if (!traces) return;
  const prev = traces.get(el);
  traces.set(el, { outcome: "skipped", ...prev, ...patch, lists: patch.lists ?? prev?.lists });
}

/** The field the next lists seen belong to (the engine fills one field at a time). */
export function setTraceCurrent(el: HTMLElement | null): void {
  if (traces) current = el;
}

function pushList(list: ListboxSeen): void {
  if (!traces || !current) return;
  const prev = traces.get(current) ?? { outcome: "skipped" as const };
  traces.set(current, { ...prev, lists: [...(prev.lists ?? []), list] });
}

/** A list the combobox code opened (or searched) for the current field, read from its rendered rows. */
export function traceListbox(rows: HTMLElement[], how: ListboxSeen["how"], query?: string): void {
  if (!traces || !current) return;
  pushList(describeListbox(rows, how, query));
}

function dedupe(texts: string[]): string[] {
  return [...new Set(texts.map(collapse).filter(Boolean))].slice(0, MAX_OPTIONS);
}

/** The element whose box scrolls the rows: the listbox itself, or a near ancestor with overflow. */
export function scrollContainerOf(rows: HTMLElement[]): HTMLElement | null {
  const first = rows[0];
  if (!first) return null;
  let node: HTMLElement | null = first.closest<HTMLElement>('[role="listbox"]') ?? first.parentElement;
  for (let depth = 0; node && depth < 4; depth++, node = node.parentElement) {
    if (node.scrollHeight > node.clientHeight + 2) return node;
    const overflow = getComputedStyle(node).overflowY;
    if (overflow === "auto" || overflow === "scroll") return node;
  }
  return first.closest<HTMLElement>('[role="listbox"]') ?? first.parentElement;
}

const LOADING_RE = /loading|lädt|laden\b|загрузк|searching|suche läuft|wird geladen/i;

export function describeListbox(rows: HTMLElement[], how: ListboxSeen["how"], query?: string): ListboxSeen {
  const container = scrollContainerOf(rows);
  const declared = rows
    .map((r) => Number.parseInt(r.getAttribute("aria-setsize") ?? "", 10))
    .find((n) => Number.isFinite(n) && n > 0);
  const listbox = rows[0]?.closest('[role="listbox"]');
  const loading =
    listbox?.getAttribute("aria-busy") === "true" ||
    Array.from(container?.children ?? [])
      .filter((child) => !rows.includes(child as HTMLElement))
      .some((child) => LOADING_RE.test(child.textContent ?? ""));
  return {
    how,
    query,
    rows: rows.length,
    setSize: declared ?? null,
    scrollable: Boolean(container && container.scrollHeight > container.clientHeight + 2),
    loading,
    options: dedupe(rows.map((r) => r.textContent ?? "")),
  };
}
