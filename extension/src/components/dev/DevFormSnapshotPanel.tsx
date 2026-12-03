import { useEffect, useState } from "react";
import { Bug, Loader2 } from "lucide-react";
import { useI18n } from "@/i18n/react";
import { Button } from "@/components/ui/button";
import { sendMessage, type MessageOf } from "@/types/messages";
import type { FormSnapshot } from "@/features/autofill/dev-snapshot-types";
import { getFormSnapshot, saveFormSnapshot } from "@/features/dev-mode/snapshots";
import { FormSnapshotView } from "./FormSnapshotView";

/**
 * Main view's Developer-mode block: the latest form snapshot for this posting (one is saved after
 * every Autofill — `runAutofill`), and buttons to take one now, with or without opening dropdowns.
 */
export function DevFormSnapshotPanel({ tabId, jobUrl }: { tabId: number; jobUrl: string }) {
  const { t } = useI18n();
  const [snapshot, setSnapshot] = useState<FormSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let live = true;
    const reload = () => void getFormSnapshot(jobUrl).then((s) => live && setSnapshot(s));
    reload();
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      if (area === "local" && "formSnapshotIndex" in changes) reload();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => {
      live = false;
      chrome.storage.onChanged.removeListener(onChanged);
    };
  }, [jobUrl]);

  async function capture(probe: boolean) {
    setBusy(true);
    setFailed(false);
    try {
      const response = await sendMessage<MessageOf<"FORM_SNAPSHOT">>({ type: "SNAPSHOT_FORM", tabId, probe });
      if (!response.snapshot) throw new Error("no snapshot");
      setSnapshot(response.snapshot);
      await saveFormSnapshot(jobUrl, response.snapshot);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  }

  return (
    <details className="rounded-md border border-dashed border-amber-500/60 bg-amber-500/5 p-2 text-xs" open>
      <summary className="flex cursor-pointer items-center gap-1.5 font-medium">
        <Bug className="h-3.5 w-3.5 text-amber-600" />
        {t("dev.title")}
      </summary>
      <div className="mt-2 flex flex-col gap-2">
        <div className="flex flex-wrap gap-1.5">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void capture(false)}>
            {busy && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {t("dev.capture")}
          </Button>
          <Button size="sm" variant="outline" disabled={busy} onClick={() => void capture(true)} title={t("dev.captureProbeHint")}>
            {t("dev.captureProbe")}
          </Button>
        </div>
        {failed && <p className="text-destructive">{t("dev.failed")}</p>}
        {snapshot ? <FormSnapshotView snapshot={snapshot} /> : !busy && <p className="text-muted-foreground">{t("dev.none")}</p>}
      </div>
    </details>
  );
}
