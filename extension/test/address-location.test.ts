import { describe, expect, it } from "vitest";
import { addressParts, formatLocation, locationShapeFor } from "@/lib/address";
import { autofillDocument } from "@/features/autofill/engine";
import { EMPTY_PROFILE, type Profile } from "@/types/profile";

const separate = { address: "Musterstraße 1", postalCode: "10115", city: "Berlin", country: "Germany" };

describe("addressParts", () => {
  it("keeps separate profile fields as they are", () => {
    expect(addressParts(separate)).toEqual({ street: "Musterstraße 1", postalCode: "10115", city: "Berlin", country: "Germany" });
  });

  it("takes city, postal code and country out of a one-line address when the profile has none", () => {
    expect(addressParts({ address: "Musterstraße 1, 10115 Berlin, Germany", postalCode: "", city: "", country: "" })).toEqual({
      street: "Musterstraße 1",
      postalCode: "10115",
      city: "Berlin",
      country: "Germany",
    });
  });

  it("the profile's own fields win over what the address line says", () => {
    expect(addressParts({ address: "Musterstraße 1, 10115 Berlin", postalCode: "", city: "Potsdam", country: "Germany" }).city).toBe("Potsdam");
  });
});

describe("locationShapeFor / formatLocation", () => {
  const parts = addressParts(separate);
  const fmt = (field: "address" | "city", label: string, placeholder = "", opts = {}) => formatLocation(parts, locationShapeFor(field, label, placeholder, opts));

  it("renders every shape a form asks for", () => {
    expect(fmt("city", "Ort")).toBe("Berlin");
    expect(fmt("city", "PLZ / Ort")).toBe("10115 Berlin");
    expect(fmt("city", "PLZ / Ort", "", { formHasPostalField: true })).toBe("Berlin");
    expect(fmt("city", "City, Country")).toBe("Berlin, Germany");
    expect(fmt("city", "Location", "e.g. London, United Kingdom")).toBe("Berlin, Germany");
    expect(fmt("city", "Location")).toBe("Berlin");
    expect(fmt("address", "Straße und Hausnummer")).toBe("Musterstraße 1");
    expect(fmt("address", "Address", "", { formHasCityField: true })).toBe("Musterstraße 1");
    expect(fmt("address", "Anschrift")).toBe("Musterstraße 1, 10115 Berlin, Germany");
  });
});

describe("autofill: location fields", () => {
  const profile: Profile = { ...EMPTY_PROFILE, firstName: "Ada", address: "Musterstraße 1, 10115 Berlin, Germany", country: "Germany" };

  it("a city field gets the city although the profile has it only inside the address line", async () => {
    document.body.innerHTML = `<form>
      <label>Straße und Hausnummer <input name="strasse" /></label>
      <label>PLZ <input name="plz" /></label>
      <label>Ort <input name="ort" /></label>
    </form>`;
    await autofillDocument(profile);
    expect((document.querySelector('[name="strasse"]') as HTMLInputElement).value).toBe("Musterstraße 1");
    expect((document.querySelector('[name="plz"]') as HTMLInputElement).value).toBe("10115");
    expect((document.querySelector('[name="ort"]') as HTMLInputElement).value).toBe("Berlin");
  });

  it("a lone address box gets the whole address; a 'PLZ / Ort' box gets both", async () => {
    document.body.innerHTML = `<form>
      <label>Anschrift <input name="anschrift" /></label>
    </form><form>
      <label>PLZ / Ort <input name="plzort" /></label>
    </form>`;
    await autofillDocument(profile);
    expect((document.querySelector('[name="anschrift"]') as HTMLInputElement).value).toBe("Musterstraße 1, 10115 Berlin, Germany");
    expect((document.querySelector('[name="plzort"]') as HTMLInputElement).value).toBe("10115 Berlin");
  });
});
