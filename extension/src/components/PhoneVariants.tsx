import { useEffect, useState } from "react";
import type { PhoneVariant } from "@/lib/phone";
import { useI18n } from "@/i18n/react";

/**
 * The phone number as every form may ask for it — `+49 174 5624691`, `49 174 5624691`,
 * `0174 5624691`, and `174 5624691` beside a separate `+49` box — shown under the Phone field as
 * it's typed, so the user sees what autofill will put where. Click one to copy it.
 */
export function PhoneVariants({ phone, country }: { phone: string; country: string }) {
  const { t } = useI18n();
  const [variants, setVariants] = useState<{ code: string; list: PhoneVariant[] } | null>(null);

  useEffect(() => {
    let live = true;
    if (!phone.trim()) {
      setVariants(null);
      return;
    }
    // libphonenumber-js loads only once a number is there.
    void import("@/lib/phone").then(({ resolvePhone, phoneVariants }) => {
      if (!live) return;
      const resolved = resolvePhone(phone, country);
      setVariants(resolved ? { code: `+${resolved.callingCode}`, list: phoneVariants(resolved) } : null);
    });
    return () => {
      live = false;
    };
  }, [phone, country]);

  if (!phone.trim()) return null;
  if (!variants) return <p className="text-[11px] text-destructive">{t("settings.phoneUnparsed")}</p>;
  return (
    <ul className="grid grid-cols-2 gap-1 text-[11px]">
      {variants.list.map((v) => (
        <li key={v.kind}>
          <button
            type="button"
            className="w-full rounded border border-border px-1.5 py-0.5 text-left hover:bg-muted"
            title={t("settings.phoneVariantCopy")}
            onClick={() => void navigator.clipboard.writeText(v.value).catch(() => undefined)}
          >
            <span className="block text-muted-foreground">{t(`settings.phoneVariant.${v.kind}`)}</span>
            <span className="font-mono">
              {v.kind === "local" ? (
                <>
                  <span className="text-muted-foreground">[{variants.code}] </span>
                  {v.value}
                </>
              ) : (
                v.value
              )}
            </span>
          </button>
        </li>
      ))}
    </ul>
  );
}
