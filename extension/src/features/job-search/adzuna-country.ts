import { countryNameToIso2 } from "@/lib/country-codes";
import { REMOTE_WORDS } from "./jobsuche-provider";
import { countryNamed, TAVILY_CITIES, tavilyCountry } from "./tavily-provider";

/**
 * Adzuna's markets: the `{country}` path segment of its search endpoint, as
 * listed in its own API spec (developer.adzuna.com/swagger/spec/test2.json,
 * the `country` enum) — ISO-3166 alpha-2, which `countryNameToIso2`
 * (`lib/country-codes.ts`) already resolves country names to. Russia used to
 * be one and isn't any more. Asking for an unsupported one fails with a 400.
 */
const ADZUNA_SUPPORTED_CODES = new Set([
  "AT",
  "AU",
  "BE",
  "BR",
  "CA",
  "CH",
  "DE",
  "ES",
  "FR",
  "GB",
  "IN",
  "IT",
  "MX",
  "NL",
  "NZ",
  "PL",
  "SG",
  "US",
  "ZA",
]);

/** The markets by name, for the "no jobs there" warning. */
export const ADZUNA_MARKETS =
  "Australia, Austria, Belgium, Brazil, Canada, France, Germany, India, Italy, Mexico, the Netherlands, New Zealand, Poland, Singapore, South Africa, Spain, Switzerland, the UK and the US";

export interface AdzunaLocation {
  /** The `{country}` path segment ("de"); "" when the place is in a country Adzuna doesn't cover. */
  country: string;
  /** Adzuna's `where`: the city/region alone; "" for the whole country. */
  where: string;
  /** The place as the user typed it, when `country` is "" (for the warning). */
  unsupported?: string;
}

/** A place's ISO2 country: "Deutschland" → DE, and a big city from the search tables ("London" → GB). */
function placeCountry(place: string): string {
  const named = countryNamed(place) || countryNameToIso2(place);
  if (named) return (countryNameToIso2(named) ?? named).toUpperCase();
  const german = tavilyCountry(place);
  if (german) return countryNameToIso2(german)?.toUpperCase() ?? "";
  const lower = place.toLowerCase();
  for (const [country, cities] of Object.entries(TAVILY_CITIES)) {
    if (cities.some((city) => city.toLowerCase() === lower)) return countryNameToIso2(country)?.toUpperCase() ?? "";
  }
  return "";
}

/**
 * Where an Adzuna search runs. Adzuna's country is the endpoint, not a place:
 * on `/jobs/de/` a `where=Germany` matches no place at all and returns zero
 * postings (checked against the live API: 0 vs 474 for "Backend Engineer").
 * So a country named in "where" ("Germany", "Berlin, Germany") picks the
 * endpoint and is dropped from `where`, as is "Remote". The country comes
 * from the place first and the profile only when the place names none.
 */
export function adzunaLocation(where: string, profileCountry = ""): AdzunaLocation {
  let named = "";
  const places: string[] = [];
  for (const raw of where.split(/[,;/|]+/u)) {
    const part = raw.replace(REMOTE_WORDS, " ").replace(/\s+/gu, " ").trim();
    if (!part) continue;
    const country = countryNamed(part) || countryNameToIso2(part) ? placeCountry(part) : "";
    if (country) named ||= country;
    else places.push(part);
  }
  const place = places[0] ?? "";
  const fromPlace = named || (place ? placeCountry(place) : "");
  const iso2 = fromPlace || countryNameToIso2(profileCountry)?.toUpperCase() || "";
  if (!iso2) return { country: "us", where: place };
  if (!ADZUNA_SUPPORTED_CODES.has(iso2)) return { country: "", where: place, unsupported: where.trim() || profileCountry };
  return { country: iso2.toLowerCase(), where: place };
}
