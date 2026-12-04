import { describe, expect, it } from "vitest";
import { autofillDocument } from "@/features/autofill/engine";
import { isSiteSearchOrAlertField } from "@/features/autofill/site-search";
import { testProfile } from "./fixtures";

describe("a site's own job search / job alert is never filled", () => {
  it("Adzuna: the posting page's search (Was? / Wo?) stays empty, the application form beside it is filled", async () => {
    document.body.innerHTML = `
      <form action="https://www.adzuna.de/search" method="GET">
        <label for="what">Was?</label><input type="text" name="q" id="what" placeholder="Job, Unternehmen, Branche">
        <label for="where">Wo?</label><input type="text" name="w" id="where" placeholder="Stadt, Region">
        <button type="submit">Jobs finden</button>
      </form>
      <form id="apply" method="POST" action="/apply">
        <label for="city">Wohnort</label><input id="city" name="city">
        <label for="email">E-Mail</label><input id="email" name="email" type="email">
        <input type="file" name="cv">
      </form>`;
    await autofillDocument(testProfile());
    expect((document.getElementById("what") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("where") as HTMLInputElement).value).toBe("");
    expect((document.getElementById("city") as HTMLInputElement).value).toBe("Berlin");
    expect((document.getElementById("email") as HTMLInputElement).value).toBe("ada@example.com");
  });

  it("a job-alert box (Job-Benachrichtigung) and a GET form of query boxes count as the site's", () => {
    document.body.innerHTML = `
      <form id="alert"><h3>Job-Benachrichtigung erstellen</h3><p>Geben Sie Ihre E-Mail-Adresse ein</p><input id="a" type="email" name="email"><button>Erstellen</button></form>
      <form id="s" method="get" action=""><input id="k" name="keywords"><input id="l" name="location"></form>`;
    expect(isSiteSearchOrAlertField(document.getElementById("a")!)).toBe(true);
    expect(isSiteSearchOrAlertField(document.getElementById("k")!)).toBe(true);
    expect(isSiteSearchOrAlertField(document.getElementById("l")!)).toBe(true);
  });

  it("an application step with a newsletter consent is still an application", () => {
    document.body.innerHTML = `
      <form method="post"><h2>Bewerbung</h2><input id="e" type="email" name="email"><input id="n" name="name"><label><input type="checkbox"> Newsletter abonnieren</label></form>`;
    expect(isSiteSearchOrAlertField(document.getElementById("e")!)).toBe(false);
  });
});
