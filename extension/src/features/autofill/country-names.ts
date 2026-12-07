/**
 * Other names of the same country, for picking it in a dropdown that spells it differently from the
 * answer: "Germany" on a German form is "Deutschland", "Russia" is listed as "Russian Federation", a
 * nationality question answered "Russian" offers country names. Built from `Intl.DisplayNames` (every
 * ISO region in the languages ATS forms come in), plus the official / long forms forms like to use and
 * the demonyms an answer may carry. Anything that isn't a country gets no variants.
 */

const LANGS = ["en", "de", "fr", "es", "it", "nl", "pl", "pt", "ru", "uk", "tr", "cs", "sv", "da"];

/** Long or official forms forms list instead of the short name. */
const EXTRA: Record<string, string[]> = {
  RU: ["Russian Federation", "Russische Föderation"],
  DE: ["Federal Republic of Germany", "Bundesrepublik Deutschland"],
  US: ["United States of America", "USA", "Vereinigte Staaten von Amerika"],
  GB: ["United Kingdom of Great Britain and Northern Ireland", "Great Britain", "UK", "Großbritannien"],
  KR: ["Republic of Korea", "Korea, Republic of"],
  KP: ["Democratic People's Republic of Korea"],
  IR: ["Iran, Islamic Republic of", "Islamic Republic of Iran"],
  MD: ["Republic of Moldova", "Moldova, Republic of"],
  VN: ["Viet Nam"],
  CZ: ["Czech Republic", "Tschechische Republik"],
  TR: ["Turkey", "Türkiye", "Türkei"],
  NL: ["The Netherlands", "Holland"],
  SY: ["Syrian Arab Republic"],
  VE: ["Venezuela, Bolivarian Republic of"],
  BO: ["Bolivia, Plurinational State of"],
  TZ: ["Tanzania, United Republic of"],
  LA: ["Lao People's Democratic Republic"],
  MK: ["Macedonia", "Republic of North Macedonia"],
  CI: ["Ivory Coast", "Côte d'Ivoire"],
};

/** Nationality adjectives → country (an answer "Russian" for a list of countries). */
const DEMONYMS: Record<string, string> = {
  russian: "RU", russisch: "RU", german: "DE", deutsch: "DE", deutsche: "DE", ukrainian: "UA", ukrainisch: "UA",
  belarusian: "BY", polish: "PL", polnisch: "PL", french: "FR", französisch: "FR", spanish: "ES", spanisch: "ES",
  italian: "IT", italienisch: "IT", american: "US", british: "GB", britisch: "GB", austrian: "AT", österreichisch: "AT",
  swiss: "CH", schweizerisch: "CH", dutch: "NL", niederländisch: "NL", turkish: "TR", türkisch: "TR", indian: "IN",
  indisch: "IN", chinese: "CN", chinesisch: "CN", kazakh: "KZ", kasachisch: "KZ", georgian: "GE", armenian: "AM",
  azerbaijani: "AZ", uzbek: "UZ", romanian: "RO", rumänisch: "RO", bulgarian: "BG", czech: "CZ", tschechisch: "CZ",
  portuguese: "PT", brazilian: "BR", canadian: "CA", greek: "GR", griechisch: "GR", hungarian: "HU", ungarisch: "HU",
  serbian: "RS", croatian: "HR", swedish: "SE", norwegian: "NO", danish: "DK", finnish: "FI", irish: "IE",
  belgian: "BE", israeli: "IL", iranian: "IR", syrian: "SY", egyptian: "EG", nigerian: "NG", pakistani: "PK",
  vietnamese: "VN", japanese: "JP", korean: "KR", mexican: "MX", argentinian: "AR", moldovan: "MD", lithuanian: "LT",
  latvian: "LV", estonian: "EE", slovak: "SK", slovenian: "SI", australian: "AU",
};

const norm = (s: string) =>
  s
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[̀-ͯ]/g, "")
    .replace(/[^\p{L}\p{N}]+/gu, " ")
    .trim();

/** Codes that are no country today (deprecated, reserved, groupings): their names would shadow the real one ("DD" is also "Deutschland"). */
const NOT_A_COUNTRY = /^(DD|SU|YU|CS|ZR|TP|BU|FX|NT|YD|VD|AN|QO|QU|EU|EZ|UN|ZZ|AA|Q[M-Z]|X[A-Z])$/;

let byName: Map<string, string> | null = null;
let namesOf: Map<string, string[]> | null = null;

/** Every region's names in every language of `LANGS`, indexed both ways — built once, on first use. */
function index(): { byName: Map<string, string>; namesOf: Map<string, string[]> } {
  if (byName && namesOf) return { byName, namesOf };
  byName = new Map();
  namesOf = new Map();
  const displays = LANGS.flatMap((l) => {
    try {
      return [new Intl.DisplayNames([l], { type: "region", fallback: "none" })];
    } catch {
      return [];
    }
  });
  const A = "A".charCodeAt(0);
  for (let i = 0; i < 26; i++) {
    for (let j = 0; j < 26; j++) {
      const code = String.fromCharCode(A + i, A + j);
      if (NOT_A_COUNTRY.test(code)) continue;
      const names = new Set<string>();
      for (const d of displays) {
        let name: string | undefined;
        try {
          name = d.of(code);
        } catch {
          name = undefined;
        }
        if (name && name !== code) names.add(name);
      }
      if (!names.size) continue;
      for (const extra of EXTRA[code] ?? []) names.add(extra);
      namesOf.set(code, [...names]);
      for (const n of names) if (!byName.has(norm(n))) byName.set(norm(n), code);
    }
  }
  return { byName, namesOf };
}

/** The ISO code of a country named (in any of `LANGS`) or described by its demonym in `text`. */
export function countryCode(text: string): string | null {
  const n = norm(text);
  if (!n || n.length > 60) return null;
  const demonym = DEMONYMS[n];
  if (demonym) return demonym;
  try {
    return index().byName.get(n) ?? null;
  } catch {
    return null;
  }
}

/**
 * `answer` first, then the other names of the country it names (English first, then the page's
 * likely languages), without repeats. Just `[answer]` when it names no country.
 */
export function nameVariants(answer: string): string[] {
  const code = countryCode(answer);
  if (!code) return [answer];
  const names = index().namesOf.get(code) ?? [];
  const seen = new Set([norm(answer)]);
  const out = [answer];
  for (const n of names) {
    if (seen.has(norm(n))) continue;
    seen.add(norm(n));
    out.push(n);
  }
  return out;
}

/** ISO 3166 alpha-3 codes forms use as option values or labels ("DEU"), for the countries applicants mostly name. */
const ALPHA3: Record<string, string> = {
  DEU: "DE", AUT: "AT", CHE: "CH", FRA: "FR", GBR: "GB", USA: "US", RUS: "RU", UKR: "UA", BLR: "BY", POL: "PL",
  NLD: "NL", BEL: "BE", LUX: "LU", ITA: "IT", ESP: "ES", PRT: "PT", CZE: "CZ", SVK: "SK", HUN: "HU", ROU: "RO",
  BGR: "BG", GRC: "GR", TUR: "TR", SWE: "SE", NOR: "NO", DNK: "DK", FIN: "FI", IRL: "IE", KAZ: "KZ", GEO: "GE",
  ARM: "AM", AZE: "AZ", UZB: "UZ", IND: "IN", CHN: "CN", CAN: "CA", AUS: "AU", ISR: "IL", SRB: "RS", HRV: "HR",
  SVN: "SI", LTU: "LT", LVA: "LV", EST: "EE", MDA: "MD", BRA: "BR", MEX: "MX", JPN: "JP", KOR: "KR",
};

/** Codes that are also everyday words an option may consist of ("IN", "IT", "NO", "AT"…): never read as a code. */
const AMBIGUOUS_CODE = /^(IN|IT|NO|AT|BE|DO|IS|ME|MY|TO|AM|AS|AN|OR|ON|SO|US|GO|HE|HI|LA|MA|PA)$/;

/** The country one option (or answer) names: by any name or demonym, by its ISO code, or under
 * decorations — "Germany (+49)", "🇩🇪 Deutschland +49", "DE - Germany", "Germany | DE". */
export function countryOf(text: string, allowCode = true): string | null {
  // A flag emoji is the country's code in regional-indicator letters (🇩🇪 = D E).
  const flag = text.match(/([\u{1F1E6}-\u{1F1FF}])([\u{1F1E6}-\u{1F1FF}])/u);
  const raw = text.replace(/[\u{1F1E6}-\u{1F1FF}]/gu, "").trim();
  if (!raw && !flag) return null;
  const direct = raw ? countryCode(raw) : null;
  if (direct) return direct;
  const code = raw.toUpperCase();
  if (allowCode && /^[A-Z]{2}$/.test(code) && !AMBIGUOUS_CODE.test(code)) return index().namesOf.has(code) ? code : null;
  if (allowCode && /^[A-Z]{3}$/.test(code) && ALPHA3[code]) return ALPHA3[code];
  const stripped = raw.replace(/\([^)]*\)|\[[^\]]*\]|\+\s?\d{1,4}\b|\b00\d{1,4}\b/g, " ").replace(/\s+/g, " ").trim();
  if (stripped && stripped !== raw) {
    const hit = countryCode(stripped);
    if (hit) return hit;
  }
  const parts = stripped.split(/\s+[-–—|/,]\s+|\s*[|/,]\s*/).map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1) {
    for (const p of parts) {
      const hit = countryOf(p, allowCode && /^[A-Z]{2,3}$/.test(p));
      if (hit) return hit;
    }
  }
  if (flag) {
    const code = [flag[1], flag[2]].map((c) => String.fromCharCode(c.codePointAt(0)! - 0x1f1e6 + 65)).join("");
    if (index().namesOf.has(code)) return code;
  }
  return null;
}

/**
 * The index of the option naming the same country as `wanted` ("Germany" → "Deutschland", "DE",
 * "DEU", "Germany (+49)", "Bundesrepublik Deutschland"), or -1 when `wanted` names no country or no
 * option names it. `values` (a native select's option values) are tried after the texts.
 */
export function countryOptionIndex(texts: string[], wanted: string, values: string[] = []): number {
  let want: string | null;
  try {
    want = countryOf(wanted);
  } catch {
    return -1;
  }
  if (!want) return -1;
  try {
    const i = texts.findIndex((t) => countryOf(t) === want);
    if (i >= 0) return i;
    return values.findIndex((v) => countryOf(v) === want);
  } catch {
    return -1;
  }
}
