import { resolvePhone, type ResolvedPhone } from "@/lib/phone";
import { salaryNumericValue, matchSalaryBracket } from "@/lib/salary";
import { dateInputKindForType, type DateInputKind } from "@/lib/date-format";
import { fillElement } from "./native-setter";
import { collapse, fieldQuestionText } from "./field-signal";
import { isComboboxLike, fillComboboxByPicking } from "./combobox";

/**
 * Renders a profile value into the exact shape the *target field* wants,
 * rather than typing the stored string verbatim. Two cases matter in
 * practice (spec: the salary example field runs `validateNumeric`, phone
 * fields disagree on `+49` vs `0` vs a separate dial-code box):
 *
 *  - salary → a bare rounded integer when the field only accepts a number
 *  - phone  → `+49…` / `0170…` / bare national, matched to the field's
 *             format hints and any sibling country-code field
 */

const INLINE_HANDLER_ATTRS = ["onblur", "oninput", "onchange", "onkeyup", "onkeydown", "onkeypress"];
const NUMERIC_HANDLER_RE = /validate\s*numeric|isnan|parse(?:int|float)|numberformat|[^a-z](?:numeric|digits?|ziffer|zahl)[^a-z]/i;
const NUMERIC_DATA_VALUES = new Set([
  "number",
  "numeric",
  "integer",
  "int",
  "digits",
  "decimal",
  "currency",
  "money",
  "float",
]);

/** True when `el` will only accept a plain number (so `+49…` / `€65k` would fail its validation). */
export function wantsNumericValue(el: HTMLElement): boolean {
  if (el instanceof HTMLInputElement) {
    if (el.type === "number") return true;
    if (el.type === "tel") return false;
  }

  const inputMode = el.getAttribute("inputmode")?.toLowerCase();
  if (inputMode === "numeric" || inputMode === "decimal") return true;

  const pattern = el.getAttribute("pattern");
  if (pattern && /^[\^$\\d0-9()[\]{}.,*+?|\s-]+$/.test(pattern) && /\d|\\d|0-9/.test(pattern)) {
    return true;
  }

  for (const attr of ["data-type", "data-format", "data-validate", "data-validation", "data-rule"]) {
    const value = el.getAttribute(attr)?.toLowerCase().trim();
    if (value && NUMERIC_DATA_VALUES.has(value)) return true;
  }

  for (const attr of INLINE_HANDLER_ATTRS) {
    const handler = el.getAttribute(attr);
    if (handler && NUMERIC_HANDLER_RE.test(handler)) return true;
  }

  if ((el.getAttribute("class") ?? "").split(/\s+/).some((c) => /^(numeric|number|digits|currency)$/i.test(c))) {
    return true;
  }

  return false;
}

/** The date/time shape `el` hard-requires (`date`/`month`/`week`/`time`/`datetime-local`), or null. */
export function dateInputKind(el: HTMLElement): DateInputKind | null {
  return el instanceof HTMLInputElement ? dateInputKindForType(el.type) : null;
}

/** Salary string to type into `el` — a rounded integer for number-only fields, else the raw input. */
export function formatSalaryForField(el: HTMLElement, raw: string): string {
  const numeric = salaryNumericValue(raw);
  if (numeric === null) return raw;
  if (wantsNumericValue(el)) return numeric;
  // Free-text field: the parsed-and-rounded figure is still the cleanest
  // thing to type (the user asked to enter it once and have the format
  // sorted out), and it stays valid everywhere.
  return numeric;
}

/**
 * A discrete-choice salary field — a `<select>` or a react-select-style
 * flyout (confirmed live on greenhouse.io: a salary-range question like
 * "25.000€ - 35.000€" … "115.000€ +") — never accepts a typed number at
 * all; the closest bracket has to be picked instead (`matchSalaryBracket`).
 * Falls back to `formatSalaryForField`'s type-a-number behavior whenever
 * that doesn't apply: a plain text/number field, a `<select>` whose options
 * don't parse as brackets, or a flyout with no toggle button / no bracket
 * match for this profile value. Shared by the bulk semantic-autofill pass
 * (`engine.ts`) and the right-click "Insert" feature (`content/index.ts`).
 */
export async function fillSalaryField(el: HTMLElement, value: string): Promise<boolean> {
  if (el instanceof HTMLSelectElement) {
    const options = Array.from(el.options).map((opt) => collapse(opt.textContent ?? ""));
    const bracket = matchSalaryBracket(options, value);
    if (bracket && fillElement(el, bracket)) return true;
  } else if (isComboboxLike(el)) {
    if (await fillComboboxByPicking(el, (texts) => matchSalaryBracket(texts, value))) return true;
  }
  return fillElement(el, formatSalaryForField(el, value));
}

// --- phone -----------------------------------------------------------------

const DIAL_CODE_SIGNAL_RE =
  /(country|phone|tel|telephone|mobile|international|dial(?:l?ing)?|calling|area)[\s_-]*(code|prefix)|country[\s_-]?code|vorwahl|l[aä]ndervorwahl|landesvorwahl|indicatif|prefij|prefiss|kod\s*kraju/i;

function signalText(el: HTMLElement): string {
  return [
    el.getAttribute("name"),
    el.getAttribute("id"),
    el.getAttribute("aria-label"),
    el.getAttribute("placeholder"),
    el.getAttribute("title"),
    el.getAttribute("pattern"),
  ]
    .filter(Boolean)
    .join(" ");
}

function isFieldElement(el: Element): el is HTMLElement {
  return (
    (el instanceof HTMLInputElement && !["hidden", "submit", "button", "reset"].includes(el.type)) ||
    el instanceof HTMLSelectElement
  );
}

function optionStrings(select: HTMLSelectElement): string[] {
  return Array.from(select.options).map((o) => `${o.value} ${o.textContent ?? ""}`.trim());
}

/**
 * greenhouse.io's phone section (react-select, not a native `<select>`)
 * renders its currently-picked dial code as a *sibling* node next to the
 * actual `role="combobox"` input — the input's own `.value` is really just
 * its search/filter text and is usually empty. `[class*="control"]` /
 * `[class*="single-value"]` are react-select's own default className
 * prefixes (unminified even in a production build, since they're used for
 * CSS targeting) — a signal, not a Greenhouse-specific hack: any other ATS
 * built on the same widely-used library renders the identical shape. Bare
 * "+49" / "49" only — `Germany (+49)` (a `<select>`'s option text) is
 * handled by `optionStrings`/the `byShape` check below instead.
 */
function comboboxDialCodeValue(el: HTMLElement): string | null {
  if (el.getAttribute("role") !== "combobox") return null;
  const control = el.closest('[class*="control" i]') ?? el.parentElement;
  const shown = control ? collapse(control.querySelector('[class*="single-value" i]')?.textContent ?? "") : "";
  if (/^\+?\d{1,4}$/.test(shown)) return shown;
  // "Germany +49" — Greenhouse's newer boards show the country with its code.
  return shown.match(/\s(\+\d{1,4})$/)?.[1] ?? null;
}

/** Class names and ids of `el` and a few wrappers — where react-select pickers say what they are. */
function wrapperSignal(el: HTMLElement, levels: number): string {
  const parts: string[] = [];
  let node: HTMLElement | null = el;
  for (let i = 0; node && i < levels; i++, node = node.parentElement) parts.push(String(node.className), node.id);
  return parts.join(" ");
}

const PHONE_GROUP_RE = /phone|tel(?![a-z])|mobile|telefon/i;
const PICKER_SIGNAL_RE = /country|dial|calling|code|vorwahl|land/i;

/**
 * An empty react-select "Country" picker in the phone's own row (greenhouse.io:
 * `.phone-input` > `.phone-input__country` next to `.phone-input__phone`) is
 * the number's dial-code picker, not the address country — its options read
 * "Germany +49". Recognized by the row itself saying "phone" and the picker
 * saying "country"/"code", since nothing is shown in it yet.
 */
function isPhoneCountryPicker(el: HTMLElement, group: HTMLElement): boolean {
  if (el.getAttribute("role") !== "combobox") return false;
  if (!PHONE_GROUP_RE.test(`${String(group.className)} ${group.id}`) && !PHONE_GROUP_RE.test(wrapperSignal(el, 4))) return false;
  const labelledBy = el.getAttribute("aria-labelledby");
  const label = labelledBy ? (document.getElementById(labelledBy)?.textContent ?? "") : "";
  return PICKER_SIGNAL_RE.test(`${signalText(el)} ${label} ${wrapperSignal(el, 4)}`);
}

const MAX_GROUP_LEVELS = 6;
/** A "phone row" is the field itself plus a couple of companions (dial code, extension) — not a whole section. */
const MAX_GROUP_SIZE = 3;

/** The parent element, stepping out of a shadow root to its host. */
function composedParent(el: Element): HTMLElement | null {
  if (el.parentElement) return el.parentElement;
  const root = el.getRootNode();
  return root instanceof ShadowRoot && root.host instanceof HTMLElement ? root.host : null;
}

/** `el` is `phoneEl` itself or one of the shadow hosts/ancestors it lives in (spl-input around the real <input>). */
function wrapsComposed(el: HTMLElement, phoneEl: HTMLElement): boolean {
  for (let node: HTMLElement | null = phoneEl; node; node = composedParent(node)) if (node === el) return true;
  return false;
}

/** An option of a picker's (closed) list — its "+93" is one of many codes, not the one chosen. */
const OPTION_LIKE_RE = /option|listbox|menu-?item|dropdown-?list|results/i;

function insideOptionList(el: Element, stop: Element): boolean {
  for (let node: Element | null = el; node && node !== stop; node = node.parentElement) {
    if (node instanceof HTMLOptionElement || node.tagName === "DATALIST") return true;
    const role = node.getAttribute("role");
    if (role === "option" || role === "listbox") return true;
    if (OPTION_LIKE_RE.test(`${node.tagName} ${String(node.getAttribute("class") ?? "")}`)) return true;
    if (node.hasAttribute("hidden") || node.getAttribute("aria-hidden") === "true") return true;
  }
  return false;
}

const SHOWN_CODE_RE = /^\+\s?(\d{1,4})$/;

/**
 * The dial code a code picker shows as chosen ("49" for "+49"), or null: a <select>'s chosen option,
 * a react-select's single value, an <input> holding "+49", or the leaf text "+49" anywhere in the
 * widget (and its open shadow root) outside its list of options.
 */
export function shownDialCode(el: HTMLElement): string | null {
  if (el instanceof HTMLSelectElement) {
    const opt = el.selectedOptions[0];
    if (!opt) return null;
    const m = `${opt.textContent ?? ""} ${opt.value}`.match(/\+\s?(\d{1,4})\b/) ?? opt.value.trim().match(/^(?:00)?(\d{1,4})$/);
    return m ? m[1] : null;
  }
  const combo = comboboxDialCodeValue(el);
  if (combo) return combo.replace(/\D/g, "");
  if (el instanceof HTMLInputElement) return el.value.trim().match(/^(?:\+|00)?\s?(\d{1,4})$/)?.[1] ?? null;
  const roots: (HTMLElement | ShadowRoot)[] = [el];
  if (el.shadowRoot) roots.push(el.shadowRoot);
  for (const root of roots) {
    for (const node of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
      if (node.children.length > 0) continue;
      const m = collapse(node.textContent ?? "").match(SHOWN_CODE_RE);
      if (m && !insideOptionList(node, el)) return m[1];
    }
  }
  return null;
}

const CUSTOM_PICKER_ATTRS = ["aria-label", "splarialabel", "arialabel", "label", "title", "name", "id", "placeholder"];
const SELECT_LIKE_RE = /select|picker|dropdown|combo/i;

/**
 * A custom-element code picker in the phone's own row: labelled as a country/dial code
 * (`splarialabel="Country code"`), or a select-like element showing a chosen "+49".
 */
function customDialCodeWidget(group: HTMLElement, phoneEl: HTMLElement): HTMLElement | null {
  const custom = Array.from(group.querySelectorAll<HTMLElement>("*")).filter(
    (el) => el.tagName.includes("-") && !wrapsComposed(el, phoneEl) && !insideOptionList(el, group),
  );
  const kind = (el: HTMLElement) => `${el.tagName} ${String(el.getAttribute("class") ?? "")}`;
  const byLabel = custom.find(
    (el) => SELECT_LIKE_RE.test(kind(el)) && DIAL_CODE_SIGNAL_RE.test(CUSTOM_PICKER_ATTRS.map((a) => el.getAttribute(a) ?? "").join(" ")),
  );
  return byLabel ?? custom.find((el) => SELECT_LIKE_RE.test(kind(el)) && shownDialCode(el) !== null) ?? null;
}

/**
 * A sibling field that takes the country calling code on its own — either
 * labelled as one, or a `<select>` whose options are mostly `+49` / `0049` /
 * `Germany (+49)` shaped. Climbs from `phoneEl` one ancestor at a time and
 * stops at the *first* ancestor that only wraps a handful of fields — a
 * `<form>` or a whole fieldset routinely wraps several unrelated phone-shaped
 * demo/example fields too, and blindly scanning that far pairs a phone field
 * with a dial-code select that actually belongs to a different field
 * entirely (confirmed against `test-pages/autofill-test.html`, which has
 * several standalone phone inputs sharing a fieldset with the one real
 * dial-code select).
 */
export function findDialCodeField(phoneEl: HTMLElement): HTMLElement | null {
  let node: HTMLElement | null = composedParent(phoneEl);
  for (let level = 0; node && level < MAX_GROUP_LEVELS; level++, node = composedParent(node)) {
    const candidates = Array.from(node.querySelectorAll("input, select")).filter(
      (el): el is HTMLElement => isFieldElement(el) && el !== phoneEl,
    );
    if (candidates.length > MAX_GROUP_SIZE) continue;
    if (candidates.length === 0) {
      // A web-component phone widget (SmartRecruiters' spl-phone-field): the number's <input> sits in
      // spl-input's shadow root and the code picker is a custom <spl-select splarialabel="Country code">
      // showing "+49" — neither an <input> nor a <select>, so nothing below sees it.
      const widget = customDialCodeWidget(node, phoneEl);
      if (widget) return widget;
      if (node.tagName === "FORM") break;
      continue;
    }

    const bySignal = candidates.find((el) => DIAL_CODE_SIGNAL_RE.test(signalText(el)));
    if (bySignal) return bySignal;

    const byShape = candidates.find((el) => {
      if (!(el instanceof HTMLSelectElement) || el.options.length < 2) return false;
      const opts = optionStrings(el).filter((s) => s);
      const dialShaped = opts.filter((s) => /(\+\d{1,4})|^00\d{1,4}$|^\+?\d{1,4}$/.test(s));
      return dialShaped.length / opts.length >= 0.6 && opts.some((s) => s.includes("+"));
    });
    if (byShape) return byShape;

    const byComboboxShape = candidates.find((el) => comboboxDialCodeValue(el) !== null);
    if (byComboboxShape) return byComboboxShape;

    const byPicker = candidates.find((el) => isPhoneCountryPicker(el, node!));
    if (byPicker) return byPicker;

    if (node.tagName === "FORM") break;
  }

  return null;
}

function fillSelectFromCandidates(select: HTMLSelectElement, candidates: string[]): boolean {
  const wanted = candidates.map((c) => c.toLowerCase().trim()).filter(Boolean);
  const option = Array.from(select.options).find((opt) => {
    const value = opt.value.trim().toLowerCase();
    const text = (opt.textContent ?? "").trim().toLowerCase();
    return wanted.some((w) => value === w || text === w || text.includes(`(${w})`) || text.includes(`+${w}`));
  });
  if (!option) return false;
  const descriptor = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, "value");
  descriptor?.set?.call(select, option.value);
  select.dispatchEvent(new Event("input", { bubbles: true }));
  select.dispatchEvent(new Event("change", { bubbles: true }));
  return true;
}

/**
 * The option of a dial-code picker for `phone`: the one whose "+49" matches,
 * and among several sharing a code (+1: United States, Canada, …) the one
 * naming the number's own country.
 */
export function pickDialCodeOption(texts: string[], phone: ResolvedPhone): string | null {
  const matching = texts.filter((t) => t.match(/\+\s?(\d{1,4})\b/)?.[1] === phone.callingCode || t.trim() === phone.callingCode);
  if (matching.length <= 1) return matching[0] ?? null;
  if (phone.iso2) {
    let name = "";
    try {
      name = new Intl.DisplayNames(["en"], { type: "region" }).of(phone.iso2.toUpperCase()) ?? "";
    } catch {
      /* no Intl region names — fall through to the first match */
    }
    const own = matching.find((t) => (name && t.toLowerCase().includes(name.toLowerCase())) || new RegExp(`\\b${phone.iso2}\\b`, "i").test(t));
    if (own) return own;
  }
  return matching[0];
}

/** Fills a detected dial-code companion field. Returns whether it took. */
export async function fillDialCodeField(el: HTMLElement, phone: ResolvedPhone): Promise<boolean> {
  // Already on the number's code (the page's default, or an earlier fill): nothing to change.
  if (shownDialCode(el) === phone.callingCode) return true;
  if (el.getAttribute("role") === "combobox") {
    const shown = comboboxDialCodeValue(el);
    if (shown === `+${phone.callingCode}` || shown === phone.callingCode) return true;
    // Never typed into: react-select takes a value only by clicking one of its rows.
    return fillComboboxByPicking(el, (texts) => pickDialCodeOption(texts, phone));
  }

  const cc = phone.callingCode;
  const candidates = [`+${cc}`, cc, `00${cc}`, `+ ${cc}`];
  if (phone.iso2) candidates.push(phone.iso2, phone.iso2.toLowerCase());

  if (el instanceof HTMLSelectElement) return fillSelectFromCandidates(el, candidates);

  if (el instanceof HTMLInputElement) {
    const hint = `${el.value} ${el.getAttribute("placeholder") ?? ""}`;
    const value = hint.includes("00") && !hint.includes("+") ? `00${cc}` : `+${cc}`;
    return fillElement(el, value);
  }
  return false;
}

/**
 * Fills a phone field the way `resolvePhoneFill` decided: with a dial-code
 * field beside it, the code goes there and the phone field gets the number
 * without it — the rule everywhere, since a page that asks for the code
 * separately would otherwise end up with it twice. Only when the code
 * couldn't be set (no matching option) does the phone field get the full
 * international number, so the code is never lost.
 */
export async function fillPhoneField(el: HTMLElement, fill: PhoneFill): Promise<boolean> {
  // The rule nothing overrides: once the picker beside the field shows the number's own code, the
  // field never gets that code again — even when choosing it "failed".
  if (
    fill.dialCodeField &&
    !(await fillDialCodeField(fill.dialCodeField, fill.phone)) &&
    shownDialCode(fill.dialCodeField) !== fill.phone.callingCode
  ) {
    const placeholder = el.getAttribute("placeholder") ?? "";
    return fillElement(el, /\s/.test(placeholder) ? fill.phone.international : fill.phone.e164);
  }
  return fillElement(el, fill.value);
}

export interface PhoneFill {
  /** Value for the phone field itself. */
  value: string;
  /** A dial-code companion field to fill first, if one was found. */
  dialCodeField: HTMLElement | null;
  /** The parsed number, so the caller can fill {@link dialCodeField}. */
  phone: ResolvedPhone;
}

/** The shapes a lone phone field can take, in the order they're tried when nothing says otherwise. */
export type PhoneShape = "international" | "e164" | "noPlus" | "noPlusDigits" | "national" | "nationalDigits" | "doubleZero";

function renderShape(phone: ResolvedPhone, shape: PhoneShape): string {
  switch (shape) {
    case "international":
      return phone.international;
    case "e164":
      return phone.e164;
    case "noPlus":
      return phone.internationalNoPlus;
    case "noPlusDigits":
      return phone.internationalDigits;
    case "national":
      return phone.national;
    case "nationalDigits":
      return phone.nationalDigits;
    case "doubleZero":
      return `00${phone.internationalNoPlus}`;
  }
}

/** Text around the field that can say which shape it wants: label, placeholder, help text, title. */
function phoneHintText(el: HTMLElement): string {
  const describedBy = (el.getAttribute("aria-describedby") ?? "")
    .split(/\s+/)
    .filter(Boolean)
    .map((id) => el.ownerDocument.getElementById(id)?.textContent ?? "")
    .join(" ");
  let label = "";
  try {
    label = fieldQuestionText(el);
  } catch {
    /* detached node — the attributes below still count */
  }
  return collapse([label, el.getAttribute("aria-label"), el.getAttribute("title"), describedBy].filter(Boolean).join(" "));
}

/** A sample number in the placeholder (or label): "+49 170 1234567", "0170 1234567", "49 170…", "0049…". */
const SAMPLE_NUMBER_RE = /(?:^|[^\d+])(\+\s?\d[\d\s()/.-]{5,}\d|\d[\d\s()/.-]{5,}\d)/;

function shapeOfSample(sample: string, phone: ResolvedPhone): PhoneShape | null {
  const spaced = /[\s()/.-]/.test(sample.trim());
  const digits = sample.replace(/\D/g, "");
  if (sample.trim().startsWith("+")) return spaced ? "international" : "e164";
  if (digits.startsWith("00")) return "doubleZero";
  if (digits.startsWith("0")) return spaced ? "national" : "nationalDigits";
  // "49 170 1234567" — the country code without the plus. Any other bare sample ("170 1234567",
  // "123456789") is a placeholder's filler, not a format: the full number stays the default.
  if (digits.startsWith(phone.callingCode) && digits.length >= 9) return spaced ? "noPlus" : "noPlusDigits";
  return null;
}

/** What the label/help text says in words: "without +", "ohne Ländervorwahl", "with country code". */
function shapeOfWords(text: string): PhoneShape | null {
  if (/(?:without|no|ohne|sans|sin|senza|bez)\s+(?:the\s+|das\s+|le\s+)?(?:\+|plus|pluszeichen|leading\s+\+)|\+\s*(?:weglassen|not\s+allowed|nicht\s+erlaubt)/i.test(text)) return "noPlus";
  if (/(?:without|no|ohne|sans|sin|senza)\s+(?:the\s+)?(?:international\s+|country\s+|l[aä]nder-?|landes)(?:code|vorwahl|prefix|dial)|national(?:e|es)?\s+(?:format|form|schreibweise|number|nummer)|inl[aä]ndisch/i.test(text)) return "national";
  if (/(?:with|incl(?:\.|uding)?|inkl(?:\.|usive)?|mit|avec|con)\s+(?:the\s+)?(?:international\s+|country\s+|l[aä]nder-?|landes)?(?:code|vorwahl|prefix)|international(?:e|es)?\s+(?:format|form|schreibweise)/i.test(text)) return "international";
  return null;
}

/** The `pattern` attribute as a whole-value regex, or null when there's none (or it doesn't compile). */
function patternRegex(el: HTMLElement): RegExp | null {
  const pattern = el.getAttribute("pattern");
  if (!pattern) return null;
  for (const flags of ["v", "u", ""]) {
    try {
      return new RegExp(`^(?:${pattern})$`, flags);
    } catch {
      /* try the next flag set */
    }
  }
  return null;
}

/**
 * The shapes to try for a phone field with no separate dial-code box, best first. What the field
 * itself says wins — a sample number in its placeholder, its label's words ("ohne +", "without
 * country code") — then the full international number, which every form accepts unless told
 * otherwise. `pattern`/`maxlength` then rule out the shapes the field would reject.
 */
export function phoneShapesFor(el: HTMLElement, phone: ResolvedPhone): PhoneShape[] {
  const preferred: PhoneShape[] = [];
  const placeholder = el.getAttribute("placeholder") ?? "";
  const words = phoneHintText(el);
  const byWords = shapeOfWords(`${words} ${placeholder}`);
  if (byWords) preferred.push(byWords);
  const sample = placeholder.match(SAMPLE_NUMBER_RE)?.[1] ?? words.match(SAMPLE_NUMBER_RE)?.[1];
  const bySample = sample ? shapeOfSample(sample, phone) : null;
  if (bySample) {
    // "without +" plus a spaced sample "49 170 …" — the sample decides the spacing.
    if (byWords && byWords !== bySample && bySample.startsWith(byWords)) preferred.unshift(bySample);
    else preferred.push(bySample);
  }

  const order: PhoneShape[] = [...preferred, "e164", "international", "noPlus", "noPlusDigits", "national", "nationalDigits"];
  let shapes = [...new Set(order)];

  if (wantsNumericValue(el)) {
    // Can't type a "+" or spaces — digits only; with the country code unless the field says otherwise.
    const digitsOnly = (s: PhoneShape): PhoneShape => (s === "national" ? "nationalDigits" : s === "noPlus" || s === "international" || s === "e164" ? "noPlusDigits" : s);
    shapes = [...new Set(shapes.map(digitsOnly))].filter((s) => s === "noPlusDigits" || s === "nationalDigits" || s === "doubleZero");
  }

  const regex = patternRegex(el);
  const maxLength = el instanceof HTMLInputElement && el.maxLength > 0 ? el.maxLength : null;
  const fits = (s: PhoneShape) => {
    const value = renderShape(phone, s);
    return (!regex || regex.test(value)) && (!maxLength || value.length <= maxLength);
  };
  const fitting = shapes.filter(fits);
  return fitting.length > 0 ? fitting : shapes;
}

/**
 * Chooses which rendering of the number to type into `el`, and whether a
 * separate dial-code field should be filled alongside it. Returns null when
 * the stored phone couldn't be parsed (caller falls back to the raw value).
 *
 * With a dial-code box beside it, the field gets the number without the code
 * and without the trunk 0 (`174 5624691`). Alone, it gets the shape the field
 * asks for — `+49 174 5624691`, `49 174 5624691`, `0174 5624691` — read from
 * its placeholder sample, its label's words and its `pattern`/`maxlength`
 * (`phoneShapesFor`), and the full international number when nothing says.
 */
export function resolvePhoneFill(el: HTMLElement, raw: string, regionHint?: string): PhoneFill | null {
  const phone = resolvePhone(raw, regionHint);
  if (!phone) return null;

  const dialCodeField = findDialCodeField(el);
  if (dialCodeField) {
    // The country code lives in its own box — this field takes just the
    // national significant number (no leading 0, no country code).
    return { value: phone.significant, dialCodeField, phone };
  }

  // No picker recognized, but the number's own "+49" is shown right beside the field (a flag button,
  // a fixed prefix): the code is already given, so it isn't typed again.
  if (dialCodeShownBeside(el) === phone.callingCode) return { value: phone.significant, dialCodeField: null, phone };

  const [shape] = phoneShapesFor(el, phone);
  return { value: renderShape(phone, shape), dialCodeField: null, phone };
}

const TEXT_INPUTS = "input:not([type=hidden]):not([type=checkbox]):not([type=radio]):not([type=file]):not([type=submit]):not([type=button]), textarea";

/**
 * The dial code ("49") shown as a bare "+49" next to a phone field, within the field's own box —
 * never past a wrapper that holds another text field — or null.
 */
export function dialCodeShownBeside(phoneEl: HTMLElement): string | null {
  let node: HTMLElement | null = composedParent(phoneEl);
  for (let depth = 0; node && depth < 4 && node !== phoneEl.ownerDocument.body; depth++, node = composedParent(node)) {
    const group = node;
    if (Array.from(group.querySelectorAll(TEXT_INPUTS)).some((x) => x !== phoneEl)) break;
    for (const leaf of Array.from(group.querySelectorAll<HTMLElement>("*"))) {
      if (leaf.children.length > 0 || wrapsComposed(leaf, phoneEl)) continue;
      const m = collapse(leaf.textContent ?? "").match(SHOWN_CODE_RE);
      if (m && !insideOptionList(leaf, group)) return m[1];
    }
  }
  return null;
}
