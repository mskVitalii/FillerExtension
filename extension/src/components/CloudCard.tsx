import { useCallback, useEffect, useState } from "react";
import { useT } from "@/i18n/react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { CLOUD_KEYS, cloudLogin, cloudSession, cloudUrl, signInToCloud, signOutOfCloud, usageQueue } from "@/features/cloud/usage";
import type { CloudSession, DeviceLogin } from "@/features/cloud/client";
import type { UsageEntry } from "@/features/cloud/usage-queue";

/** Settings → Filler account. Not there at all until this build has a server. */
export function CloudCard() {
  const t = useT();
  const [session, setSession] = useState<CloudSession | null>(null);
  const [login, setLogin] = useState<DeviceLogin | null>(null);
  const [usage, setUsage] = useState<{ waiting: number; refused: UsageEntry[] }>({ waiting: 0, refused: [] });
  const [error, setError] = useState("");

  const load = useCallback(async () => {
    setSession(await cloudSession());
    setLogin(await cloudLogin());
    setUsage(await usageQueue.status());
  }, []);

  useEffect(() => {
    if (!cloudUrl()) return;
    void load();
    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area === "local" && CLOUD_KEYS.some((key) => key in changes)) void load();
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, [load]);

  if (!cloudUrl()) return null;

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
        {!session && login && <p>{t("cloud.waiting", { code: login.userCode })}</p>}
        {usage.waiting > 0 && <p className="text-muted-foreground">{t("cloud.unsent", { count: usage.waiting })}</p>}
        {usage.refused.map((e) => (
          <p key={e.id} className="text-xs text-destructive">
            {t("cloud.refused", { label: e.label, reason: e.refused?.message || e.refused?.code || "" })}
          </p>
        ))}
        {error && <p className="text-xs text-destructive">{error}</p>}
        <div>
          <Button size="sm" variant="outline" onClick={() => run(session ? signOutOfCloud : signInToCloud)}>
            {t(session ? "cloud.signOut" : "cloud.signIn")}
          </Button>
        </div>
      </CardContent>
    </Card>
  );
}
