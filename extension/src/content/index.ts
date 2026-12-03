import { sendMessage, type MessageOf, type RuntimeMessage } from "@/types/messages";
import { employerApplyUrl } from "@/features/linkedin-collector/apply-link";
import { extractJob, isExtractionSufficient } from "@/features/job-extraction/extractor";
import { pageMainText } from "@/features/job-extraction/dom-heuristics";
import { autofillDocument } from "@/features/autofill/engine";
import { fillElement } from "@/features/autofill/native-setter";
import { fillPhoneField, fillSalaryField, resolvePhoneFill } from "@/features/autofill/field-format";
import { findConfirmPasswordFields } from "@/features/autofill/password-fields";
import { countryCandidates } from "@/lib/country-codes";
import { getInsertTarget, initFocusTracker } from "@/features/autofill/focus-tracker";
import {
  detectCustomQuestions,
  fillCustomQuestionAnswers,
  questionFieldTargets,
} from "@/features/autofill/custom-questions";
import { highlightFields } from "@/features/autofill/field-highlight";
import { fillAnswersByLocator } from "@/features/autofill/pick-questions";
import { cancelActivePicker, startElementPicker } from "@/features/autofill/element-picker";
import { applyCheckboxDecisions, detectCheckboxes } from "@/features/autofill/checkboxes";
import { clearKeywordHighlights, highlightKeywords } from "@/features/highlight/keyword-highlight";
import { injectFileIntoPage } from "@/features/file-upload/inject-file";
import { initFileDropCatcher } from "@/features/file-upload/drop-catcher";
import { showPageToast } from "@/features/autofill/page-toast";
import { INSERT_FIELD_LABELS } from "@/features/autofill/insert-field-labels";
import { base64ToFile } from "@/lib/base64";
import { atsOf, type FillFieldStat, type FillRun } from "@/features/fill-stats/stats";
import type { FieldDecider } from "@/features/autofill/ai-assist";
import { startTrace, stopTrace } from "@/features/autofill/dev-trace";
import { buildFormSnapshot } from "@/features/autofill/dev-snapshot";

/**
 * The Autofill's AI pass, answered by the background (`DECIDE_FIELDS`) — the page never talks to
 * OpenAI and never sees the key. Rejects without a key; the engine then keeps the offline fill.
 */
const decideFields: FieldDecider = async (request) =>
  (await sendMessage<MessageOf<"FIELD_DECISIONS">>({ type: "DECIDE_FIELDS", request })).result;

/** Hands one Autofill's per-field outcome to the background, which keeps the fill statistics. */
function reportFillStats(fields: FillFieldStat[]): void {
  if (fields.length === 0) return;
  let parentUrl: string | undefined;
  try {
    parentUrl = window.top?.location.href;
  } catch {
    parentUrl = document.referrer || undefined; // cross-origin frame: the embedding page, if it says
  }
  const run: FillRun = {
    id: crypto.randomUUID(),
    at: new Date().toISOString(),
    source: "extension",
    host: location.hostname.replace(/^www\./, ""),
    ats: atsOf(location.href, parentUrl),
    fields,
  };
  chrome.runtime.sendMessage({ type: "FILL_STATS_REPORT", run } satisfies RuntimeMessage).catch(() => {});
}

/**
 * Right-click "Insert" places one value into whichever field the user
 * clicked, so — like bulk Autofill — the phone/salary/country value is
 * rendered to match that field: `+49…` vs `0170…` vs a bare national number
 * beside a dial-code box, a rounded integer for a number-only salary field,
 * the country spelling the page's `<select>` uses.
 */
async function insertFieldValue(target: HTMLElement, field: string, value: string): Promise<boolean> {
  if (field === "phone") {
    const fill = resolvePhoneFill(target, value);
    if (!fill) return fillElement(target, value);
    return fillPhoneField(target, fill);
  }
  if (field === "expectedSalary") {
    return fillSalaryField(target, value);
  }
  if (field === "country" && target instanceof HTMLSelectElement) {
    for (const candidate of countryCandidates(value)) {
      if (fillElement(target, candidate)) return true;
    }
    return false;
  }
  return fillElement(target, value);
}

declare global {
  interface Window {
    __fillerContentScriptLoaded?: boolean;
  }
}

/**
 * Single message entry point for this content script (spec section 21-22).
 * Background routes Side Panel requests here; this script owns all DOM
 * access — extraction, autofill, context-menu inserts, file injection.
 */
function registerMessageListener(): void {
  chrome.runtime.onMessage.addListener((message: RuntimeMessage, _sender, sendResponse) => {
    switch (message.type) {
      case "GET_JOB": {
        const job = extractJob(document, location.href);
        const sufficient = isExtractionSufficient(job);
        const response: RuntimeMessage = sufficient
          ? { type: "JOB_DATA", job, sufficient: true }
          : {
              type: "JOB_DATA",
              job,
              sufficient: false,
              visibleText: pageMainText(document).slice(0, 20000),
            };
        sendResponse(response);
        return false;
      }

      case "AUTOFILL": {
        if (message.devSnapshot) startTrace();
        void autofillDocument(message.profile, { onReport: reportFillStats, decideFields })
          .then(async (result) => {
            const snapshot = message.devSnapshot
              ? await buildFormSnapshot({ trigger: "autofill", probe: false, traces: stopTrace() }).catch((error: unknown) => {
                  console.warn("[Filler] form snapshot failed", error);
                  return null;
                })
              : undefined;
            const response: RuntimeMessage = { type: "AUTOFILL_RESULT", ...result, snapshot };
            sendResponse(response);
          })
          .catch((error: unknown) => {
            console.error("AUTOFILL failed", error);
            stopTrace();
            sendResponse({ type: "AUTOFILL_RESULT", filled: 0, total: 0, generatedPassword: null });
          });
        return true;
      }

      case "SNAPSHOT_FORM": {
        void buildFormSnapshot({ trigger: "manual", probe: message.probe })
          .then((snapshot) => sendResponse({ type: "FORM_SNAPSHOT", snapshot } satisfies RuntimeMessage))
          .catch((error: unknown) => {
            console.error("SNAPSHOT_FORM failed", error);
            sendResponse({ type: "FORM_SNAPSHOT", snapshot: null } satisfies RuntimeMessage);
          });
        return true;
      }

      case "INSERT_VALUE": {
        // Every exit from this handler used to be silent — success and
        // every failure mode looked identical to the user ("nothing
        // happened"), which is exactly why the feature read as broken even
        // when it was working. Each branch now says what happened and why.
        const target = getInsertTarget();
        if (!target) {
          showPageToast(
            "Insert: couldn't tell which field you meant — click into it once, then right-click it again.",
            "error",
          );
          sendResponse();
          return false;
        }

        if (!message.value) {
          showPageToast(
            `Insert: "${INSERT_FIELD_LABELS[message.field]}" is empty — nothing to place there yet.`,
            "error",
          );
          sendResponse();
          return false;
        }

        void insertFieldValue(target, message.field, message.value)
          .then((filled) => {
            if (message.field === "generatePassword") {
              if (filled && target instanceof HTMLInputElement && target.type === "password") {
                for (const confirmField of findConfirmPasswordFields(target)) {
                  fillElement(confirmField, message.value);
                }
              }
            } else if (!filled) {
              // A successful insert is its own feedback — the value now sits
              // right there in the field. A toast only earns its place when
              // nothing visible happened and the user needs to know why.
              showPageToast("Insert: this field type isn't supported here.", "error");
            }
            sendResponse();
          })
          .catch((error: unknown) => {
            console.error("INSERT_VALUE failed", error);
            showPageToast("Insert: something went wrong placing that value.", "error");
            sendResponse();
          });
        return true;
      }

      case "DETECT_CUSTOM_QUESTIONS": {
        void detectCustomQuestions()
          .then((questions) => {
            const response: RuntimeMessage = { type: "CUSTOM_QUESTIONS_DATA", questions };
            sendResponse(response);
            // Show where the detected questions are — otherwise the Side
            // Panel lists them with no hint of which field each one is.
            if (questions.length > 0) highlightFields(questionFieldTargets());
          })
          .catch((error: unknown) => {
            // Logged rather than silently mapped to "0 questions found" — a
            // throw here means something in `scanQuestionFields` itself blew
            // up on this page's DOM, which otherwise looks identical to a
            // form that genuinely has no detected questions.
            console.error("DETECT_CUSTOM_QUESTIONS failed", error);
            sendResponse({ type: "CUSTOM_QUESTIONS_DATA", questions: [] });
          });
        return true;
      }

      case "FILL_CUSTOM_QUESTION_ANSWERS": {
        void fillCustomQuestionAnswers(message.answers)
          .then(({ filled, unfilled }) => {
            const response: RuntimeMessage = { type: "CUSTOM_QUESTION_FILL_RESULT", filled, unfilled };
            sendResponse(response);
          })
          .catch((error: unknown) => {
            console.error("FILL_CUSTOM_QUESTION_ANSWERS failed", error);
            sendResponse({ type: "CUSTOM_QUESTION_FILL_RESULT", filled: 0, unfilled: [] });
          });
        return true;
      }

      case "START_ELEMENT_PICKER": {
        // Held open until the user clicks a block or cancels (Esc, or
        // background telling this frame another frame won the pick).
        void startElementPicker()
          .then((outcome) => {
            const response: RuntimeMessage = outcome.cancelled
              ? { type: "ELEMENT_PICKER_RESULT", cancelled: true, picked: [], blockText: "", semanticCount: 0 }
              : {
                  type: "ELEMENT_PICKER_RESULT",
                  cancelled: false,
                  picked: outcome.picked,
                  blockText: outcome.blockText,
                  semanticCount: outcome.semanticCount,
                };
            sendResponse(response);
          })
          .catch(() => {
            // Never leave the Side Panel's `await` hanging — a rejected picker
            // still has to close the message channel with a cancelled result.
            sendResponse({
              type: "ELEMENT_PICKER_RESULT",
              cancelled: true,
              picked: [],
              blockText: "",
              semanticCount: 0,
            });
          });
        return true;
      }

      case "CANCEL_ELEMENT_PICKER": {
        cancelActivePicker();
        sendResponse();
        return false;
      }

      case "FILL_QUESTION_ANSWERS_BY_LOCATOR": {
        void fillAnswersByLocator(message.items)
          .then(({ filled, unfilled }) => {
            const response: RuntimeMessage = { type: "CUSTOM_QUESTION_FILL_RESULT", filled, unfilled };
            sendResponse(response);
          })
          .catch((error: unknown) => {
            console.error("FILL_QUESTION_ANSWERS_BY_LOCATOR failed", error);
            sendResponse({ type: "CUSTOM_QUESTION_FILL_RESULT", filled: 0, unfilled: [] });
          });
        return true;
      }

      case "GET_LINKEDIN_APPLY_URL": {
        // Read only: the Apply link's href as rendered, never a click on it.
        const response: RuntimeMessage = { type: "LINKEDIN_APPLY_URL", url: employerApplyUrl(document) };
        sendResponse(response);
        return false;
      }

      case "DETECT_CHECKBOXES": {
        const response: RuntimeMessage = { type: "CHECKBOXES_DATA", checkboxes: detectCheckboxes() };
        sendResponse(response);
        return false;
      }

      case "APPLY_CHECKBOX_DECISIONS": {
        const changed = applyCheckboxDecisions(message.decisions);
        const response: RuntimeMessage = { type: "CHECKBOX_APPLY_RESULT", changed };
        sendResponse(response);
        return false;
      }

      case "UPLOAD_FILE": {
        const file = base64ToFile(message.base64Data, message.fileName, message.mimeType);
        const result = injectFileIntoPage(file, message.targetLocator, message.kind);
        const response: RuntimeMessage = { type: "UPLOAD_FILE_RESULT", ...result };
        sendResponse(response);
        return false;
      }

      case "HIGHLIGHT_KEYWORDS": {
        const matched = highlightKeywords(message.keywords);
        const response: RuntimeMessage = { type: "KEYWORD_HIGHLIGHT_RESULT", matched };
        sendResponse(response);
        return false;
      }

      case "CLEAR_KEYWORD_HIGHLIGHTS": {
        clearKeywordHighlights();
        sendResponse(undefined);
        return false;
      }

      default:
        return false;
    }
  });
}

/**
 * Injected on demand via chrome.scripting.executeScript (see
 * background/inject-content-script.ts) instead of a broad-matching
 * manifest content_scripts entry, so the same tab can be re-injected
 * more than once in a session — guard against registering duplicate
 * listeners on repeat injection.
 */
if (!window.__fillerContentScriptLoaded) {
  window.__fillerContentScriptLoaded = true;
  initFocusTracker();
  initFileDropCatcher();
  registerMessageListener();
}
