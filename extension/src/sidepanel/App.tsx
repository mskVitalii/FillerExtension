import { useEffect, useState, type ReactNode } from "react";
import { AiFallbackNotice } from "@/components/AiFallbackNotice";
import { ApiKeyStep } from "./screens/ApiKeyStep";
import { ApplicationsList } from "./screens/ApplicationsList";
import { ConnectGoogleStep } from "./screens/ConnectGoogleStep";
import { CvAdaptPanel } from "./screens/CvAdaptPanel";
import { InterviewPrepPanel } from "./screens/InterviewPrepPanel";
import type { Job } from "@/types/job";
import { JobSearchPanel } from "./screens/JobSearchPanel";
import { MainView } from "./screens/MainView";
import { SettingsPanel } from "./screens/SettingsPanel";
import { useActiveTab } from "./hooks/useActiveTab";
import { useVisitedTabs } from "./hooks/useVisitedTabs";
import { getOpenAiApiKey } from "@/features/storage/local";
import { isGoogleConnected } from "@/features/google-drive/auth";
import { refreshDriveCaches } from "@/features/storage/drive-cache";
import { refreshModelCatalog } from "@/features/openai/model-catalog";
import { runUpdateCheck } from "@/features/updates/check";
import { refreshProjects } from "@/features/projects/store";
import { ACTIVE_PROJECT_KEY } from "@/features/projects/scope";
import { NEW_PROJECT_FLAG } from "@/components/ProjectSwitcher";
import { useT } from "@/i18n/react";
import {
  getCustomFields,
  getCvMeta,
  getFaqAnswers,
  getGenerationRules,
  getLanguageLevels,
  getOutreachRules,
  getPersonalLegend,
  getProfile,
} from "@/features/profile/repository";
import {
  EMPTY_PROFILE,
  type CustomField,
  type CvMeta,
  type FaqEntry,
  type LanguageLevel,
  type Profile,
} from "@/types/profile";

type Step = "loading" | "api-key" | "connect-google" | "main" | "settings" | "applications" | "job-search" | "cv-adapt" | "interview-prep";

/** Top-level router mirroring the first-run → main-workflow flow (spec section 2). */
export function App() {
  const [step, setStep] = useState<Step>("loading");
  const [profile, setProfile] = useState<Profile>(EMPTY_PROFILE);
  const [cvMeta, setCvMeta] = useState<CvMeta | null>(null);
  const [customFields, setCustomFields] = useState<CustomField[]>([]);
  const [languageLevels, setLanguageLevels] = useState<LanguageLevel[]>([]);
  const [faqAnswers, setFaqAnswers] = useState<FaqEntry[]>([]);
  const [personalLegend, setPersonalLegend] = useState("");
  const [generationRules, setGenerationRules] = useState("");
  const [outreachRules, setOutreachRules] = useState("");
  const [hasApiKey, setHasApiKey] = useState(false);
  /** The posting the Interview prep screen is open for (from the main view or an application), and where Back returns. */
  const [prepTarget, setPrepTarget] = useState<{ job: Job; from: Step } | null>(null);
  const [googleConnected, setGoogleConnected] = useState(false);
  const activeTab = useActiveTab();
  const visitedTabs = useVisitedTabs(activeTab);
  const t = useT();
  /** Set right after a project was created here: Settings opens with a line saying what to fill in. */
  const [newProject, setNewProject] = useState<string | null>(null);

  useEffect(() => {
    void bootstrap();
    // Runs once on mount only — `bootstrap` reads storage state, not props/state.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Another project picked (here, in another panel, or one deleted from another browser): every
  // screen's data belongs to the old one, so the panel starts over in the new project. Work still
  // running in the background (a cover letter) is picked up again by its tab.
  useEffect(() => {
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && ACTIVE_PROJECT_KEY in changes) location.reload();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);

  // Drive is the one source of truth, shared with the FillerAgent app: pull it again whenever the
  // panel comes back into view, not only when it opens, so an FAQ answer deleted or edited in the
  // app meanwhile is what this panel shows and fills.
  useEffect(() => {
    if (!googleConnected) return;
    const onVisible = () => {
      if (document.visibilityState === "visible") void syncFromDrive();
    };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
    // `syncFromDrive` reads storage only; re-subscribing on every render isn't needed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [googleConnected]);

  // Job extraction (DOM/JSON-LD, in MainView) needs neither an OpenAI key nor
  // a Drive connection, so bootstrap no longer blocks on either — it only
  // records their state so MainView can prompt for them when an action that
  // actually needs them (cover letter generation, Drive save) is used.
  async function bootstrap() {
    const apiKey = await getOpenAiApiKey();
    setHasApiKey(Boolean(apiKey));
    const connected = await isGoogleConnected();
    setGoogleConnected(connected);
    await loadUserData();
    // A project just created: its own setup — the profile, CVs and Personal Legend live in Settings.
    const created = sessionStorage.getItem(NEW_PROJECT_FLAG);
    if (created !== null) {
      sessionStorage.removeItem(NEW_PROJECT_FLAG);
      setNewProject(created);
      setStep("settings");
    } else setStep("main");
    // The panel opens on the local caches; then pull what another browser
    // saved to Drive since, and reload only if something actually changed.
    if (connected) void syncFromDrive();
    // Model prices/capabilities (OpenRouter's public list) — at most once a day, never blocking.
    void refreshModelCatalog();
    // Newer Filler out? Throttled to one GitHub/Web Store ask per 30 min; the badge and banner follow.
    void runUpdateCheck().catch(() => undefined);
  }

  async function syncFromDrive() {
    // Projects first: one deleted elsewhere switches this panel to Default (and reloads it).
    await refreshProjects();
    if (await refreshDriveCaches()) await loadUserData();
  }

  async function loadUserData() {
    const [
      loadedProfile,
      loadedCv,
      loadedCustomFields,
      loadedLanguageLevels,
      loadedFaqAnswers,
      loadedPersonalLegend,
      loadedGenerationRules,
      loadedOutreachRules,
    ] = await Promise.all([
      getProfile(),
      getCvMeta(),
      getCustomFields(),
      getLanguageLevels(),
      getFaqAnswers(),
      getPersonalLegend(),
      getGenerationRules(),
      getOutreachRules(),
    ]);
    setProfile(loadedProfile);
    setCvMeta(loadedCv);
    setCustomFields(loadedCustomFields);
    setLanguageLevels(loadedLanguageLevels);
    setFaqAnswers(loadedFaqAnswers);
    setPersonalLegend(loadedPersonalLegend?.content ?? "");
    setGenerationRules(loadedGenerationRules?.content ?? "");
    setOutreachRules(loadedOutreachRules?.content ?? "");
  }

  if (step === "loading") return null;

  let screen: ReactNode = null;

  if (step === "api-key") {
    screen = (
      <ApiKeyStep
        onSaved={() => {
          setHasApiKey(true);
          setStep("main");
        }}
        onSkip={() => setStep("main")}
      />
    );
  }

  if (step === "connect-google") {
    screen = (
      <ConnectGoogleStep
        onConnected={() => {
          setGoogleConnected(true);
          // Caches written before connecting may predate this Drive's data (e.g. a new browser).
          void syncFromDrive().then(loadUserData);
          setStep("main");
        }}
        onSkip={() => setStep("main")}
      />
    );
  }

  const openInterviewPrep = (job: Job, from: Step) => {
    setPrepTarget({ job, from });
    setStep("interview-prep");
  };

  if (step === "applications") {
    screen = <ApplicationsList onBack={() => setStep("main")} onOpenInterviewPrep={(job) => openInterviewPrep(job, "applications")} />;
  }

  if (step === "interview-prep" && prepTarget) {
    screen = (
      <InterviewPrepPanel
        job={prepTarget.job}
        hasApiKey={hasApiKey}
        onBack={() => setStep(prepTarget.from)}
        onRequestApiKey={() => setStep("api-key")}
      />
    );
  }

  if (step === "job-search") {
    screen = (
      <JobSearchPanel
        hasApiKey={hasApiKey}
        personalLegend={personalLegend}
        onBack={() => setStep("main")}
        onOpenSettings={() => setStep("settings")}
      />
    );
  }

  if (step === "cv-adapt" && activeTab.tabId !== null) {
    screen = (
      <CvAdaptPanel
        key={activeTab.tabId}
        tabId={activeTab.tabId}
        tabUrl={activeTab.url ?? ""}
        profile={profile}
        hasApiKey={hasApiKey}
        onBack={() => setStep("main")}
        onRequestApiKey={() => setStep("api-key")}
        onCvChange={setCvMeta}
      />
    );
  }

  if (step === "settings") {
    screen = (
      <>
      {newProject !== null && (
        <p role="status" className="mx-4 mt-4 rounded-md bg-muted px-3 py-2 text-xs">
          {t("projects.created", { name: newProject })}
        </p>
      )}
      <SettingsPanel
        profile={profile}
        cvMeta={cvMeta}
        customFields={customFields}
        languageLevels={languageLevels}
        faqAnswers={faqAnswers}
        generationRules={generationRules}
        outreachRules={outreachRules}
        onBack={() => {
          setNewProject(null);
          setStep("main");
        }}
        onProfileChange={setProfile}
        onCvChange={setCvMeta}
        onCustomFieldsChange={setCustomFields}
        onLanguageLevelsChange={setLanguageLevels}
        onFaqAnswersChange={setFaqAnswers}
        onPersonalLegendChange={setPersonalLegend}
        onGenerationRulesChange={setGenerationRules}
        onOutreachRulesChange={setOutreachRules}
        onApiKeyDeleted={() => {
          setHasApiKey(false);
          setStep("api-key");
        }}
        onGoogleDisconnected={() => {
          setGoogleConnected(false);
          setStep("connect-google");
        }}
      />
      </>
    );
  }

  // One MainView per visited tab, all kept mounted — only the active tab's is shown, and none
  // while another screen is open — so leaving a tab (or opening Settings) never aborts its work.
  return (
    <>
      {visitedTabs.map((tab) => {
        const shown = step === "main" && tab.tabId === activeTab.tabId;
        return (
          <div key={tab.tabId} hidden={!shown}>
            <MainView
              tabId={tab.tabId}
              tabUrl={tab.url}
              active={shown}
              profile={profile}
              cvMeta={cvMeta}
              customFields={customFields}
              languageLevels={languageLevels}
              hasApiKey={hasApiKey}
              googleConnected={googleConnected}
              onOpenSettings={() => setStep("settings")}
              onOpenApplications={() => setStep("applications")}
              onOpenJobSearch={() => setStep("job-search")}
              onOpenCvAdapt={() => setStep("cv-adapt")}
              onOpenInterviewPrep={(job) => openInterviewPrep(job, "main")}
              onRequestApiKey={() => setStep("api-key")}
              onRequestGoogleConnect={() => setStep("connect-google")}
              onCvChange={setCvMeta}
            />
          </div>
        );
      })}
      {screen}
      <AiFallbackNotice />
    </>
  );
}
