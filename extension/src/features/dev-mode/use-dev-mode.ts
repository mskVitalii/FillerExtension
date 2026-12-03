import { useEffect, useState } from "react";
import { getPreferences } from "@/features/storage/sync";

/** Settings → Developer mode, kept current when it's switched in another panel. */
export function useDevMode(): boolean {
  const [on, setOn] = useState(false);
  useEffect(() => {
    void getPreferences().then((prefs) => setOn(prefs.devMode));
    const onChanged = (changes: Record<string, chrome.storage.StorageChange>, area: string) => {
      const next = (changes.preferences?.newValue as { devMode?: boolean } | undefined)?.devMode;
      if (area === "sync" && next !== undefined) setOn(next);
    };
    chrome.storage.onChanged.addListener(onChanged);
    return () => chrome.storage.onChanged.removeListener(onChanged);
  }, []);
  return on;
}
