import { useCallback, useEffect, useState } from "react";
import { useT } from "@/i18n/react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CLOUD_KEYS, cloudLogin, cloudServer, cloudSession, cloudUrl, currentPlan, setCloudServer, signInToCloud, signOutOfCloud, switchPlan, usageQueue } from "@/features/cloud/usage";
import type { CloudSession, DeviceLogin } from "@/features/cloud/client";
import type { CloudPlan } from "@/features/cloud/plan";
import type { UsageEntry } from "@/features/cloud/usage-queue";

/** Settings → Filler account. */
export function CloudCard() {
  const t = useT();
  const [session, setSession] = useState<CloudSession | null>(null);
  const [login, setLogin] = useState<DeviceLogin | null>(null);
  const [usage, setUsage] = useState<{ waiting: number; refused: UsageEntry[] }>({ waiting: 0, refused: [] });
  const [error, setError] = useState("");
  const [address, setAddress] = useState<string | null>(null);

  const load = useCallback(async () => {
    setAddress(await cloudUrl());
    setSession(await cloudSession());
    setLogin(await cloudLogin());
    setUsage(await usageQueue.status());
  }, []);

  useEffect(() => {
    void load();
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && CLOUD_KEYS.some((key) => key in changes)) void load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [load]);

  const run = (work: () => Promise<void>) => {
    setError("");
    work().catch((err: unknown) => setError(err instanceof Error ? err.message : String(err)));
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle>{t("cloud.title")}</CardTitle>
      </CardHeader>
      <CardContent className="flex flex-col gap-2 text-sm">
        {session && <p>{session.email}</p>}
        {session && <Plan key={session.token} waiting={usage.waiting} />}
        {!session && login && <p>{t("cloud.waiting", { code: login.userCode })}</p>}
        {usage.waiting > 0 && <p className="text-muted-foreground">{t("cloud.unsent", { count: usage.waiting })}</p>}
        {usage.refused.map((e) => (
          <p key={e.id} className="text-xs text-destructive">
            {t("cloud.refused", { label: e.label, reason: e.refused?.message || e.refused?.code || "" })}
          </p>
        ))}
        {error && <p className="text-xs text-destructive">{error}</p>}
        {address ? (
          <div>
            <Button size="sm" variant="outline" onClick={() => run(session ? signOutOfCloud : signInToCloud)}>
              {t(session ? "cloud.signOut" : "cloud.signIn")}
            </Button>
          </div>
        ) : (
          <p className="text-muted-foreground">{t("cloud.noServer")}</p>
        )}
        <CloudServer />
      </CardContent>
    </Card>
  );
}

/** What is left, and the switch to one's own key and Drive. Nothing while the server doesn't answer. */
function Plan({ waiting }: { waiting: number }) {
  const t = useT();
  const [plan, setPlan] = useState<CloudPlan | null>(null);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  // Asked again once something was reported: that changes what is left.
  useEffect(() => {
    let gone = false;
    void currentPlan().then((answer) => !gone && "plan" in answer && setPlan(answer.plan));
    return () => void (gone = true);
  }, [waiting]);
  if (!plan) return null;

  const change = async () => {
    setBusy(true);
    setError("");
    const answer = await switchPlan(!plan.own);
    setBusy(false);
    setAsking(false);
    if ("plan" in answer) setPlan(answer.plan);
    else if (answer.problem === "refused") setError(answer.message);
    else if (answer.problem === "silent") setError(t("cloud.away"));
  };

  return (
    <>
      <p>{plan.own ? t("cloud.own") : plan.remaining !== null && t("cloud.left", { count: plan.remaining })}</p>
      {asking && <p>{t("cloud.boughtWait", { count: plan.bought })}</p>}
      {plan.canSwitch && (
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={busy} onClick={() => (!plan.own && plan.bought > 0 && !asking ? setAsking(true) : void change())}>
            {t(asking ? "cloud.switch" : plan.own ? "cloud.toPaid" : "cloud.toOwn")}
          </Button>
          {asking && (
            <Button size="sm" variant="ghost" disabled={busy} onClick={() => setAsking(false)}>
              {t("cloud.cancel")}
            </Button>
          )}
        </div>
      )}
      {error && <p className="text-xs text-destructive">{error}</p>}
    </>
  );
}

/** Folded away: the address comes with the extension, and nobody has to set it. */
function CloudServer() {
  const t = useT();
  const [server, setServer] = useState({ set: "", builtIn: "" });
  const [text, setText] = useState("");
  const [note, setNote] = useState<"" | "checking" | "saved" | "invalid" | "silent">("");
  useEffect(() => {
    void cloudServer().then((now) => {
      setServer(now);
      setText(now.set);
    });
  }, []);

  const save = async () => {
    setNote("checking");
    const problem = await setCloudServer(text);
    setNote(problem ?? "saved");
    if (problem) return;
    const now = await cloudServer();
    setServer(now);
    setText(now.set);
  };

  return (
    <details>
      <summary className="cursor-pointer text-xs text-muted-foreground">{t("cloud.server")}</summary>
      <form
        className="mt-2 flex flex-col gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void save();
        }}
      >
        <div className="flex gap-2">
          <Input aria-label={t("cloud.server")} value={text} placeholder={server.builtIn || "https://"} onChange={(e) => (setText(e.target.value), setNote(""))} />
          <Button type="submit" size="sm" variant="outline" disabled={note === "checking" || text.trim() === server.set}>
            {t("cloud.serverSave")}
          </Button>
        </div>
        <p className={`text-xs ${note === "invalid" || note === "silent" ? "text-destructive" : "text-muted-foreground"}`}>{note ? t(`cloud.server.${note}`) : server.builtIn && t("cloud.serverHint")}</p>
      </form>
    </details>
  );
}
