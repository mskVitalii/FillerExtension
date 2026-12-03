import { useEffect, useMemo, useState } from "react";
import { Bug, Download, Loader2 } from "lucide-react";
import { useI18n } from "@/i18n/react";
import type { Translate } from "@/i18n/core";
import { Button } from "@/components/ui/button";
import { cn } from "@/lib/utils";
import { sendMessage, type MessageOf } from "@/types/messages";
import type { FormSnapshot, SnapshotField } from "@/features/autofill/dev-snapshot-types";
import type { ListboxSeen } from "@/features/autofill/dev-trace";
import { getFormSnapshot, listLooksPartial, saveFormSnapshot, snapshotWarnings } from "@/features/dev-mode/snapshots";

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

type Filter = "all" | "problems" | "lists";

/** One snapshot: summary, warnings, and every field with its preview, options and what Autofill did. */
export function FormSnapshotView({ snapshot }: { snapshot: FormSnapshot }) {
  const { t, locale } = useI18n();
  const [filter, setFilter] = useState<Filter>("problems");
  const warnings = useMemo(() => snapshotWarnings(snapshot), [snapshot]);
  const fields = snapshot.fields.filter((f) =>
    filter === "all" ? true : filter === "lists" ? isList(f) : isProblem(f),
  );

  function download() {
    const blob = new Blob([JSON.stringify(snapshot, null, 2)], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    let host = "page";
    try {
      host = new URL(snapshot.url).hostname;
    } catch {
      /* keep "page" */
    }
    a.download = `form-snapshot-${host}-${snapshot.at.slice(0, 19).replace(/[:T]/g, "-")}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  return (
    <div className="flex flex-col gap-2">
      <div className="flex items-start justify-between gap-2">
        <p className="text-muted-foreground">
          {t("dev.summary", {
            fields: snapshot.fields.length,
            when: new Date(snapshot.at).toLocaleString(locale),
            trigger: t(snapshot.trigger === "autofill" ? "dev.triggerAutofill" : "dev.triggerManual"),
          })}
          {snapshot.probed && ` · ${t("dev.probed")}`}
          {snapshot.frames.length > 1 && ` · ${t("dev.frames", { count: snapshot.frames.length })}`}
        </p>
        <button onClick={download} className="shrink-0 rounded p-0.5 text-muted-foreground hover:bg-muted hover:text-foreground" aria-label={t("dev.download")} title={t("dev.download")}>
          <Download className="h-3.5 w-3.5" />
        </button>
      </div>
      {(warnings.lazyLists > 0 || warnings.failed > 0 || warnings.unclassified > 0) && (
        <ul className="list-inside list-disc text-amber-700 dark:text-amber-400">
          {warnings.lazyLists > 0 && <li>{t("dev.warnLazy", { count: warnings.lazyLists })}</li>}
          {warnings.failed > 0 && <li>{t("dev.warnFailed", { count: warnings.failed })}</li>}
          {warnings.unclassified > 0 && <li>{t("dev.warnUnclassified", { count: warnings.unclassified })}</li>}
        </ul>
      )}
      <div className="flex gap-1">
        {(["problems", "lists", "all"] as const).map((f) => (
          <button
            key={f}
            onClick={() => setFilter(f)}
            className={cn("rounded-full border px-2 py-0.5", filter === f ? "border-foreground bg-muted font-medium" : "border-border text-muted-foreground")}
          >
            {t(`dev.filter.${f}`)}
          </button>
        ))}
      </div>
      {fields.length === 0 && <p className="text-muted-foreground">{t("dev.nothingHere")}</p>}
      <div className="flex flex-col gap-1">
        {fields.map((field) => (
          <FieldRow key={`${field.frameUrl}#${field.index}`} field={field} t={t} />
        ))}
      </div>
      {snapshot.truncatedHtml > 0 && <p className="text-muted-foreground">{t("dev.truncated", { count: snapshot.truncatedHtml })}</p>}
    </div>
  );
}

function isList(f: SnapshotField): boolean {
  return Boolean(f.options?.length || f.probe || f.trace?.lists?.length || f.kind === "combobox" || f.kind === "select");
}

function isProblem(f: SnapshotField): boolean {
  const outcome = f.trace?.outcome;
  return outcome === "failed" || outcome === "unclassified" || listLooksPartial(f) || (f.required && !f.value);
}

const OUTCOME_STYLE: Record<string, string> = {
  filled: "bg-emerald-500/15 text-emerald-700 dark:text-emerald-400",
  failed: "bg-red-500/15 text-red-700 dark:text-red-400",
  "no-value": "bg-muted text-muted-foreground",
  unclassified: "bg-amber-500/15 text-amber-700 dark:text-amber-400",
  skipped: "bg-muted text-muted-foreground",
  untouched: "bg-muted text-muted-foreground",
};

function FieldRow({ field, t }: { field: SnapshotField; t: Translate }) {
  const outcome = field.trace?.outcome ?? "untouched";
  const lists: ListboxSeen[] = [...(field.trace?.lists ?? []), ...(field.probe ? [field.probe] : [])];
  const partial = listLooksPartial(field);
  return (
    <details className="rounded border border-border bg-background">
      <summary className="flex cursor-pointer items-center gap-1.5 px-2 py-1">
        <span className={cn("shrink-0 rounded px-1 py-px text-[10px] font-medium", OUTCOME_STYLE[outcome])}>{t(`dev.outcome.${outcome}`)}</span>
        {partial && <span className="shrink-0 rounded bg-amber-500/15 px-1 py-px text-[10px] font-medium text-amber-700 dark:text-amber-400">{t("dev.partialBadge")}</span>}
        <span className="min-w-0 truncate" title={field.label}>
          {field.label || <i className="text-muted-foreground">{t("dev.noLabel")}</i>}
          {field.required && <span className="text-destructive"> *</span>}
        </span>
        <span className="ml-auto shrink-0 text-muted-foreground">{field.kind}</span>
      </summary>
      <div className="flex flex-col gap-2 border-t border-border p-2">
        <FieldPreview field={field} t={t} />
        <dl className="grid grid-cols-[auto,1fr] gap-x-2 gap-y-0.5 break-all">
          <Row label={t("dev.value")} value={field.value || "—"} />
          <Row label={t("dev.detected")} value={field.detected ?? "—"} />
          {field.trace && (
            <Row
              label={t("dev.trace")}
              value={[
                field.trace.field && `${field.trace.field}`,
                field.trace.value !== undefined && `"${field.trace.value}"`,
                field.trace.before && `${t("dev.before")}: "${field.trace.before}"`,
                field.trace.ai && "AI",
                field.trace.note,
              ]
                .filter(Boolean)
                .join(" · ")}
            />
          )}
          <Row label="tag" value={[field.tag, field.type && `type=${field.type}`, field.role && `role=${field.role}`].filter(Boolean).join(" ")} />
          {field.name && <Row label="name" value={field.name} />}
          {field.id && <Row label="id" value={field.id} />}
          {field.autocomplete && <Row label="autocomplete" value={field.autocomplete} />}
          {field.placeholder && <Row label="placeholder" value={field.placeholder} />}
          {field.facadeOf && <Row label="facade" value={field.facadeOf} />}
          {!field.visible && <Row label={t("dev.visible")} value={t("dev.hidden")} />}
          {field.disabled && <Row label="disabled" value="true" />}
          <Row label={t("dev.box")} value={`${field.box.width}×${field.box.height}`} />
          {Object.entries(field.attrs).map(([k, v]) => (
            <Row key={k} label={k} value={v} />
          ))}
          {field.frameUrl && <Row label="frame" value={field.frameUrl} />}
        </dl>
        {lists.map((list, i) => (
          <ListDetails key={i} list={list} t={t} />
        ))}
        {field.options && field.options.length > 0 && (
          <details>
            <summary className="cursor-pointer font-medium">{t("dev.nativeOptions", { count: field.options.length })}</summary>
            <ol className="ml-4 mt-1 list-decimal">
              {field.options.map((o, i) => (
                <li key={i} className={cn(o.selected && "font-semibold", o.disabled && "text-muted-foreground line-through")}>
                  {o.text || <i>{t("dev.emptyOption")}</i>}
                  {o.value !== undefined && o.value !== o.text && <span className="text-muted-foreground"> [{o.value}]</span>}
                </li>
              ))}
            </ol>
          </details>
        )}
      </div>
    </details>
  );
}

function Row({ label, value }: { label: string; value: string }) {
  return (
    <>
      <dt className="text-muted-foreground">{label}</dt>
      <dd className="font-mono text-[11px]">{value}</dd>
    </>
  );
}

function ListDetails({ list, t }: { list: ListboxSeen; t: Translate }) {
  const facts = [
    t("dev.listRows", { rows: list.rows }),
    list.setSize !== null && t("dev.listDeclared", { total: list.setSize }),
    list.afterScroll && t("dev.listAfterScroll", { rows: list.afterScroll.rows, steps: list.afterScroll.steps }),
    list.scrollable && t("dev.listScrollable"),
    list.loading && t("dev.listLoading"),
  ].filter(Boolean);
  return (
    <details>
      <summary className="cursor-pointer">
        <span className="font-medium">{t(`dev.listHow.${list.how}`)}</span>
        {list.query && <span className="text-muted-foreground"> «{list.query}»</span>}
        <span className="text-muted-foreground"> — {facts.join(" · ")}</span>
      </summary>
      <ol className="ml-4 mt-1 list-decimal">
        {list.options.map((o, i) => (
          <li key={i}>{o}</li>
        ))}
      </ol>
    </details>
  );
}

/**
 * The field as the page drew it, from the snapshot's static, styled copy: a sandboxed frame with no
 * scripts and a CSP that blocks every request, so nothing from the page runs or loads here.
 */
function FieldPreview({ field, t }: { field: SnapshotField; t: Translate }) {
  if (!field.html) return <p className="text-muted-foreground">{t("dev.noPreview")}</p>;
  const doc =
    `<!doctype html><html><head><meta charset="utf-8">` +
    `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:">` +
    `<style>html,body{margin:0;padding:6px;background:#fff;color:#111;font-family:system-ui,sans-serif}</style></head>` +
    `<body>${field.html}</body></html>`;
  const height = Math.min(Math.max(field.box.height + 60, 70), 360);
  return (
    <iframe
      title={field.label || field.kind}
      sandbox=""
      srcDoc={doc}
      className="w-full resize-y rounded border border-border bg-white"
      style={{ height }}
    />
  );
}
