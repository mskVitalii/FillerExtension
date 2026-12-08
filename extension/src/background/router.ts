import type { ProjectStamped, RuntimeMessage } from "@/types/messages";
import { currentProjectId, readActiveProjectId, runInProject } from "@/features/projects/scope";
import type { CustomQuestion } from "@/features/autofill/custom-questions";
import type { PageCheckbox } from "@/features/autofill/checkboxes";
import type { JobSearchResult } from "@/types/job-search";
import { getFaqAnswers, getProfile, saveFaqAnswers } from "@/features/profile/repository";
import { fillMissingFaqAnswers } from "@/features/openai/generate-faq";
import { getCachedJob, getJobSearchCredentials, setCachedJob, setLocal } from "@/features/storage/local";
import { runJobSearch } from "@/features/job-search/run-search";
import { recordFillRun } from "@/features/fill-stats/repository";
import { getSearchSuggestion } from "@/features/job-search/suggestion-cache";
import { runCoverLetterPipeline } from "@/features/cover-letter/pipeline";
import { generateOutreachMessage } from "@/features/openai/outreach-message";
import { getApplicantContext } from "@/features/profile/context";
import { completeJobWithAiAndBrief, extractJobWithAiAndBrief } from "@/features/job-extraction/ai-fallback";
import { reviseCoverLetter } from "@/features/openai/revise-cover-letter";
import { reviseOutreachMessage } from "@/features/openai/revise-outreach-message";
import { translateCoverLetter } from "@/features/openai/translate-cover-letter";
import { answerCustomQuestion } from "@/features/openai/answer-question";
import { decomposeBlock } from "@/features/openai/decompose-block";
import { decidePageContent } from "@/features/openai/decide-page-content";
import { decideFields } from "@/features/openai/decide-fields";
import { analyzeJobBrief } from "@/features/openai/analyze-job-brief";
import { getCachedBrief, saveBrief } from "@/features/job-extraction/analysis-cache";
import { chooseCvWithAi } from "@/features/openai/choose-cv";
import { suggestCvValues } from "@/features/openai/suggest-cv-values";
import { prepareInterview } from "@/features/openai/interview-prep";
import { interviewPrepId, saveInterviewPrep, setInterviewPrepRun } from "@/features/interview-prep/repository";
import { ensureContentScript, findBlockedFrameOrigins } from "./inject-content-script";
import { setCoverLetterRun } from "@/features/storage/session";
import { addCollectedLinkedInJobs, getCollectedLinkedInJobs, sanitizeIncoming } from "@/features/linkedin-collector/store";
import { findEmployerPosting } from "@/features/linkedin-collector/employer-posting";
import { mergeSnapshots } from "@/features/autofill/dev-snapshot-types";
import { handOffLinkedInJobToAgent } from "@/features/linkedin-collector/agent-handoff";
import type { ElementLocator } from "@/features/autofill/element-locator";

/** Tell every frame's element picker to dismiss its overlay. Also used when the Side Panel port disconnects. */
export async function cancelElementPicker(tabId: number): Promise<void> {
  const frameIds = await ensureContentScript(tabId);
  await Promise.all(
    frameIds.map((frameId) =>
      chrome.tabs
        .sendMessage(tabId, { type: "CANCEL_ELEMENT_PICKER", tabId } satisfies RuntimeMessage, { frameId })
        .catch(() => undefined),
    ),
  );
}

/**
 * Sends `message` to every frame in `frameIds` (not just the main frame —
 * `tabs.sendMessage` without a `frameId` only ever reaches frame 0) and
 * returns whatever each frame answered, dropping frames that didn't respond
 * (restricted subframe, no content script reached it, etc).
 * Extraction/autofill/question-detection all need this: the actual
 * application form frequently lives inside an embedded ATS iframe, not the
 * top document.
 */
async function sendToFrames(tabId: number, frameIds: number[], message: RuntimeMessage): Promise<RuntimeMessage[]> {
  const responses = await Promise.all(
    frameIds.map((frameId) =>
      chrome.tabs.sendMessage(tabId, message, { frameId }).catch(() => undefined) as Promise<
        RuntimeMessage | undefined
      >,
    ),
  );
  return responses.filter((r): r is RuntimeMessage => Boolean(r));
}

/**
 * A write-back for one element (a picked field's answer, a file dropped on
 * a field) goes to the frame that element was found in — broadcasting it
 * would let a loose locator match a look-alike field in some other frame.
 * Falls back to every frame when the frame id is unknown (locators cached
 * before frame ids existed) or that frame no longer answers (iframe gone).
 */
async function sendToFrameOrAll(
  tabId: number,
  frameIds: number[],
  frameId: number | undefined,
  message: RuntimeMessage,
): Promise<RuntimeMessage[]> {
  if (frameId !== undefined && frameIds.includes(frameId)) {
    const response = (await chrome.tabs.sendMessage(tabId, message, { frameId }).catch(() => undefined)) as
      | RuntimeMessage
      | undefined;
    if (response) return [response];
  }
  return sendToFrames(tabId, frameIds, message);
}

/** Groups items by the frame their locator was stamped with (`undefined` = unknown frame). */
function groupByFrame<T extends { locator: ElementLocator }>(items: T[]): Map<number | undefined, T[]> {
  const groups = new Map<number | undefined, T[]>();
  for (const item of items) {
    const key = item.locator.frameId;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  return groups;
}

/**
 * Background owns message routing between Side Panel and Content Script
 * (spec section 22). Requests that target a specific tab carry an explicit
 * `tabId` from the Side Panel (which tracks the active tab itself via
 * `useActiveTab`) rather than this module re-querying "the active tab" —
 * that avoids attributing a slow response to whichever tab happens to be
 * active by the time it resolves, if the user switched tabs meanwhile.
 */
export async function routeMessage(message: ProjectStamped<RuntimeMessage>): Promise<RuntimeMessage | undefined> {
  if (!PROJECT_BOUND.has(message.type)) return handleMessage(message);
  // Pinned before anything slow: the request runs in the project it was sent from (the panel's),
  // or the active one when it was sent without one, even if the user switches meanwhile.
  const projectId = message.projectId ?? (await readActiveProjectId());
  return runInProject(projectId, () => handleMessage(message));
}

/**
 * Requests that read or write project data (profile, CVs, legend, rules, FAQ, the last letter,
 * search preferences). The rest — DOM plumbing, the element picker that waits on the user, the
 * job cache, LinkedIn's collected links — run unpinned, so they never wait on another project's run.
 */
const PROJECT_BOUND = new Set<RuntimeMessage["type"]>([
  "GET_PROFILE",
  "DECIDE_FIELDS",
  "COMPLETE_JOB",
  "EXTRACT_JOB_FROM_TEXT",
  "GENERATE_COVER_LETTER",
  "REVISE_COVER_LETTER",
  "TRANSLATE_COVER_LETTER",
  "GENERATE_OUTREACH_MESSAGE",
  "REVISE_OUTREACH_MESSAGE",
  "ANSWER_CUSTOM_QUESTION",
  "DECOMPOSE_BLOCK",
  "DECIDE_PAGE_CONTENT",
  "DETECT_JOB_BRIEF",
  "GENERATE_FAQ_ANSWERS",
  "SEARCH_JOBS",
  "SUGGEST_SEARCH_QUERY",
  "SUGGEST_CV_VALUES",
  "CHOOSE_CV",
  "PREPARE_INTERVIEW",
]);

async function handleMessage(message: RuntimeMessage): Promise<RuntimeMessage | undefined> {
  switch (message.type) {
    case "FILL_STATS_REPORT": {
      await recordFillRun(message.run);
      return undefined;
    }

    case "DECIDE_FIELDS": {
      return { type: "FIELD_DECISIONS", result: await decideFields(message.request) };
    }

    case "GET_PROFILE": {
      const profile = await getProfile();
      return { type: "PROFILE_DATA", profile };
    }

    case "GET_JOB": {
      // Re-opening the panel on a URL already fully determined before — a
      // new tab on the same posting, a browser restart, a bookmark revisited
      // days later — should never re-pay for DOM re-parsing or the AI
      // fallback below; `chrome.storage.session`'s per-tab `TabState` only
      // covers one tab's own lifetime, not this. `force` (Reset) bypasses it
      // deliberately — that's the one action meant to redetect from scratch.
      const tab = await chrome.tabs.get(message.tabId).catch(() => undefined);
      if (!message.force && tab?.url) {
        const cached = await getCachedJob(tab.url);
        // An entry missing the company was cached from a partial result (an older extractor, or
        // an AI completion that found none); re-extract rather than show it forever.
        if (cached?.position && cached.company) {
          // The brief read for it before comes along, so the panel doesn't ask the AI for it again.
          const brief = await getCachedBrief(cached);
          return { type: "JOB_DATA", job: cached, sufficient: true, ...(brief ? { brief } : {}) };
        }
      }

      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      const jobResponses = responses.filter(
        (r): r is Extract<RuntimeMessage, { type: "JOB_DATA" }> => r.type === "JOB_DATA",
      );
      if (jobResponses.length === 0) return undefined;

      const sufficient = jobResponses.find((r) => r.sufficient);
      if (sufficient) {
        if (tab?.url) void setCachedJob(tab.url, sufficient.job);
        const brief = await getCachedBrief(sufficient.job);
        return brief ? { ...sufficient, brief } : sufficient;
      }

      // No single frame had enough signal on its own — a job's description
      // commonly lives in a different frame than its title/company header
      // (e.g. an embedded ATS widget under a career-page shell). Answer with
      // the DOM result right away plus every frame's visible text; the Side
      // Panel shows it and fills the gaps through COMPLETE_JOB in the
      // background, instead of the whole panel waiting on an AI call.
      const best = jobResponses.reduce((a, b) => (b.job.description.length > a.job.description.length ? b : a));
      const combinedText = jobResponses
        .map((r) => r.visibleText ?? "")
        .filter(Boolean)
        .join("\n\n")
        .slice(0, 20000);
      return {
        type: "JOB_DATA",
        job: best.job,
        sufficient: false,
        visibleText: combinedText || best.visibleText || "",
        pageUrl: tab?.url,
      };
    }

    case "COMPLETE_JOB": {
      const { job, brief } = await completeJobWithAiAndBrief(message.job, message.text);
      void saveBrief(job, brief);
      return { type: "JOB_DATA", job, sufficient: true, brief };
    }

    case "EXTRACT_JOB_FROM_TEXT": {
      const tab = await chrome.tabs.get(message.tabId).catch(() => undefined);
      const { job, brief } = await extractJobWithAiAndBrief(message.text, tab?.url ?? "");
      void saveBrief(job, brief);
      return { type: "JOB_DATA", job, sufficient: true, brief };
    }

    case "AUTOFILL": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      const results = responses.filter(
        (r): r is Extract<RuntimeMessage, { type: "AUTOFILL_RESULT" }> => r.type === "AUTOFILL_RESULT",
      );
      return {
        type: "AUTOFILL_RESULT",
        filled: results.reduce((sum, r) => sum + r.filled, 0),
        total: results.reduce((sum, r) => sum + r.total, 0),
        generatedPassword: results.map((r) => r.generatedPassword).find(Boolean) ?? null,
        snapshot: message.devSnapshot
          ? mergeSnapshots(results.flatMap((r) => (r.snapshot ? [r.snapshot] : [])), "autofill")
          : undefined,
      };
    }

    case "SNAPSHOT_FORM": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      const parts = responses.flatMap((r) => (r.type === "FORM_SNAPSHOT" && r.snapshot ? [r.snapshot] : []));
      return { type: "FORM_SNAPSHOT", snapshot: mergeSnapshots(parts, "manual") };
    }

    case "GENERATE_COVER_LETTER": {
      const { tabId } = message;
      // The run is pinned (routeMessage); the panel that resumes it must be of the same project.
      const projectId = await currentProjectId();
      const jobUrl = message.job.url;
      // Progress is also kept in session storage, so a Side Panel that Chrome unloaded while the
      // user was on another tab picks the letter up (still streaming or finished) when they return.
      let streamed = "";
      let lastPersist = 0;
      await setCoverLetterRun(tabId, { jobUrl, projectId, status: "generating", content: "" });
      let result: Awaited<ReturnType<typeof runCoverLetterPipeline>>;
      try {
        result = await runCoverLetterPipeline(message.job, message.postingLanguage, (delta) => {
          // Fire-and-forget: a dropped chunk (e.g. the panel closed mid-generation) shouldn't
          // fail the generation itself — COVER_LETTER_RESULT below still carries the full text.
          chrome.runtime
            .sendMessage({ type: "COVER_LETTER_STREAM_CHUNK", tabId, delta } satisfies RuntimeMessage)
            .catch(() => {});
          streamed += delta;
          if (Date.now() - lastPersist > 400) {
            lastPersist = Date.now();
            void setCoverLetterRun(tabId, { jobUrl, projectId, status: "generating", content: streamed }).catch(() => {});
          }
        });
      } catch (error) {
        const reason = error instanceof Error ? error.message : String(error);
        await setCoverLetterRun(tabId, { jobUrl, projectId, status: "error", content: "", error: reason }).catch(() => {});
        throw error;
      }
      await setCoverLetterRun(tabId, {
        jobUrl,
        projectId,
        status: "done",
        content: result.content,
        cleanedPatterns: result.cleaned ? Array.from(new Set(result.slopFindings.map((f) => f.pattern))) : [],
      });
      await setLocal("lastCoverLetter", result.content);
      return {
        type: "COVER_LETTER_RESULT",
        content: result.content,
        slopFindings: result.slopFindings,
        cleaned: result.cleaned,
      };
    }

    case "UPLOAD_FILE": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = message.targetLocator
        ? await sendToFrameOrAll(message.tabId, frameIds, message.targetLocator.frameId, message)
        : await sendToFrames(message.tabId, frameIds, message);
      const results = responses.filter(
        (r): r is Extract<RuntimeMessage, { type: "UPLOAD_FILE_RESULT" }> => r.type === "UPLOAD_FILE_RESULT",
      );
      return {
        type: "UPLOAD_FILE_RESULT",
        nativeInputs: results.reduce((sum, r) => sum + r.nativeInputs, 0),
        dropZones: results.reduce((sum, r) => sum + r.dropZones, 0),
      };
    }

    case "REVISE_COVER_LETTER": {
      const content = await reviseCoverLetter(message.content, message.instructions, message.job);
      await setLocal("lastCoverLetter", content);
      return { type: "REVISE_COVER_LETTER_RESULT", content };
    }

    case "TRANSLATE_COVER_LETTER": {
      const content = await translateCoverLetter(message.content, message.targetLanguage);
      return { type: "TRANSLATE_COVER_LETTER_RESULT", content };
    }

    case "GENERATE_OUTREACH_MESSAGE": {
      const context = await getApplicantContext();
      const result = await generateOutreachMessage({
        profile: context.profile,
        cvText: context.cvText,
        personalLegend: context.personalLegend,
        outreachRules: context.outreachRules,
        job: message.job,
        contact: message.contact,
        postingLanguage: message.postingLanguage,
      });
      return { type: "OUTREACH_MESSAGE_RESULT", subject: result.subject, body: result.body };
    }

    case "REVISE_OUTREACH_MESSAGE": {
      const result = await reviseOutreachMessage(
        { subject: message.subject, body: message.body },
        message.instructions,
        message.job,
      );
      return { type: "OUTREACH_MESSAGE_RESULT", subject: result.subject, body: result.body };
    }

    case "GET_FRAME_ACCESS": {
      const blockedOrigins = await findBlockedFrameOrigins(message.tabId);
      return { type: "FRAME_ACCESS", blockedOrigins };
    }

    case "DETECT_CUSTOM_QUESTIONS": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      const seen = new Set<string>();
      const questions: CustomQuestion[] = [];
      for (const r of responses) {
        if (r.type !== "CUSTOM_QUESTIONS_DATA") continue;
        for (const q of r.questions) {
          if (seen.has(q.question)) continue;
          seen.add(q.question);
          questions.push({ ...q, id: `question-${questions.length}` });
        }
      }
      return { type: "CUSTOM_QUESTIONS_DATA", questions };
    }

    case "ANSWER_CUSTOM_QUESTION": {
      const result = await answerCustomQuestion(
        message.question,
        message.job,
        message.options,
        message.numeric,
        message.dateKind,
        message.multi,
        message.postingLanguage,
        message.catchAll,
      );
      return {
        type: "CUSTOM_QUESTION_ANSWER",
        question: message.question,
        answer: result.answer,
        sufficientInfo: result.sufficientInfo,
      };
    }

    case "FILL_CUSTOM_QUESTION_ANSWERS": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      let filled = 0;
      const unfilled: string[] = [];
      for (const r of responses) {
        if (r.type === "CUSTOM_QUESTION_FILL_RESULT") {
          filled += r.filled;
          unfilled.push(...r.unfilled);
        }
      }
      return { type: "CUSTOM_QUESTION_FILL_RESULT", filled, unfilled };
    }

    case "START_ELEMENT_PICKER": {
      // Every frame gets its own overlay (the application form is often
      // inside an embedded ATS iframe, not the top document). The first
      // frame to report a real pick wins; the rest are then dismissed.
      const frameIds = await ensureContentScript(message.tabId);
      type PickResult = Extract<RuntimeMessage, { type: "ELEMENT_PICKER_RESULT" }>;
      const framePicks = frameIds.map((frameId) =>
        (chrome.tabs.sendMessage(message.tabId, message, { frameId }) as Promise<PickResult | undefined>)
          .then((result) => (result ? { result, frameId } : undefined))
          .catch(() => undefined),
      );

      const winner = await new Promise<{ result: PickResult; frameId: number } | undefined>(
        (resolve) => {
          let pending = framePicks.length;
          if (pending === 0) resolve(undefined);
          for (const pick of framePicks) {
            void pick.then((result) => {
              pending -= 1;
              // Any settled `result` means a real user interaction (a click
              // or Esc) ended the picker in that specific frame — it wins
              // immediately, even when the click landed on a block with no
              // fillable fields (`picked: []`, e.g. a mis-click on a heading
              // or wrapper div). Waiting for `picked.length > 0` here used to
              // deadlock: every other frame's own picker promise only
              // resolves on ITS OWN click/Esc/the CANCEL broadcast below, and
              // that broadcast only fires after `winner` resolves — so an
              // empty pick while any other frame's overlay was still up
              // (near-universal: ad/analytics/tracking iframes) never
              // resolved this Promise at all. `undefined` is just a frame
              // with no responding picker (no content script / injection
              // failed) — it only counts down `pending`.
              if (result) resolve(result);
              else if (pending === 0) resolve(undefined);
            });
          }
        },
      );

      await Promise.all(
        frameIds.map((frameId) =>
          chrome.tabs
            .sendMessage(message.tabId, { type: "CANCEL_ELEMENT_PICKER", tabId: message.tabId }, { frameId })
            .catch(() => undefined),
        ),
      );

      if (!winner) {
        return { type: "ELEMENT_PICKER_RESULT", cancelled: true, picked: [], blockText: "", semanticCount: 0 };
      }
      // Stamp the frame the pick happened in, so the answers are written
      // back to that frame only (FILL_QUESTION_ANSWERS_BY_LOCATOR below).
      return {
        ...winner.result,
        picked: winner.result.picked.map((p) => ({ ...p, locator: { ...p.locator, frameId: winner.frameId } })),
      };
    }

    case "CANCEL_ELEMENT_PICKER": {
      await cancelElementPicker(message.tabId);
      return undefined;
    }

    case "DECOMPOSE_BLOCK": {
      const questions = await decomposeBlock(message.blockText, message.fields);
      return { type: "BLOCK_QUESTIONS", questions };
    }

    case "FILL_QUESTION_ANSWERS_BY_LOCATOR": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = (
        await Promise.all(
          [...groupByFrame(message.items)].map(([frameId, items]) =>
            sendToFrameOrAll(message.tabId, frameIds, frameId, { ...message, items }),
          ),
        )
      ).flat();
      let filled = 0;
      const unfilled: string[] = [];
      for (const r of responses) {
        if (r.type === "CUSTOM_QUESTION_FILL_RESULT") {
          filled += r.filled;
          unfilled.push(...r.unfilled);
        }
      }
      return { type: "CUSTOM_QUESTION_FILL_RESULT", filled, unfilled };
    }

    case "DETECT_CHECKBOXES": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      const seen = new Set<string>();
      const checkboxes: PageCheckbox[] = [];
      for (const r of responses) {
        if (r.type !== "CHECKBOXES_DATA") continue;
        for (const checkbox of r.checkboxes) {
          const dedupeKey = checkbox.name || checkbox.label;
          if (!dedupeKey || seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          checkboxes.push({ ...checkbox, id: `checkbox-${checkboxes.length}` });
        }
      }
      return { type: "CHECKBOXES_DATA", checkboxes };
    }

    case "DECIDE_PAGE_CONTENT": {
      const { checkboxDecisions, questionAnswers } = await decidePageContent(
        message.checkboxes,
        message.questions,
        message.job,
        message.postingLanguage,
      );
      return { type: "PAGE_CONTENT_DECISIONS", checkboxDecisions, questionAnswers };
    }

    case "APPLY_CHECKBOX_DECISIONS": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      let changed = 0;
      for (const r of responses) {
        if (r.type === "CHECKBOX_APPLY_RESULT") changed += r.changed;
      }
      return { type: "CHECKBOX_APPLY_RESULT", changed };
    }

    case "DETECT_JOB_BRIEF": {
      const brief = (await getCachedBrief(message.job)) ?? (await analyzeJobBrief(message.job));
      void saveBrief(message.job, brief);
      return { type: "JOB_BRIEF_DATA", language: brief.language, keywords: brief.keywords, contact: brief.contact };
    }

    case "HIGHLIGHT_KEYWORDS": {
      const frameIds = await ensureContentScript(message.tabId);
      const responses = await sendToFrames(message.tabId, frameIds, message);
      const matched = responses.reduce((sum, r) => (r.type === "KEYWORD_HIGHLIGHT_RESULT" ? sum + r.matched : sum), 0);
      return { type: "KEYWORD_HIGHLIGHT_RESULT", matched };
    }

    case "CLEAR_KEYWORD_HIGHLIGHTS": {
      const frameIds = await ensureContentScript(message.tabId);
      await sendToFrames(message.tabId, frameIds, message);
      return undefined;
    }

    case "GENERATE_FAQ_ANSWERS": {
      const existing = await getFaqAnswers();
      const entries = await fillMissingFaqAnswers(message.questions, existing);
      try {
        await saveFaqAnswers(entries);
      } catch {
        // `saveFaqAnswers` writes the local cache before the Drive call that
        // can throw here (Drive not connected yet, expired token) — that
        // write already landed, so still hand back the freshly generated
        // (paid) answers instead of losing them to an unrelated Drive error.
      }
      return { type: "FAQ_ANSWERS_RESULT", entries };
    }

    case "SEARCH_JOBS": {
      const { searchId } = message;
      // Results already in, ahead of the final reply. Fire-and-forget, like the
      // cover-letter stream: the final reply still carries everything.
      const onResults = searchId
        ? (partial: JobSearchResult[]) => {
            chrome.runtime
              .sendMessage({ type: "JOB_SEARCH_PROGRESS", searchId, results: partial } satisfies RuntimeMessage)
              .catch(() => {});
          }
        : undefined;
      // Chrome stops an idle service worker after 30 s, and a web search can go
      // that long without a single streamed byte — which killed the search
      // mid-way. Any extension API call resets the idle timer.
      const keepAlive = setInterval(() => void chrome.runtime.getPlatformInfo().catch(() => {}), 20_000);
      try {
        const run = await runJobSearch(message.query, { page: message.page, excludeResults: message.excludeResults, onResults });
        return { type: "JOB_SEARCH_RESULTS", ...run };
      } finally {
        clearInterval(keepAlive);
      }
    }

    case "SUGGEST_SEARCH_QUERY": {
      // Adzuna's "what" is a literal keyword match, so a single LLM-derived
      // title (e.g. "Full-Stack Developer / Backend Engineer (Go, Python,
      // React)") routinely matches zero postings. For Adzuna, also derive the
      // atomic tag set here (`suggestSearchTags`) so the Job Search screen
      // can lock it straight into `tags` — otherwise a non-empty "what" from
      // this same suggestion would later be treated as a deliberate manual
      // override in `SEARCH_JOBS` and searched as one ungarbled phrase
      // instead of being fanned out.
      // Cached per CV/legend/profile (`getSearchSuggestion`), so a repeat costs no AI call.
      const { what, where, tags } = await getSearchSuggestion(message.provider === "adzuna");
      return { type: "SEARCH_QUERY_SUGGESTION", what, where, ...(message.provider === "adzuna" ? { tags } : {}) };
    }

    case "LINKEDIN_ADD_JOBS": {
      // From a content script on a LinkedIn page: rebuilt from the job ids, never stored as sent.
      const result = await addCollectedLinkedInJobs(sanitizeIncoming(message.jobs));
      return { type: "LINKEDIN_JOBS_ADDED", ...result };
    }

    case "LINKEDIN_APPLY_VIA_AGENT": {
      const result = await handOffLinkedInJobToAgent(message);
      return { type: "LINKEDIN_AGENT_RESULT", ...result };
    }

    case "GET_LINKEDIN_COLLECTED": {
      const jobs = await getCollectedLinkedInJobs();
      return { type: "LINKEDIN_COLLECTED", ids: jobs.map((job) => job.id) };
    }

    case "GET_LINKEDIN_APPLY_URL": {
      // The top frame only: LinkedIn's job pane isn't in an iframe.
      await ensureContentScript(message.tabId);
      const reply = (await chrome.tabs.sendMessage(message.tabId, message, { frameId: 0 }).catch(() => undefined)) as RuntimeMessage | undefined;
      return { type: "LINKEDIN_APPLY_URL", url: reply?.type === "LINKEDIN_APPLY_URL" ? reply.url : "" };
    }

    case "FIND_EMPLOYER_POSTING": {
      const { tavilyApiKey } = await getJobSearchCredentials();
      const candidates = await findEmployerPosting(message, tavilyApiKey);
      return { type: "EMPLOYER_POSTING_CANDIDATES", candidates };
    }

    case "PREPARE_INTERVIEW": {
      // Runs here, not in the panel: Chrome may unload a hidden panel mid-research. The run's
      // progress and the result are stored, so a panel that comes back picks either up.
      const id = await interviewPrepId(message.job);
      const startedAt = Date.now();
      await setInterviewPrepRun(id, { status: "running", stage: "research", startedAt });
      try {
        const prep = await prepareInterview({
          id,
          job: message.job,
          locale: message.locale,
          onStage: (stage) => void setInterviewPrepRun(id, { status: "running", stage, startedAt }),
        });
        await saveInterviewPrep(prep);
        await setInterviewPrepRun(id, { status: "done", stage: "analysis", startedAt });
        return { type: "INTERVIEW_PREP_RESULT", prep };
      } catch (err) {
        const error = err instanceof Error ? err.message : String(err);
        await setInterviewPrepRun(id, { status: "error", stage: "analysis", startedAt, error });
        throw err;
      }
    }

    case "SUGGEST_CV_VALUES": {
      const values = await suggestCvValues(message.job, message.template);
      return { type: "CV_VALUES", values };
    }

    case "CHOOSE_CV": {
      const choice = await chooseCvWithAi(message.job, message.cvs, message.postingLanguage);
      return { type: "CV_CHOICE", choice };
    }

    default:
      return undefined;
  }
}
