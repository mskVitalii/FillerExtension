import type { CvAnchor, CvVariable } from "@/types/cv-template";

/**
 * A rule set up in FillerAgent's CV editor marks its place in the CV by quoting it, instead of a
 * `{{placeholder}}` typed into the file: the quote plus the text around it, so "Berlin" in the
 * address isn't confused with "Berlin" in a job. The file never changes. Every reader (pdf.js text,
 * the PDF's own streams, Word runs, LaTeX source) spaces text differently, so quotes are matched
 * without whitespace and with dashes, quotes and ligatures normalized.
 */

const CONTEXT = 40;

export interface Compact {
  chars: string;
  /** Index in the original text of each char, and where that original char ends. */
  start: number[];
  end: number[];
}

function normalizeChar(char: string): string {
  if (/[\s\u00ad\u200b-\u200d\u2060\ufeff]/.test(char)) return "";
  if (/[\u2010-\u2015\u2212-]/.test(char)) return "-";
  if (/[\u2018\u2019\u201a\u2032]/.test(char)) return "'";
  if (/[\u201c-\u201e\u2033]/.test(char)) return '"';
  return char.normalize("NFKC").replace(/\s+/g, "");
}

/** `pieces`: text already cut into visible chars with their source ranges (LaTeX), else the text itself. */
export function compact(pieces: Iterable<{ char: string; start: number; end: number }> | string): Compact {
  const out: Compact = { chars: "", start: [], end: [] };
  const add = (char: string, start: number, end: number) => {
    const normal = normalizeChar(char);
    // "--" and "---" are LaTeX's dashes.
    if (normal === "-" && out.chars.endsWith("-") && out.end[out.end.length - 1] === start) {
      out.end[out.end.length - 1] = end;
      return;
    }
    for (let i = 0; i < normal.length; i++) {
      out.chars += normal[i];
      out.start.push(start);
      out.end.push(end);
    }
  };
  if (typeof pieces === "string") for (let i = 0; i < pieces.length; i++) add(pieces[i], i, i + 1);
  else for (const piece of pieces) add(piece.char, piece.start, piece.end);
  return out;
}

function commonSuffix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[a.length - 1 - n] === b[b.length - 1 - n]) n++;
  return n;
}

function commonPrefix(a: string, b: string): number {
  let n = 0;
  while (n < a.length && n < b.length && a[n] === b[n]) n++;
  return n;
}

const WORD = /[\p{L}\p{N}]/u;

/** Where `anchor` is in the text (original indices): the occurrence whose surroundings match best. */
export function locateInCompact(haystack: Compact, anchor: CvAnchor): { start: number; end: number } | null {
  const needle = compact(anchor.text).chars;
  if (!needle) return null;
  const before = compact(anchor.before).chars;
  const after = compact(anchor.after).chars;
  let best: { start: number; end: number; score: number } | null = null;
  for (let at = haystack.chars.indexOf(needle); at >= 0; at = haystack.chars.indexOf(needle, at + 1)) {
    const end = at + needle.length;
    // "Go" inside "Google": the neighbour touches it in the original and is a letter too.
    const joined = (left: number, right: number) =>
      left >= 0 && right < haystack.chars.length && haystack.end[left] === haystack.start[right] && WORD.test(haystack.chars[left]) && WORD.test(haystack.chars[right]);
    const inWord = joined(at - 1, at) || joined(end - 1, end);
    const score =
      commonSuffix(haystack.chars.slice(Math.max(0, at - CONTEXT), at), before) +
      commonPrefix(haystack.chars.slice(end, end + CONTEXT), after) -
      (inWord ? 0.5 : 0);
    if (!best || score > best.score) best = { start: haystack.start[at], end: haystack.end[end - 1], score };
  }
  return best && { start: best.start, end: best.end };
}

export function locateAnchor(text: string, anchor: CvAnchor): { start: number; end: number } | null {
  return locateInCompact(compact(text), anchor);
}

/**
 * The anchor for `quote` in the CV's text. `context`, a longer passage containing it, tells apart
 * several occurrences. Null when the CV doesn't contain the quote.
 */
export function createAnchor(content: string, quote: string, context = ""): CvAnchor | null {
  const text = quote.trim();
  const inContext = context ? locateAnchor(context, { text, before: "", after: "" }) : null;
  const hint: CvAnchor = inContext
    ? { text, before: context.slice(0, inContext.start), after: context.slice(inContext.end) }
    : { text, before: "", after: "" };
  const found = locateAnchor(content, hint);
  if (!found) return null;
  return {
    text: content.slice(found.start, found.end),
    before: content.slice(Math.max(0, found.start - CONTEXT), found.start),
    after: content.slice(found.end, found.end + CONTEXT),
  };
}

/** A variable's quoted places by key: its name, then `name#2`, `name#3`… for the further ones. */
export function placesOf(variable: Pick<CvVariable, "name" | "anchor" | "also">): [string, CvAnchor][] {
  return [
    ...(variable.anchor ? [[variable.name, variable.anchor] as [string, CvAnchor]] : []),
    ...(variable.also ?? []).map((anchor, i): [string, CvAnchor] => [`${variable.name}#${i + 2}`, anchor]),
  ];
}

/** The variable a place's key belongs to (names never contain "#"). */
export const placeName = (key: string): string => key.replace(/#\d+$/, "");

/** Every variable's places by key, without the switched-off ones. */
export function anchorsOf(variables: CvVariable[]): Record<string, CvAnchor> {
  return Object.fromEntries(
    variables.filter((v) => !v.off).flatMap((v) => placesOf(v).map(([key, anchor]) => [key, v.optional ? { ...anchor, blank: true } : anchor])),
  );
}

/** The places a value really changes: one without a value keeps the CV's text (unless it may be empty), and so does one whose value is that very text. */
export function changedPlaces(anchors: Record<string, CvAnchor>, values: Record<string, string>): Record<string, CvAnchor> {
  return Object.fromEntries(
    Object.entries(anchors).filter(([key, anchor]) => {
      const value = values[placeName(key)];
      if (!value?.trim()) return Boolean(anchor.blank) && value !== undefined;
      return value.includes("\n") || compact(value).chars !== compact(anchor.text).chars;
    }),
  );
}

/** Non-overlapping places of `anchors` in one text, in order; of two overlapping ones the first stays. */
export function locateAll(haystack: Compact, anchors: Record<string, CvAnchor>): { name: string; start: number; end: number }[] {
  const found = Object.entries(anchors)
    .flatMap(([name, anchor]) => {
      const at = locateInCompact(haystack, anchor);
      return at ? [{ name, ...at }] : [];
    })
    .sort((a, b) => a.start - b.start);
  return found.filter((m, i) => !found.slice(0, i).some((other) => other.end > m.start));
}

/**
 * The CV's text with the anchored places written as `{{name}}`, as if the user had typed them there
 * (`keys`: as `{{name#2}}`, to tell one variable's places apart).
 */
export function withAnchors(content: string, variables: CvVariable[], options: { keys?: boolean } = {}): string {
  let out = content;
  for (const { name, start, end } of locateAll(compact(content), anchorsOf(variables)).reverse()) {
    out = `${out.slice(0, start)}{{${options.keys ? name : placeName(name)}}}${out.slice(end)}`;
  }
  return out;
}

/** An anchored rule never leaves a hole: without a value the CV's own text stays, unless nothing is one of its values. */
export function valueOrOriginal(variable: Pick<CvVariable, "anchor" | "maxLength" | "optional">, value: string): string {
  if (variable.optional && !value.trim()) return "";
  const text = value.trim() ? value : (variable.anchor?.text ?? value);
  const max = variable.maxLength;
  if (!max || text.length <= max) return text;
  // A list loses its last items; anything else too long for its place stays as the CV has it.
  const items = text.split(/,\s*/);
  while (items.length > 1 && items.join(", ").length > max) items.pop();
  const shorter = items.join(", ");
  return shorter.length <= max ? shorter : (variable.anchor?.text ?? shorter);
}
