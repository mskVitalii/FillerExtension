/**
 * "What is this field asking?" — the single place that turns a fillable
 * element into a human-readable prompt string. Shared by the automatic
 * question scan (`custom-questions.ts`), the manual element picker
 * (`pick-questions.ts`) and the locator's text fallback
 * (`element-locator.ts`) so all three agree on what a field's question is.
 *
 * Order of preference mirrors how a sighted user reads a form: an
 * explicit `<label>`, then ARIA, then — ahead of a generic "type here"
 * placeholder — the nearest visible text sitting just before the field,
 * which is how many custom-styled forms (the ones the picker exists for)
 * label their inputs, with a plain `<p>`/`<div>` rather than a `<label>`.
 * A specific placeholder ("Why this company?") still wins over no
 * preceding text.
 */

/** Shared by `pick-questions.ts` and `custom-questions.ts` too — one whitespace-collapse helper, not three. */
export function collapse(text: string): string {
  return text.replace(/\s+/g, " ").trim();
}

/** Drops a leading list number ("1." / "2)") and a trailing required-marker "*". */
function tidy(text: string): string {
  return collapse(text)
    .replace(/^\d{1,2}[.)]?\s+/, "")
    .replace(/\s*[*✱]+\s*$/, "")
    .trim();
}

/** "Pflichtfeld" / "Required" as a placeholder says the field is mandatory, not what goes in it (HRworks). */
export const REQUIRED_ONLY_RE = /^\*?\s*(pflichtfeld|pflichtangabe|erforderlich|required( field)?|mandatory( field)?|optional|(champ )?obligatoire)\s*\*?$/i;

/**
 * Placeholders that carry no question — just an instruction to start
 * typing. Common on the custom-built forms the picker targets, where the
 * real question sits in a sibling `<p>` above the field.
 */
const GENERIC_PLACEHOLDER_RE = /^(type|enter|write|your answer|answer here|start typing|e\.?g\.?\b)/i;

/**
 * `label.textContent` minus whatever text lives inside `exclude` itself.
 * Needed for a wrapping `<label>Question <select>…options…</select></label>`
 * pattern: a `<select>`'s own `<option>` labels are part of its
 * `textContent`, so reading the wrapping label's `textContent` directly
 * picks up "Question Option1 Option2 …" instead of just "Question".
 */
function textExcluding(node: Node, exclude: HTMLElement): string {
  if (node === exclude) return "";
  if (node.nodeType === Node.TEXT_NODE) return node.textContent ?? "";
  // An icon's own fallback text (Workable: "SVGs not supported by this browser.") is nobody's label.
  if (node instanceof SVGElement) return "";
  // A label in a web component's shadow root holds only a <slot>; its text is the host's light DOM
  // slotted there (SmartRecruiters' screening questions: `<spl-input><span slot="label-content">Notice
  // Period</span></spl-input>`, the shadow's `<label for=…><slot name="label-content">`).
  const assigned = node instanceof HTMLSlotElement ? node.assignedNodes({ flatten: true }) : [];
  let text = "";
  (assigned.length ? assigned : Array.from(node.childNodes)).forEach((child) => {
    text += textExcluding(child, exclude);
  });
  return text;
}

/** An element's text without its icons' `<title>` / `<desc>`. */
export function readableText(el: Element): string {
  return Array.from(el.childNodes)
    .map((child) => (child instanceof SVGElement ? "" : child instanceof Element ? readableText(child) : child.nodeType === Node.TEXT_NODE ? (child.textContent ?? "") : ""))
    .join("");
}

/**
 * The field's own tree: its shadow root when it lives inside a web component (SmartRecruiters'
 * `spl-input` keeps `<label for="facebook-input">` next to the input in its shadow root), else the
 * document. `doc.querySelector`/`getElementById` never look inside a shadow root.
 */
function fieldRoot(el: HTMLElement): Document | ShadowRoot {
  const root = el.getRootNode();
  return root instanceof ShadowRoot ? root : el.ownerDocument;
}

/** A shadow host's own `label`/`aria-label` attribute (`<spl-input label="Facebook">`), for a field inside its shadow root. */
function fromShadowHost(el: HTMLElement): string {
  const root = el.getRootNode();
  if (!(root instanceof ShadowRoot)) return "";
  const host = root.host;
  return collapse(host.getAttribute("label") ?? host.getAttribute("aria-label") ?? "");
}

function fromLabelElement(el: HTMLElement): string {
  const doc = fieldRoot(el);
  const id = el.getAttribute("id");
  const ownLabels = (el as HTMLInputElement).labels;
  if (ownLabels && ownLabels.length) {
    const text = collapse(textExcluding(ownLabels[0], el));
    if (text) return text;
  }
  if (id) {
    const forLabel = doc.querySelector(`label[for="${CSS.escape(id)}"]`);
    if (forLabel) {
      const text = collapse(textExcluding(forLabel, el));
      if (text) return text;
    }
  }
  const wrapping = el.closest("label");
  if (wrapping) {
    const text = collapse(textExcluding(wrapping, el));
    if (text) return text;
  }

  const labelledBy = el.getAttribute("aria-labelledby");
  if (labelledBy) {
    const text = collapse(
      labelledBy
        .split(/\s+/)
        // Headless UI v1 labels its listbox button by the label *and* itself — its own text is the value.
        .filter((refId) => refId !== id)
        .map((refId) => {
          const named = doc.getElementById(refId) ?? el.ownerDocument.getElementById(refId);
          return named ? readableText(named) : "";
        })
        .join(" "),
    );
    if (text) return text;
  }
  return fromShadowHost(el);
}

/**
 * Walks up from the field and, at each ancestor up to and including
 * `container`, looks at the text of the immediately preceding sibling — the
 * visual "label above the input" pattern (spec: a numbered card with the
 * real question in a `<p>` above a plain `<textarea>`, no `<label>` at
 * all). Never climbs *past* `container`, so a pick of one question card
 * can't borrow the text of the card before it — but it must still check
 * `container`'s own level: the visual picker regularly lands the pick
 * exactly on the field itself, or on its immediate wrapper, when the user
 * clicks without widening the selection first (`↑`), and that field/wrapper
 * *is* `container` in that case.
 *
 * A `container` equal to `el` itself carries no real containment
 * information — the user picked exactly this field, narrower than any
 * actual visual "block" — so that case climbs the same fixed number of
 * levels as when no container is given at all (`element-locator.ts` already
 * relies on that unrestricted climb, calling this with no container). Only
 * a container that is a genuine wider ancestor acts as a hard stop.
 */
const HEADING_SELECTOR = "h1, h2, h3, h4, h5, h6, legend";
const FIELD_SELECTOR = 'input:not([type="hidden"]), textarea, select';

const INLINE_SELECTOR = "span, b, strong, em, i, small, sup, sub, font, abbr, br";

/**
 * The run of inline text right before `node` in its parent — "<span>* </span>Bitte teilen Sie uns Ihr
 * frühestmögliches Eintrittsdatum mit.<br><textarea>" (Texmo's career form: the question is a bare
 * text node, its <label> empty) — up to the first block or field.
 */
function inlineTextBefore(node: Node): string {
  const parts: string[] = [];
  for (let n = node.previousSibling; n; n = n.previousSibling) {
    if (n.nodeType === Node.TEXT_NODE) parts.unshift(n.textContent ?? "");
    else if (n instanceof HTMLElement && n.matches(INLINE_SELECTOR) && !n.querySelector(FIELD_SELECTOR)) parts.unshift(n.textContent ?? "");
    else break;
  }
  return tidy(parts.join(" ").replace(/^[\s*]+/, ""));
}

function fromPrecedingText(el: HTMLElement, container: HTMLElement | null): string {
  let node: HTMLElement | null = el;
  const boundary = container && container !== el ? container : el.ownerDocument.body;
  for (let depth = 0; node && depth < 5; depth++) {
    const inline = inlineTextBefore(node);
    if (inline.split(" ").length >= 2) return inline;
    let sibling = node.previousElementSibling;
    while (sibling) {
      if (sibling instanceof HTMLElement && !sibling.matches("input, textarea, select, script, style")) {
        const text = tidy(sibling.textContent ?? "");
        // A section heading names what follows even as one word ("Verfügbarkeit" above
        // concludis' start-date radios); any other block needs two words to read as a label.
        if (text && sibling.matches(HEADING_SELECTOR)) return text;
        // A one-word <label> tied to no field by `for` ("Vorname" beside its input group, HRworks) is this one's.
        if (text && sibling instanceof HTMLLabelElement && !sibling.htmlFor && !sibling.control) return text.replace(/\s*:$/, "");
        // So does a label-shaped "Datenfreigabe*:" (Umantis' left-column label, a plain <div>).
        if (text && /[:*]\s*$/.test(collapse(sibling.textContent ?? "")) && !sibling.querySelector(FIELD_SELECTOR)) {
          return text.replace(/\s*\*?\s*:?\s*\*?$/, "").trim();
        }
        // A block holding another field (its label, input and options) is that field's, not
        // this one's: reading past it is how a radio group picked up the salary row above it.
        if (sibling.querySelector(FIELD_SELECTOR)) return "";
        if (text.split(" ").length >= 2) return text;
      }
      sibling = sibling.previousElementSibling;
    }
    if (node === boundary) break;
    node = node.parentElement;
  }
  return "";
}

/**
 * The question a field is asking, or `""` if nothing readable is attached.
 * `container`, when given, bounds the "nearest preceding text" fallback so
 * it can't reach outside the block the user picked.
 */
export function fieldQuestionText(el: HTMLElement, container: HTMLElement | null = null): string {
  const label = fromLabelElement(el).trim();
  if (label) return tidy(label);

  const aria = el.getAttribute("aria-label")?.trim();
  if (aria) return aria;

  // Preceding text beats the placeholder when the placeholder is a generic
  // "type here" prompt or the preceding text already reads like a question.
  const preceding = fromPrecedingText(el, container);
  const shown = el.getAttribute("placeholder")?.trim() ?? "";
  const placeholder = REQUIRED_ONLY_RE.test(shown) ? "" : shown;
  if (preceding && (isQuestionShaped(preceding) || !placeholder || GENERIC_PLACEHOLDER_RE.test(placeholder))) {
    return preceding;
  }
  // Last resort: a tooltip. concludis labels some selects only by `title` ("Diese Stelle wurde mir
  // durch eine Mitarbeiterin oder einen Mitarbeiter empfohlen").
  return placeholder || preceding || el.getAttribute("title")?.trim() || "";
}

/**
 * Application questions that German and English ATS label in one or two words, with no "?":
 * Personio's "Verfügbar ab" / "Available from", "Eintrittstermin", "Kündigungsfrist",
 * "Notice period", "Start date". Too short for the word-count rule below, yet exactly what the
 * AI should answer from the applicant's notes.
 */
const SHORT_QUESTION_LABEL_RE =
  /^(verfügbar\s+ab|available\s+from|availability|verfügbarkeit|(frühest(?:er|möglicher)\s+)?eintritts(termin|datum)|starttermin|start\s*date|earliest\s+start(\s+date)?|kündigungsfrist|notice\s+period)\b/i;

/**
 * A prompt reads like a real question if it has a "?" or is more than a
 * two-word field name — but never when the text is nothing but a generic
 * "type here" instruction (spec: a field whose only findable signal is its
 * own placeholder like "Type your answer here…" has no real question
 * attached at all; asking the AI to answer *that* just produces a "please
 * provide the actual question" non-answer, which then gets filled in as if
 * it were a real one). Checked first, and unconditionally — a generic
 * placeholder passing the plain word-count/`?` heuristic is exactly the
 * false positive this exists to catch.
 */
export function isQuestionShaped(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return false;
  if (GENERIC_PLACEHOLDER_RE.test(trimmed)) return false;
  if (trimmed.includes("?")) return true;
  if (SHORT_QUESTION_LABEL_RE.test(trimmed)) return true;
  return trimmed.split(/\s+/).length >= 3;
}

/**
 * A field's deterministic, DOM-declared choice list (spec_5 section A): a
 * `<select>`'s option labels, or a text `<input list="...">`'s `<datalist>`
 * option values — minus a blank placeholder option. `undefined` for
 * anything else, including a field whose options only appear after
 * interaction (see `custom-questions.ts#revealComboboxOptions`, which
 * handles that case separately since it's async).
 *
 * Resolves the `list` attribute manually (`getElementById` + tag check)
 * rather than via the `HTMLInputElement.list` IDL property — jsdom's
 * support for that property is unreliable, and this only needs to work the
 * same way in both a real page and the test fixture.
 */
export function nativeFieldOptions(el: HTMLElement): string[] | undefined {
  if (el instanceof HTMLSelectElement) {
    const labels = Array.from(el.options)
      .map((opt) => collapse(opt.textContent ?? ""))
      .filter(Boolean);
    return labels.length > 0 ? labels : undefined;
  }
  if (el instanceof HTMLInputElement) {
    const listId = el.getAttribute("list");
    const datalist = listId ? el.ownerDocument.getElementById(listId) : null;
    if (datalist && datalist.tagName === "DATALIST") {
      const labels = Array.from(datalist.querySelectorAll("option"))
        .map((opt) => collapse(opt.getAttribute("value") || opt.textContent || ""))
        .filter(Boolean);
      return labels.length > 0 ? labels : undefined;
    }
  }
  return undefined;
}
