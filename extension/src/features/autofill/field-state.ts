import { comboboxShownValue } from "./combobox";
import { isListboxButton, listboxShownValue } from "./ats";

/**
 * A dropdown trigger showing its own placeholder as text ("Select…", "Bitte wählen", "--") — not an answer.
 * A `<select>`'s placeholder option ("Please select") reads the same way.
 */
const PLACEHOLDER_RE = /^(please\s+)?(select|choose|pick)\b|^-+$|^(bitte\s+)?(aus)?w(ä|ae)hlen\b|^выберите\b/i;

/**
 * What the field already holds as an answer, "" when it holds none: the one check every
 * AI-answer writer (questions found on the page, picked fields) makes before writing, so a
 * field already filled — by the Autofill's own pass, the ATS, or the user — is never filled again.
 *
 * A react-select keeps its choice in a "single value" element next to its `<input>`, which stays
 * empty after a pick; reading only `.value` took every chosen dropdown for an empty one, and the
 * AI answer was picked into it a second time.
 */
export function currentAnswer(el: HTMLElement): string {
  if (el instanceof HTMLSelectElement) {
    // The first option is the page's default (usually "Please select"), not an answer.
    const option = el.selectedIndex > 0 ? el.options[el.selectedIndex] : null;
    const text = option ? (option.textContent ?? "").trim() : "";
    return option && el.value !== "" && !PLACEHOLDER_RE.test(text) ? text || el.value : "";
  }
  const shown = comboboxShownValue(el);
  if (shown && !PLACEHOLDER_RE.test(shown)) return shown;
  if (el instanceof HTMLInputElement || el instanceof HTMLTextAreaElement) return el.value.trim();
  if (isListboxButton(el)) return listboxShownValue(el);
  const text = (el.textContent ?? "").trim();
  const isTrigger = el.getAttribute("role") === "combobox" || el.getAttribute("aria-haspopup") === "listbox";
  return isTrigger && PLACEHOLDER_RE.test(text) ? "" : text;
}
