/**
 * A site's own search box or job-alert sign-up — never part of an application. On a posting page
 * Adzuna keeps its job search above the posting (`<form action="/search" method="GET">` with "Was?" /
 * "Wo?"), and joblookup.com a "Job-Benachrichtigung erstellen" box: the autofill typed the applicant's
 * city into "Wo?" and their email into the alert on nearly every Adzuna run (bug report 2026-12-04).
 * Shared by the profile autofill (`detectSemanticField`) and the question pass (custom-questions.ts).
 */

const SEARCH_CONTAINER_SELECTOR = '[role="search"], search, nav, [role="navigation"]';
/** A form that searches: its address is a search / results page. */
const SEARCH_ACTION = /\/(?:search|suche|jobsuche|jobs?\/?$|stellen\/?$|results?|find|recherche|buscar)(?:[/?#]|$)/i;
/** A query box's name: q, what, where, keywords, location… */
const QUERY_NAME = /^(?:q|query|what|where|keywords?|kw|l|loc|location|ort|was|wo|search|suche|term|s|w)$/i;
/** The query box proper: only a search has one. */
const QUERY_BOX = /^(?:q|query|what|keywords?|kw|was|search|suche|searchterm)$/i;
/** A job alert or newsletter sign-up around the field. */
const ALERT_TEXT = /job[\s-]*alert|job-?benachrichtigung|jobs? per e-?mail|stellen-?alarm|job-?agent|job-?abo|newsletter|ähnliche (?:jobs|stellen)|similar jobs|alerte emploi/i;

function formOf(el: Element): HTMLFormElement | null {
  return (el as HTMLInputElement).form ?? el.closest("form");
}

/** Fields a real application has that a search / alert box never does. */
function looksLikeApplication(form: HTMLFormElement): boolean {
  return Boolean(form.querySelector('input[type="file"], textarea, input[type="tel"], input[type="password"]'));
}

export function isSiteSearchOrAlertField(el: Element): boolean {
  if (el instanceof HTMLInputElement && el.type === "search") return true;
  if (el.closest(SEARCH_CONTAINER_SELECTOR) !== null) return true;
  const form = formOf(el);
  if (!form || looksLikeApplication(form)) return false;
  if (form.getAttribute("role") === "search") return true;
  // Only an explicit method="get" counts: a form without one is often a script-driven application.
  const method = (form.getAttribute("method") || "").toLowerCase();
  const action = form.getAttribute("action") || "";
  if (method === "get" && action && SEARCH_ACTION.test(new URL(action, el.ownerDocument.baseURI || "http://x/").pathname)) return true;
  // A GET form made only of query boxes (q / what / where).
  const inputs = Array.from(form.querySelectorAll<HTMLInputElement>("input:not([type=hidden]):not([type=submit]):not([type=button])"));
  if (method === "get" && inputs.length > 0 && inputs.length <= 3 && inputs.every((i) => QUERY_NAME.test(i.name || i.id)) && inputs.some((i) => QUERY_BOX.test(i.name || i.id))) return true;
  // A small box that signs up for job alerts.
  const text = (form.textContent ?? "").slice(0, 600);
  if (inputs.filter((i) => i.type !== "checkbox" && i.type !== "radio").length <= 2 && ALERT_TEXT.test(text) && !/bewerb|apply|application|lebenslauf|resume/i.test(text)) return true;
  return false;
}
