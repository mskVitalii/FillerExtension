import { queryFillableDeep, isGhostField } from "./dom-query";
import { detectSemanticField } from "./field-detector";
import { collapse, fieldQuestionText } from "./field-signal";
import { readValue } from "./refill-guard";
import { isComboboxLike, probeComboboxList } from "./combobox";
import { backingSelect } from "./select-facade";
import { radioOptionLabel } from "./pick-questions";
import { fieldKind } from "@/features/fill-stats/dom";
import type { FieldTrace } from "./dev-trace";
import type { FormSnapshot, SnapshotField, SnapshotOption } from "./dev-snapshot-types";

export type { FormSnapshot, SnapshotField, SnapshotOption };

/**
 * Developer mode (Settings → Developer mode): a snapshot of every form field on the page — what it
 * is (tag, type, role, ARIA, name/id/autocomplete), what Filler read as its label and profile
 * field, its value, its options (native ones, the ones the filler saw while picking, and — when
 * probed — the ones a scrolled-to-the-end list reveals), what the last Autofill did with it, and
 * a static, styled HTML copy of the field and its label to look at. Read-only, except that a
 * probe opens each dropdown and closes it again.
 */

const FIELD_SELECTOR = 'input, textarea, select, [contenteditable="true"], [role="combobox"], [aria-haspopup="listbox"]';

/** Styles that make the copy look like the page: box, type, colour — never position. */
const STYLE_PROPS = [
  "display",
  "box-sizing",
  "width",
  "min-width",
  "max-width",
  "height",
  "min-height",
  "padding",
  "margin",
  "border",
  "border-radius",
  "background-color",
  "background-image",
  "color",
  "font-family",
  "font-size",
  "font-weight",
  "font-style",
  "line-height",
  "letter-spacing",
  "text-align",
  "text-transform",
  "white-space",
  "flex-direction",
  "flex-wrap",
  "align-items",
  "justify-content",
  "gap",
  "grid-template-columns",
  "opacity",
  "visibility",
  "overflow",
  "box-shadow",
  "outline",
  "appearance",
  "list-style",
  "vertical-align",
] as const;

const DROP_TAGS = new Set(["SCRIPT", "NOSCRIPT", "IFRAME", "OBJECT", "EMBED", "LINK", "META", "STYLE", "TEMPLATE", "VIDEO", "AUDIO"]);
const MAX_NODES = 250;
const MAX_FIELD_HTML = 24_000;
const MAX_TOTAL_HTML = 450_000;
const MAX_OPTIONS = 300;

function isVisible(el: HTMLElement): boolean {
  if (el.offsetParent !== null) return true;
  return getComputedStyle(el).position === "fixed";
}

function attrsOf(el: HTMLElement): Record<string, string> {
  const out: Record<string, string> = {};
  for (const attr of Array.from(el.attributes)) {
    if (attr.name.startsWith("aria-") || attr.name.startsWith("data-") || attr.name === "class" || attr.name === "pattern" || attr.name === "inputmode" || attr.name === "maxlength" || attr.name === "list") {
      out[attr.name] = attr.value.slice(0, 300);
    }
  }
  return out;
}

/** The field plus its label: climbs while the ancestor still holds only this one field and stays small. */
function wrapperOf(el: HTMLElement): HTMLElement {
  let node: HTMLElement = el;
  for (let depth = 0; depth < 4; depth++) {
    const parent = node.parentElement;
    if (!parent || parent === el.ownerDocument.body) break;
    const fields = parent.querySelectorAll(FIELD_SELECTOR).length;
    if (fields > (el.matches("input[type=radio], input[type=checkbox]") ? 12 : 2)) break;
    if (collapse(parent.textContent ?? "").length > 800) break;
    node = parent;
  }
  return node;
}

/** A static copy of `root` with each node's computed styles inlined and every live part removed. */
function styledHtml(root: HTMLElement): string {
  const clone = root.cloneNode(true) as HTMLElement;
  const source: Element[] = [root, ...Array.from(root.querySelectorAll("*"))];
  const copies: Element[] = [clone, ...Array.from(clone.querySelectorAll("*"))];
  if (source.length > MAX_NODES) {
    const lone = root.cloneNode(false) as HTMLElement;
    inline(root, lone);
    return lone.outerHTML.slice(0, MAX_FIELD_HTML);
  }
  for (let i = 0; i < source.length; i++) inline(source[i], copies[i]);
  for (const node of Array.from(clone.querySelectorAll("*"))) {
    if (DROP_TAGS.has(node.tagName)) node.remove();
  }
  return clone.outerHTML.slice(0, MAX_FIELD_HTML);
}

function inline(source: Element, copy: Element): void {
  for (const attr of Array.from(copy.attributes)) {
    if (/^on/i.test(attr.name) || attr.name === "srcset") copy.removeAttribute(attr.name);
    if ((attr.name === "href" || attr.name === "src" || attr.name === "action") && !attr.value.startsWith("data:")) copy.removeAttribute(attr.name);
  }
  const style = getComputedStyle(source);
  const decl = STYLE_PROPS.map((p) => {
    const v = style.getPropertyValue(p);
    return v ? `${p}:${p === "background-image" && v.includes("url(") ? "none" : v}` : "";
  })
    .filter(Boolean)
    .join(";");
  if (decl) copy.setAttribute("style", decl);
  // Live state the clone doesn't carry over: typed values, checked boxes, chosen options.
  if (source instanceof HTMLInputElement && copy instanceof HTMLInputElement) {
    if (source.type === "checkbox" || source.type === "radio") {
      if (source.checked) copy.setAttribute("checked", "");
      else copy.removeAttribute("checked");
    } else if (source.type !== "password" && source.type !== "file") {
      copy.setAttribute("value", source.value);
    } else {
      copy.removeAttribute("value");
    }
  } else if (source instanceof HTMLTextAreaElement && copy instanceof HTMLTextAreaElement) {
    copy.textContent = source.value;
  } else if (source instanceof HTMLOptionElement && copy instanceof HTMLOptionElement) {
    if (source.selected) copy.setAttribute("selected", "");
    else copy.removeAttribute("selected");
  }
}

function nativeOptions(el: HTMLElement): SnapshotOption[] | undefined {
  if (el instanceof HTMLSelectElement) {
    return Array.from(el.options)
      .slice(0, MAX_OPTIONS)
      .map((o) => ({ text: collapse(o.textContent ?? ""), value: o.value, selected: o.selected || undefined, disabled: o.disabled || undefined }));
  }
  if (el instanceof HTMLInputElement && el.list) {
    return Array.from(el.list.querySelectorAll("option"))
      .slice(0, MAX_OPTIONS)
      .map((o) => ({ text: collapse(o.textContent || o.value), value: o.value }));
  }
  return undefined;
}

function str(v: string | null | undefined): string | undefined {
  return v ? v.slice(0, 300) : undefined;
}

function describe(el: HTMLElement, index: number, trace: FieldTrace | undefined): SnapshotField {
  const rect = el.getBoundingClientRect();
  let detected: string | null = null;
  try {
    detected = detectSemanticField(el);
  } catch {
    detected = null;
  }
  const facade = backingSelect(el);
  return {
    index,
    frameUrl: location.href,
    kind: fieldKind(el),
    tag: el.tagName.toLowerCase(),
    type: el instanceof HTMLInputElement ? el.type : undefined,
    role: str(el.getAttribute("role")),
    name: str(el.getAttribute("name")),
    id: str(el.id),
    autocomplete: str(el.getAttribute("autocomplete")),
    placeholder: str(el.getAttribute("placeholder")),
    label: fieldQuestionText(el).slice(0, 300),
    required: el.hasAttribute("required") || el.getAttribute("aria-required") === "true",
    disabled: (el as HTMLInputElement).disabled === true || el.getAttribute("aria-disabled") === "true",
    visible: isVisible(el),
    attrs: attrsOf(el),
    detected,
    value: el instanceof HTMLInputElement && el.type === "password" ? (el.value ? "••••" : "") : readValue(el).slice(0, 1000),
    options: nativeOptions(el),
    trace,
    facadeOf: facade ? `select${facade.name ? `[name=${facade.name}]` : facade.id ? `#${facade.id}` : ""}` : undefined,
    html: "",
    box: { width: Math.round(rect.width), height: Math.round(rect.height) },
  };
}

/** Radio buttons as one field per group: its options are the radios' labels. */
function radioGroups(radios: HTMLInputElement[]): HTMLInputElement[][] {
  const groups = new Map<string, HTMLInputElement[]>();
  for (const radio of radios) {
    const key = radio.name || `#${radio.id || Math.random()}`;
    groups.set(key, [...(groups.get(key) ?? []), radio]);
  }
  return [...groups.values()];
}

/** The fields worth showing: every input-like control, hidden selects behind a facade included. */
function snapshotTargets(): HTMLElement[] {
  const all = queryFillableDeep(FIELD_SELECTOR);
  const seen = new Set<HTMLElement>();
  const out: HTMLElement[] = [];
  for (const el of all) {
    if (seen.has(el)) continue;
    seen.add(el);
    if (el instanceof HTMLInputElement && ["hidden", "submit", "button", "reset", "image"].includes(el.type)) continue;
    // An input inside a `<div role="combobox">` is that same field.
    if (el instanceof HTMLInputElement && el.parentElement?.closest('[role="combobox"]') && !el.matches('[role="combobox"]')) continue;
    if (el.closest("filler-overlay")) continue;
    if (isGhostField(el) && !(el instanceof HTMLSelectElement)) continue;
    if (!isVisible(el) && !(el instanceof HTMLSelectElement) && !(el instanceof HTMLInputElement && (el.type === "file" || el.type === "radio" || el.type === "checkbox"))) continue;
    out.push(el);
  }
  return out;
}

export async function buildFormSnapshot(options: {
  trigger: FormSnapshot["trigger"];
  probe: boolean;
  traces?: Map<HTMLElement, FieldTrace>;
}): Promise<FormSnapshot> {
  const targets = snapshotTargets();
  const fields: SnapshotField[] = [];
  const radios = targets.filter((el): el is HTMLInputElement => el instanceof HTMLInputElement && el.type === "radio");
  const others = targets.filter((el) => !(el instanceof HTMLInputElement && el.type === "radio"));
  const wrappers = new Map<SnapshotField, HTMLElement>();

  for (const el of others) {
    const field = describe(el, fields.length, options.traces?.get(el));
    if (options.probe && isComboboxLike(el) && field.visible && !field.disabled) {
      field.probe = await probeComboboxList(el);
    }
    fields.push(field);
    wrappers.set(field, el);
  }
  for (const group of radioGroups(radios)) {
    const first = group[0];
    const field = describe(first, fields.length, options.traces?.get(first));
    field.kind = "radio";
    const container = group.length > 1 ? commonAncestor(group) : first;
    field.label = collapse(container.closest("fieldset")?.querySelector("legend")?.textContent ?? "") || field.label;
    field.options = group.map((r) => ({ text: radioOptionLabel(r), value: r.value, selected: r.checked || undefined, disabled: r.disabled || undefined }));
    field.value = group.filter((r) => r.checked).map(radioOptionLabel).join(", ");
    fields.push(field);
    wrappers.set(field, container);
  }

  // Page order, then the styled copies until the size budget runs out.
  const ordered = [...wrappers.entries()].sort(([, a], [, b]) => (a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING ? -1 : 1));
  let budget = MAX_TOTAL_HTML;
  let truncatedHtml = 0;
  ordered.forEach(([field, el], i) => {
    field.index = i;
    if (budget <= 0) {
      truncatedHtml++;
      return;
    }
    try {
      field.html = styledHtml(field.kind === "radio" ? el : wrapperOf(el));
    } catch {
      field.html = "";
    }
    budget -= field.html.length;
  });

  return {
    // `crypto.randomUUID` exists only in a secure context: an http:// form has none.
    id: globalThis.crypto?.randomUUID?.() ?? `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`,
    at: new Date().toISOString(),
    url: location.href,
    title: document.title,
    trigger: options.trigger,
    probed: options.probe,
    frames: [location.href],
    fields: ordered.map(([field]) => field),
    truncatedHtml,
  };
}

function commonAncestor(els: HTMLElement[]): HTMLElement {
  let node: HTMLElement | null = els[0].parentElement;
  while (node && !els.every((el) => node!.contains(el))) node = node.parentElement;
  return node ?? els[0];
}
