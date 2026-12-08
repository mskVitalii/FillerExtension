import { useEffect, useState } from "react";
import { ArrowLeft, Download, Loader2, RefreshCw, Sparkles } from "lucide-react";
import { useI18n } from "@/i18n/react";
import { Button } from "@/components/ui/button";
import { AiErrorMessage } from "@/components/AiErrorMessage";
import { sendMessage, type MessageOf } from "@/types/messages";
import type { Job } from "@/types/job";
import type { InterviewPrep, InterviewPrepRun } from "@/types/interview-prep";
import {
  getInterviewPrep,
  getInterviewPrepRun,
  interviewPrepId,
  watchInterviewPrepRun,
} from "@/features/interview-prep/repository";
import { formatInterviewPrep, interviewPrepFileName, prepLabels } from "@/features/interview-prep/markdown";
import { PrepView } from "@/components/interview-prep/PrepView";
import { downloadFile } from "@/features/pdf/export";

interface InterviewPrepPanelProps {
  /** The posting to prepare for: the one open in the main view, or a saved application's. */
  job: Job;
  hasApiKey: boolean;
  onBack: () => void;
  onRequestApiKey: () => void;
}

/** A run the background stopped tracking (worker killed mid-call) must not spin forever. */
const STALE_RUN_MS = 10 * 60_000;

function isLive(run: InterviewPrepRun | undefined): boolean {
  return run?.status === "running" && Date.now() - run.startedAt < STALE_RUN_MS;
}

/**
 * Interview prep tab: web research on the company (mission, problems, products, stack), the
 * subjects this kind of role in this domain is probed on, and a motivation block grounded in the
 * company's mission and problems plus the user's own portfolio. Runs in the background and is
 * kept with the posting's application, so it's there again after the interview invite arrives.
 */
export function InterviewPrepPanel({ job: sourceJob, hasApiKey, onBack, onRequestApiKey }: InterviewPrepPanelProps) {
  const { t, locale } = useI18n();
  const [job, setJob] = useState<Job | null>(null);
  const [id, setId] = useState<string | null>(null);
  const [prep, setPrep] = useState<InterviewPrep | null>(null);
  const [run, setRun] = useState<InterviewPrepRun | undefined>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(true);

  const sourceKey = `${sourceJob.url}|${sourceJob.company}|${sourceJob.position}`;
  useEffect(() => {
    let cancelled = false;
    void (async () => {
      setLoading(true);
      const resolved = sourceJob;
      const hasJob = Boolean(resolved.company || resolved.position);
      const prepId = hasJob ? await interviewPrepId(resolved) : null;
      const [saved, current] = prepId ? await Promise.all([getInterviewPrep(prepId), getInterviewPrepRun(prepId)]) : [null, undefined];
      if (cancelled) return;
      setJob(hasJob ? resolved : null);
      setId(prepId);
      setPrep(saved);
      setRun(current);
      if (current?.status === "error" && !saved) setError(current.error ?? "");
      setLoading(false);
    })();
    return () => {
      cancelled = true;
    };
    // `sourceKey` stands for `sourceJob`: the same posting may arrive as a new object.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sourceKey]);

  // The background writes the run as it goes — a panel reopened mid-research follows it to the end.
  useEffect(() => {
    if (!id) return;
    return watchInterviewPrepRun(id, (next) => {
      setRun(next);
      if (next?.status === "done") void getInterviewPrep(id).then((saved) => saved && setPrep(saved));
      if (next?.status === "error") setError(next.error ?? "");
    });
  }, [id]);

  async function handlePrepare() {
    if (!job) return;
    if (!hasApiKey) {
      onRequestApiKey();
      return;
    }
    setError("");
    setRun({ status: "running", stage: "research", startedAt: Date.now() });
    try {
      const result = await sendMessage<MessageOf<"INTERVIEW_PREP_RESULT">>({ type: "PREPARE_INTERVIEW", job, locale });
      setPrep(result.prep);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      // The background's own `done`/`error` write normally lands first; this covers a lost one.
      setRun((current) => (current?.status === "running" ? undefined : current));
    }
  }

  async function handleDownload() {
    if (!prep) return;
    const markdown = formatInterviewPrep(prep, prepLabels(t));
    await downloadFile(new File([markdown], interviewPrepFileName(prep), { type: "text/markdown" }));
  }

  const running = isLive(run);

  return (
    <div className="flex flex-col gap-4 p-4">
      <div className="flex items-center justify-between">
        <button onClick={onBack} className="flex w-fit items-center gap-1 text-sm text-muted-foreground">
          <ArrowLeft className="h-4 w-4" /> {t("common.back")}
        </button>
        <h1 className="text-base font-semibold">{t("nav.interviewPrep")}</h1>
        <span />
      </div>

      {loading && <Loader2 className="h-4 w-4 animate-spin text-muted-foreground" />}

      {!loading && !job && <p className="text-sm text-muted-foreground">{t("prep.noJob")}</p>}

      {!loading && job && (
        <div className="flex flex-col gap-2">
          <div className="min-w-0">
            <p className="truncate text-sm font-medium">{job.position || "—"}</p>
            <p className="truncate text-xs text-muted-foreground">{job.company || "—"}</p>
          </div>
          {!prep && !running && <p className="text-xs text-muted-foreground">{t("prep.intro")}</p>}
          <div className="flex flex-wrap items-center gap-2">
            <Button size="sm" onClick={() => void handlePrepare()} disabled={running}>
              {running ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : prep ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
              {prep ? t("prep.regenerate") : t("prep.start")}
            </Button>
            {prep && (
              <Button size="sm" variant="outline" onClick={() => void handleDownload()}>
                <Download className="h-3.5 w-3.5" /> {t("prep.download")}
              </Button>
            )}
            {prep && !running && (
              <span className="text-xs text-muted-foreground">
                {t("prep.generatedAt", { date: new Date(prep.generatedAt).toLocaleDateString(locale) })}
              </span>
            )}
          </div>
          {running && (
            <p role="status" className="text-xs text-muted-foreground">
              {run?.stage === "analysis" ? t("prep.stageAnalysis") : t("prep.stageResearch")}
            </p>
          )}
          {error && <AiErrorMessage text={error} />}
        </div>
      )}

      {prep && <PrepView prep={prep} t={t} />}
    </div>
  );
}
