import type { Profile } from "@/types/profile";
import { countryNameToIso2 } from "./country-codes";

/**
 * The applicant's address split into its parts, whichever way the profile holds it: separate
 * Street / Postal code / City / Country fields, or everything typed into Address
 * ("Musterstraße 1, 10115 Berlin, Germany"). A part the profile leaves empty is taken from the
 * Address line when it carries it, so a form asking for the city still gets one.
 */
export interface AddressParts {
  street: string;
  postalCode: string;
  city: string;
  country: string;
}

/** "10115 Berlin", "1010 Wien", "8001 Zürich", "1012 AB Amsterdam" — postal code first (most of Europe). */
const CODE_FIRST_RE = /^(\d{4,5}(?:\s?[A-Z]{2})?)\s+(\p{L}[\p{L}\s.'-]*)$/u;
/** "Berlin 10115", "London SW1A 1AA", "Austin, TX 78701" — postal code last. */
const CODE_LAST_RE = /^(\p{L}[\p{L}\s.'-]*?)\s+((?:[A-Z]{2}\s+)?\d{4,5}(?:-\d{4})?|[A-Z]{1,2}\d[A-Z\d]?\s?\d[A-Z]{2})$/u;

export function addressParts(profile: Partial<Pick<Profile, "address" | "postalCode" | "city" | "country">>): AddressParts {
  const own = {
    street: (profile.address ?? "").trim(),
    postalCode: (profile.postalCode ?? "").trim(),
    city: (profile.city ?? "").trim(),
    country: (profile.country ?? "").trim(),
  };
  const segments = own.street.split(/\s*[,\n;]\s*/).map((s) => s.trim()).filter(Boolean);
  if (segments.length < 2) return own;

  let { postalCode, city, country } = own;
  const rest: string[] = [];
  for (const [i, seg] of segments.entries()) {
    if (i === 0) {
      rest.push(seg);
      continue;
    }
    const first = seg.match(CODE_FIRST_RE);
    const last = first ? null : seg.match(CODE_LAST_RE);
    if (first || last) {
      postalCode ||= (first ? first[1] : last![2]).trim();
      city ||= (first ? first[2] : last![1]).trim();
      continue;
    }
    if (countryNameToIso2(seg)) {
      country ||= seg;
      continue;
    }
    // "Berlin" on its own after the street, with the postal code elsewhere.
    if (!city && i === segments.length - 1 && /^\p{L}[\p{L}\s.'-]*$/u.test(seg)) {
      city = seg;
      continue;
    }
    rest.push(seg);
  }
  return { street: rest.join(", "), postalCode, city, country };
}

/** The shapes a location/address field asks for. */
export type LocationShape = "street" | "city" | "postalCity" | "cityCountry" | "full";

export function formatLocation(parts: AddressParts, shape: LocationShape): string {
  const postalCity = [parts.postalCode, parts.city].filter(Boolean).join(" ");
  switch (shape) {
    case "street":
      return parts.street;
    case "city":
      return parts.city;
    case "postalCity":
      return postalCity || parts.city;
    case "cityCountry":
      return [parts.city, parts.country].filter(Boolean).join(", ");
    case "full":
      return [parts.street, postalCity, parts.country].filter(Boolean).join(", ");
  }
}

const POSTAL_RE = /\bplz\b|postleitzahl|postal|\bzip\b|post\s?code/i;
const CITY_RE = /\bort\b|wohnort|\bcity\b|\btown\b|stadt|ville|ciudad|citt[aà]/i;
const COUNTRY_RE = /\bcountry\b|\bland\b|\bpays\b|\bpa[ií]s\b|\bstaat\b/i;
const STREET_RE = /stra(?:ß|ss)e|street|hausnummer|house\s*number|address\s*line\s*1|\bline\s*1\b/i;
const LOCATION_RE = /\blocation\b|\bstandort\b|where (?:are you|do you) (?:based|located|live)|wo (?:wohnst|lebst) du|wo wohnen sie|aufenthaltsort/i;
/** "e.g. Berlin, Germany" — a sample with a comma asks for city and country. */
const CITY_COUNTRY_SAMPLE_RE = /\p{L}{3,},\s*\p{L}{2,}/u;

/**
 * Which shape a field filled from the profile's location wants, from its label and placeholder:
 * "PLZ / Ort" → `10115 Berlin`, "City, Country" or a bare "Location" → `Berlin, Germany`,
 * "Anschrift" / "Full address" (with no separate city field on the form) → everything,
 * "Straße und Hausnummer" → the street only.
 */
export function locationShapeFor(
  field: "address" | "city",
  text: string,
  placeholder: string,
  opts: { formHasCityField?: boolean; formHasPostalField?: boolean; formHasCountryField?: boolean } = {},
): LocationShape {
  if (field === "city") {
    // "PLZ / Ort" in one box — unless the form has a PLZ box of its own beside it.
    if (POSTAL_RE.test(text) && CITY_RE.test(text) && !opts.formHasPostalField) return "postalCity";
    if (COUNTRY_RE.test(text) && (CITY_RE.test(text) || LOCATION_RE.test(text)) && !opts.formHasCountryField) return "cityCountry";
    // "e.g. Berlin, Germany", "City, Country" as the placeholder.
    if (CITY_COUNTRY_SAMPLE_RE.test(placeholder) && !opts.formHasCountryField) return "cityCountry";
    return "city";
  }
  if (STREET_RE.test(text) && !CITY_RE.test(text) && !POSTAL_RE.test(text)) return "street";
  if (opts.formHasCityField) return "street";
  // "Anschrift", "Full address", or any lone "Address" box with nowhere else on the form for the
  // city: the whole address.
  return "full";
}
