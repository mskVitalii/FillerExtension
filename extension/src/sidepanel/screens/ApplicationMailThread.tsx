import { useState } from "react";
import { useI18n, useT } from "@/i18n/react";
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronRight, ExternalLink, Mail } from "lucide-react";
import { cn } from "@/lib/utils";
import type { ApplicationMail, ApplicationMailTag } from "@/types/application";

const TAG_CLASS: Record<ApplicationMailTag, string> = {
  confirmation: "bg-muted text-muted-foreground",
  code: "bg-muted text-muted-foreground",
  rejection: "bg-destructive/10 text-destructive",
  interview: "bg-green-500/10 text-green-700 dark:text-green-400",
};

const TAGS = Object.keys(TAG_CLASS) as ApplicationMailTag[];
const PREVIEW = 300;

/** A reply's tag as a chip; nothing for untagged mail or an unknown value. */
function TagChip({ tag }: { tag: ApplicationMail["tag"] }) {
  const t = useT();
  if (!tag || !TAGS.includes(tag)) return null;
  return <span className={cn("rounded px-1.5 py-0.5 text-[10px] font-medium", TAG_CLASS[tag])}>{t(`mailTag.${tag}`)}</span>;
}

function MailItem({ mail }: { mail: ApplicationMail }) {
  const { t, locale } = useI18n();
  const [full, setFull] = useState(false);
  const text = typeof mail.text === "string" ? mail.text : "";
  const long = text.length > PREVIEW;
  const out = mail.direction === "out";
  return (
    <li className={cn("rounded-md border border-border p-2", out ? "ml-4 bg-primary/5" : "mr-4")}>
      <div className="flex flex-wrap items-center gap-1.5 text-[11px] text-muted-foreground">
        {out ? <ArrowUpRight className="h-3 w-3" /> : <ArrowDownLeft className="h-3 w-3" />}
        <TagChip tag={mail.tag} />
        <span className="min-w-0 truncate">{out ? t("apps.mailTo", { to: mail.to ?? "" }) : t("apps.mailFrom", { from: mail.from })}</span>
        <span className="ml-auto shrink-0">{new Date(mail.at).toLocaleString(locale, { dateStyle: "short", timeStyle: "short" })}</span>
        {mail.link && (
          <a href={mail.link} target="_blank" rel="noreferrer" className="hover:text-foreground" aria-label={t("apps.mailOpen")}>
            <ExternalLink className="h-3 w-3" />
          </a>
        )}
      </div>
      {mail.subject && <p className="mt-1 text-xs font-medium">{mail.subject}</p>}
      <p className="mt-0.5 whitespace-pre-wrap break-words text-xs">{text ? (full || !long ? text : `${text.slice(0, PREVIEW).trimEnd()}…`) : t("apps.mailNoText")}</p>
      {long && (
        <button type="button" className="mt-0.5 text-[11px] underline" onClick={() => setFull((v) => !v)}>
          {full ? t("apps.mailLess") : t("apps.mailMore")}
        </button>
      )}
    </li>
  );
}

/**
 * An application's email correspondence (`Application.correspondence`, written by the FillerAgent
 * desktop app): collapsed to a one-line toggle, oldest first when open.
 */
export function ApplicationMailThread({ mails }: { mails: ApplicationMail[] | undefined }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const list = Array.isArray(mails) ? mails.filter((m) => m && typeof m.id === "string" && typeof m.at === "string") : [];
  if (list.length === 0) return null;
  const sorted = [...list].sort((a, b) => a.at.localeCompare(b.at));
  const latestTag = [...sorted].reverse().find((m) => m.tag)?.tag;
  return (
    <div className="flex flex-col gap-1.5">
      <button type="button" className="flex items-center gap-1.5 self-start text-xs text-muted-foreground hover:text-foreground" onClick={() => setOpen((v) => !v)} aria-expanded={open}>
        {open ? <ChevronDown className="h-3.5 w-3.5" /> : <ChevronRight className="h-3.5 w-3.5" />}
        <Mail className="h-3.5 w-3.5" />
        {t("apps.correspondence", { count: sorted.length })}
        {!open && <TagChip tag={latestTag} />}
      </button>
      {open && (
        <ol className="flex flex-col gap-1.5">
          {sorted.map((m) => (
            <MailItem key={m.id} mail={m} />
          ))}
        </ol>
      )}
    </div>
  );
}
