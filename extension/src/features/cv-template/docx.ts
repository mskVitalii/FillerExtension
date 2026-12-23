import type { CvAnchor } from "@/types/cv-template";
import { changedPlaces, compact, locateAll, placeName } from "./anchor";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";

/**
 * Word (.docx) CV templates: the user types `{{placeholders}}` into their own
 * CV in Word, and only the text of those placeholders is ever rewritten —
 * layout, fonts, photo, tables, numbering and every other part of the
 * package pass through byte-for-byte. No in-browser renderer reproduces a
 * real Word layout (docx-preview, tried against a real CV, lost the fonts, the
 * Symbol-font bullets and the photo placement).
 */

export const DOCX_MIME = "application/vnd.openxmlformats-officedocument.wordprocessingml.document";

const W_NS = "http://schemas.openxmlformats.org/wordprocessingml/2006/main";
const XML_NS = "http://www.w3.org/XML/1998/namespace";
const PLACEHOLDER_RE = /\{\{\s*([A-Za-z_][\w-]*)\s*\}\}/g;

/** Main body plus headers/footers — anywhere a user might reasonably type a placeholder. */
export function isTextPart(path: string): boolean {
  return /^word\/(document|header\d*|footer\d*)\.xml$/.test(path);
}

function partOrder(path: string): number {
  return path === "word/document.xml" ? 1 : path.startsWith("word/header") ? 0 : 2;
}

export function parseXml(xml: string): Document {
  const doc = new DOMParser().parseFromString(xml, "application/xml");
  if (doc.getElementsByTagName("parsererror").length > 0) throw new Error("The Word file's XML couldn't be parsed.");
  return doc;
}

/** `XMLSerializer` drops the `<?xml … standalone="yes"?>` declaration Word writes; put the original back. */
export function serializeXml(doc: Document, original: string): string {
  const body = new XMLSerializer().serializeToString(doc);
  const declaration = /^<\?xml[^>]*\?>/.exec(original)?.[0];
  return declaration && !body.startsWith("<?xml") ? `${declaration}\r\n${body}` : body;
}

function owningParagraph(node: Node): Element | null {
  let current = node.parentNode;
  while (current) {
    if (current.nodeType === 1 && (current as Element).localName === "p" && (current as Element).namespaceURI === W_NS) {
      return current as Element;
    }
    current = current.parentNode;
  }
  return null;
}

/**
 * The `<w:t>` text nodes that belong to `paragraph` itself, in document
 * order — excluding ones inside a nested paragraph (text boxes), which get
 * their own pass. Word splits typed text into many runs (spell-check marks,
 * revision ids, a formatting change mid-word), so `{{city}}` can easily be
 * `{{` + `city` + `}}` across three of these.
 */
function paragraphTextNodes(paragraph: Element): Element[] {
  return Array.from(paragraph.getElementsByTagNameNS(W_NS, "t")).filter((t) => owningParagraph(t) === paragraph);
}

/** Visible text of a paragraph for reading: `<w:t>` text, `<w:tab/>` as a tab, `<w:br/>`/`<w:cr/>` as a line break. */
function paragraphReadText(paragraph: Element): string {
  let text = "";
  const walk = (node: Element) => {
    for (const child of Array.from(node.children)) {
      if (child.namespaceURI === W_NS && child.localName === "p") continue; // nested (text box) paragraph
      if (child.namespaceURI === W_NS && child.localName === "t") text += child.textContent ?? "";
      else if (child.namespaceURI === W_NS && child.localName === "tab") text += "\t";
      else if (child.namespaceURI === W_NS && (child.localName === "br" || child.localName === "cr")) text += "\n";
      else walk(child);
    }
  };
  walk(paragraph);
  return text;
}

function paragraphs(doc: Document): Element[] {
  return Array.from(doc.getElementsByTagNameNS(W_NS, "p"));
}

function setText(t: Element, text: string): void {
  t.textContent = text;
  t.setAttributeNS(XML_NS, "xml:space", "preserve");
}

/** A value with line breaks becomes `text <w:br/> text` inside the same run, keeping that run's formatting. */
function expandLineBreaks(t: Element): void {
  const lines = (t.textContent ?? "").split("\n");
  if (lines.length < 2) return;
  const doc = t.ownerDocument;
  setText(t, lines[0]);
  let anchor: Element = t;
  for (const line of lines.slice(1)) {
    const br = doc.createElementNS(W_NS, "w:br");
    const next = doc.createElementNS(W_NS, "w:t");
    setText(next, line);
    anchor.after(br, next);
    anchor = next;
  }
}

function paragraphText(paragraph: Element): string {
  return paragraphTextNodes(paragraph)
    .map((t) => t.textContent ?? "")
    .join("");
}

interface Place {
  start: number;
  end: number;
  name: string;
}

function fillParagraph(paragraph: Element, values: Record<string, string>, anchored: Place[] = []): void {
  const nodes = paragraphTextNodes(paragraph);
  const full = nodes.map((t) => t.textContent ?? "").join("");
  const matches = [
    ...[...full.matchAll(PLACEHOLDER_RE)].map((m) => ({ start: m.index, end: m.index + m[0].length, name: m[1] })),
    ...anchored,
  ].sort((a, b) => a.start - b.start);
  if (matches.length === 0) return;

  const touched = new Set<Element>();
  // Right to left: replacing a later match never shifts an earlier match's offsets.
  for (const { start, end, name } of matches.reverse()) {
    const value = values[placeName(name)] ?? "";
    let offset = 0;
    let first = true;
    for (const t of nodes) {
      const text = t.textContent ?? "";
      const nodeStart = offset;
      const nodeEnd = offset + text.length;
      offset = nodeEnd;
      if (nodeEnd <= start || nodeStart >= end) continue;
      const cutFrom = Math.max(start, nodeStart) - nodeStart;
      const cutTo = Math.min(end, nodeEnd) - nodeStart;
      // The value lands in the run where `{{` starts, so it takes that run's formatting.
      setText(t, text.slice(0, cutFrom) + (first ? value : "") + text.slice(cutTo));
      touched.add(t);
      first = false;
    }
  }
  for (const t of touched) expandLineBreaks(t);
  if (anchored.length > 0) dropEmptied(paragraph, full);
}

/** Nothing left of a line that had text: the line goes too, unless it holds a picture or is its cell's only one. */
function dropEmptied(paragraph: Element, before: string): void {
  if (!before.trim() || paragraphText(paragraph).trim()) return;
  const holds = ["drawing", "pict", "object", "sectPr"].some((name) => paragraph.getElementsByTagNameNS(W_NS, name).length > 0);
  const siblings = Array.from(paragraph.parentElement?.children ?? []).filter((c) => c.localName === "p");
  if (!holds && siblings.length > 1) paragraph.remove();
}

export function readParts(bytes: Uint8Array): Record<string, Uint8Array> {
  try {
    return unzipSync(bytes);
  } catch {
    throw new Error("This doesn't look like a .docx file.");
  }
}

/**
 * Plain text of the document, one line per paragraph (headers first, then
 * the body, then footers) — what placeholder detection, the AI and the Side
 * Panel preview work from. Table cells come out as their own lines.
 */
export function readDocxText(bytes: Uint8Array): string {
  const parts = readParts(bytes);
  if (!parts["word/document.xml"]) throw new Error("This .docx has no word/document.xml.");
  return Object.keys(parts)
    .filter(isTextPart)
    .sort((a, b) => partOrder(a) - partOrder(b))
    .flatMap((path) =>
      paragraphs(parseXml(strFromU8(parts[path]))).map(paragraphReadText),
    )
    .join("\n")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

/** Where each anchor is: part → paragraph index → places in that paragraph's text. */
function placeAnchors(parts: Record<string, Uint8Array>, anchors: Record<string, CvAnchor>): Map<string, Map<number, Place[]>> {
  const places = new Map<string, Map<number, Place[]>>();
  if (Object.keys(anchors).length === 0) return places;
  const lines: { path: string; index: number; text: string; offset: number }[] = [];
  let all = "";
  for (const path of Object.keys(parts).filter(isTextPart).sort((a, b) => partOrder(a) - partOrder(b))) {
    paragraphs(parseXml(strFromU8(parts[path]))).forEach((paragraph, index) => {
      const text = paragraphText(paragraph);
      lines.push({ path, index, text, offset: all.length });
      all += `${text}\n`;
    });
  }
  for (const { name, start, end } of locateAll(compact(all), anchors)) {
    const line = lines.find((l) => start >= l.offset && end <= l.offset + l.text.length);
    if (!line) continue; // spans paragraphs — left as it is
    // Word keeps a text box twice (drawing + fallback) and repeats headers: the same paragraph gets the same value.
    for (const same of lines.filter((l) => l.text === line.text && (l === line || line.text.length > end - start || l.path !== line.path))) {
      const inPart = places.get(same.path) ?? new Map<number, Place[]>();
      places.set(same.path, inPart);
      inPart.set(same.index, [...(inPart.get(same.index) ?? []), { name, start: start - line.offset, end: end - line.offset }]);
    }
  }
  return places;
}

/** The anchors `fillDocx` can fill: found, and inside one paragraph. */
export function docxAnchorNames(bytes: Uint8Array, anchors: Record<string, CvAnchor>): string[] {
  const names = [...placeAnchors(readParts(bytes), anchors).values()].flatMap((m) => [...m.values()].flat().map((p) => p.name));
  return [...new Set(names)];
}

/**
 * Returns a new .docx with every `{{placeholder}}` replaced by `values[name]` (empty when missing),
 * and every anchored quote that has a value by it.
 */
export function fillDocx(bytes: Uint8Array, values: Record<string, string>, anchors: Record<string, CvAnchor> = {}): Uint8Array {
  const parts = readParts(bytes);
  const places = placeAnchors(parts, changedPlaces(anchors, values));
  const out: Record<string, Uint8Array> = {};
  for (const [path, data] of Object.entries(parts)) {
    if (!isTextPart(path)) {
      out[path] = data;
      continue;
    }
    const xml = strFromU8(data);
    // Tags stripped, so a `{` + `{` split across two runs still counts; untouched parts stay byte-identical.
    const anchored = places.get(path);
    if (!anchored && !xml.replace(/<[^>]+>/g, "").includes("{{")) {
      out[path] = data;
      continue;
    }
    const doc = parseXml(xml);
    paragraphs(doc).forEach((paragraph, index) => fillParagraph(paragraph, values, anchored?.get(index)));
    out[path] = strToU8(serializeXml(doc, xml));
  }
  // Entry order is preserved from the source (`[Content_Types].xml` first, as Word writes it).
  return zipSync(out, { level: 6 });
}

/** A lasting change of the CV's own text (FillerAgent's CV editor): the quote and what it becomes, "" to remove it. */
export interface TextEdit {
  anchor: CvAnchor;
  text: string;
}

/** Offsets in `paragraphText` where a tab stands. */
function tabOffsets(paragraph: Element): number[] {
  const offsets: number[] = [];
  let at = 0;
  for (const el of Array.from(paragraph.getElementsByTagNameNS(W_NS, "*"))) {
    if (owningParagraph(el) !== paragraph) continue;
    if (el.localName === "t") at += (el.textContent ?? "").length;
    else if (el.localName === "tab" && (el.parentNode as Element | null)?.localName === "r") offsets.push(at);
  }
  return offsets;
}

/** Puts `value` in place of `start…end` of the paragraph's text; what both share at the edges keeps its formatting. */
function replaceRange(paragraph: Element, start: number, end: number, value: string): void {
  const nodes = paragraphTextNodes(paragraph);
  const old = nodes.map((t) => t.textContent ?? "").join("").slice(start, end);
  let head = 0;
  while (head < old.length && head < value.length && old[head] === value[head]) head++;
  let tail = 0;
  while (tail < old.length - head && tail < value.length - head && old[old.length - 1 - tail] === value[value.length - 1 - tail]) tail++;
  const from = start + head;
  const to = end - tail;
  const insert = value.slice(head, value.length - tail);
  let offset = 0;
  let placed = !insert;
  for (const t of nodes) {
    const text = t.textContent ?? "";
    const nodeStart = offset;
    offset += text.length;
    const cutFrom = Math.max(from, nodeStart) - nodeStart;
    const cutTo = Math.min(to, offset) - nodeStart;
    // A pure insertion goes to the end of the run it follows.
    const here = !placed && (to > from ? cutTo > cutFrom : from >= nodeStart && from <= offset && text.length > 0);
    if (cutTo <= cutFrom && !here) continue;
    const at = Math.min(cutFrom, text.length);
    setText(t, text.slice(0, at) + (here ? insert : "") + text.slice(Math.max(at, cutTo)));
    if (here) placed = true;
  }
}

function editParagraph(paragraph: Element, start: number, end: number, value: string): void {
  const full = paragraphText(paragraph);
  const [firstLine, ...moreLines] = value.split("\n");
  const atEnd = !full.slice(end).trim();
  // Further lines of a whole ending become paragraphs of their own (a new bullet); inside a line there's no room for them.
  const line = atEnd ? firstLine : value.replace(/\s*\n\s*/g, " ");
  const tabs = tabOffsets(paragraph).filter((t) => t > start && t < end);
  const segments = line.split("\t");
  if (tabs.length > 0 && segments.length === tabs.length + 1) {
    const bounds = [start, ...tabs, end];
    for (let i = segments.length - 1; i >= 0; i--) replaceRange(paragraph, bounds[i], bounds[i + 1], segments[i]);
  } else replaceRange(paragraph, start, end, segments.filter((s) => s.trim() || segments.length === 1).join(" "));

  if (atEnd && moreLines.some((l) => l.trim())) {
    const model = [...paragraphTextNodes(paragraph)].reverse().find((t) => (t.textContent ?? "").trim()) ?? paragraphTextNodes(paragraph)[0];
    let run: Element | null = model;
    while (run && run.localName !== "r") run = run.parentElement;
    const pPr = Array.from(paragraph.children).find((c) => c.localName === "pPr");
    let last = paragraph;
    for (const text of moreLines.filter((l) => l.trim())) {
      const doc = paragraph.ownerDocument;
      const next = doc.createElementNS(W_NS, "w:p");
      if (pPr) next.append(pPr.cloneNode(true));
      const newRun = doc.createElementNS(W_NS, "w:r");
      const rPr = run && Array.from(run.children).find((c) => c.localName === "rPr");
      if (rPr) newRun.append(rPr.cloneNode(true));
      const t = doc.createElementNS(W_NS, "w:t");
      setText(t, text.replace(/\t/g, " "));
      newRun.append(t);
      next.append(newRun);
      last.after(next);
      last = next;
    }
  }

  dropEmptied(paragraph, full);
}

/** The document with its own text changed; `missing`: the edits (by index) with no place inside one paragraph. */
export function editDocxText(bytes: Uint8Array, edits: TextEdit[]): { bytes: Uint8Array; missing: number[] } {
  const parts = readParts(bytes);
  const places = placeAnchors(parts, Object.fromEntries(edits.map((e, i) => [String(i), e.anchor])));
  const found = new Set<number>();
  const out: Record<string, Uint8Array> = { ...parts };
  for (const [path, inPart] of places) {
    const xml = strFromU8(parts[path]);
    const doc = parseXml(xml);
    const all = paragraphs(doc);
    for (const [index, list] of inPart) {
      for (const place of [...list].sort((a, b) => b.start - a.start)) {
        found.add(Number(place.name));
        editParagraph(all[index], place.start, place.end, edits[Number(place.name)].text);
      }
    }
    out[path] = strToU8(serializeXml(doc, xml));
  }
  return { bytes: zipSync(out, { level: 6 }), missing: edits.map((_, i) => i).filter((i) => !found.has(i)) };
}

/**
 * A paragraph's `<w:t>` nodes grouped into stretches of one formatting: a run with other properties,
 * a tab, a break or a picture starts a new one.
 */
function formattingGroups(paragraph: Element): Element[][] {
  const groups: Element[][] = [];
  let last: { format: string } | null = null;
  const walk = (node: Element, format: string) => {
    for (const child of Array.from(node.children)) {
      const w = child.namespaceURI === W_NS;
      if (w && (child.localName === "p" || child.localName === "pPr" || child.localName === "rPr")) continue;
      if (w && child.localName === "t") {
        if (last?.format === format) groups[groups.length - 1].push(child);
        else groups.push([child]);
        last = { format };
      } else if (w && child.localName === "r") {
        const rPr = Array.from(child.children).find((c) => c.localName === "rPr");
        walk(child, rPr ? new XMLSerializer().serializeToString(rPr) : "");
      } else if (child.children.length > 0) {
        // A hyperlink or a content control: its text is its own stretch.
        last = null;
        walk(child, format);
        last = null;
      } else if (w && ["tab", "br", "cr", "drawing", "pict", "sym"].includes(child.localName)) last = null;
    }
  };
  walk(paragraph, "");
  return groups;
}

const groupText = (group: Element[]) => group.map((t) => t.textContent ?? "").join("");
const hasWords = (text: string) => /\p{L}{2}/u.test(text);

/** `<1>Backend</1><2> in Go</2>`; a paragraph of one formatting is just its text. */
function taggedText(groups: Element[][]): string {
  return groups.length === 1 ? groupText(groups[0]) : groups.map((g, i) => `<${i + 1}>${groupText(g)}</${i + 1}>`).join("");
}

function parseTagged(text: string, count: number): string[] | null {
  if (count === 1) return [text];
  const found = [...text.matchAll(/<(\d+)>([\s\S]*?)<\/\1>/g)];
  if (found.length !== count || found.some((m, i) => Number(m[1]) !== i + 1)) return null;
  return found.map((m) => m[2]);
}

function eachTextParagraph(bytes: Uint8Array, visit: (groups: Element[][]) => void): Record<string, Uint8Array> {
  const parts = readParts(bytes);
  const out: Record<string, Uint8Array> = {};
  for (const [path, data] of Object.entries(parts)) {
    if (!isTextPart(path)) {
      out[path] = data;
      continue;
    }
    const xml = strFromU8(data);
    const doc = parseXml(xml);
    for (const paragraph of paragraphs(doc)) {
      const groups = formattingGroups(paragraph);
      if (hasWords(groups.map(groupText).join(" "))) visit(groups);
    }
    out[path] = strToU8(serializeXml(doc, xml));
  }
  return out;
}

/** Every distinct paragraph with words in it, formatting changes marked `<1>…</1><2>…</2>` — what a translation works on. */
export function docxPassages(bytes: Uint8Array): string[] {
  const texts = new Set<string>();
  eachTextParagraph(bytes, (groups) => texts.add(taggedText(groups)));
  return [...texts];
}

/** The document with passages replaced (same keys as `docxPassages`); one whose tags don't match is left and reported. */
export function replaceDocxPassages(bytes: Uint8Array, replacements: Map<string, string>): { bytes: Uint8Array; kept: string[] } {
  const kept = new Set<string>();
  const parts = eachTextParagraph(bytes, (groups) => {
    const source = taggedText(groups);
    const replacement = replacements.get(source);
    const texts = replacement === undefined ? null : parseTagged(replacement, groups.length);
    if (!texts) {
      kept.add(source);
      return;
    }
    groups.forEach((group, i) => group.forEach((t, k) => setText(t, k === 0 ? texts[i] : "")));
  });
  return { bytes: zipSync(parts, { level: 6 }), kept: [...kept] };
}
