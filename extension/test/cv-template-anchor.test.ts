import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { strFromU8, strToU8, unzipSync, zipSync } from "fflate";
import { anchorsOf, createAnchor, locateAnchor, valueOrOriginal, withAnchors } from "@/features/cv-template/anchor";
import { docxAnchorNames, docxPassages, editDocxText, fillDocx, readDocxText, replaceDocxPassages } from "@/features/cv-template/docx";
import { fillLatexAnchors, latexAnchorNames, mainSource, readLatexProject } from "@/features/cv-template/latex";
import { checkPdfAnchor, fillPdf, pdfStreamText } from "@/features/cv-template/pdf";
import { templateForCv } from "@/features/cv-template/repository";
import type { CvVariable } from "@/types/cv-template";
import type { CvMeta } from "@/types/profile";

const fixture = (name: string) => new Uint8Array(fs.readFileSync(path.resolve(__dirname, "pdf-fixtures", name)));
const variable = (name: string, anchor: CvVariable["anchor"], extra: Partial<CvVariable> = {}): CvVariable => ({ name, description: "", options: [], mode: "free", anchor, ...extra });

const CV = "Jane Doe\nBerlin, Germany\nSoftware Engineer, Acme GmbH, Berlin\nGoogle Cloud, Go, Docker";

describe("anchors", () => {
  it("tells two occurrences apart by the passage around them", () => {
    const home = createAnchor(CV, "Berlin", "Jane Doe Berlin, Germany")!;
    const work = createAnchor(CV, "Berlin", "Acme GmbH, Berlin")!;
    expect(locateAnchor(CV, home)!.start).toBe(CV.indexOf("Berlin"));
    expect(locateAnchor(CV, work)!.start).toBe(CV.lastIndexOf("Berlin"));
  });

  it("prefers a whole word", () => {
    expect(locateAnchor(CV, { text: "Go", before: "", after: "" })!.start).toBe(CV.indexOf("Go, Docker"));
  });

  it("is null for text the CV doesn't have", () => {
    expect(createAnchor(CV, "Munich")).toBeNull();
  });

  it("finds a quote however the reader spaced and dashed the text", () => {
    const anchor = createAnchor("Go – Docker,  Kafka", "Go - Docker, Kafka")!;
    expect(anchor.text).toBe("Go – Docker,  Kafka");
    expect(locateAnchor("Go—Docker,Kafka", anchor)).toEqual({ start: 0, end: 15 });
  });

  it("shows as a placeholder in the template, unless switched off", () => {
    const anchor = createAnchor(CV, "Software Engineer")!;
    expect(withAnchors(CV, [variable("job_position", anchor)])).toContain("{{job_position}}, Acme");
    expect(withAnchors(CV, [variable("job_position", anchor, { off: true })])).toBe(CV);
    const cv = { id: "1", fileName: "cv.pdf", mimeType: "application/pdf", text: CV } as CvMeta;
    const template = templateForCv(cv, { "1": { format: "pdf", content: "", updatedAt: "", variables: [variable("job_position", anchor)] } });
    expect(template.variables[0].anchor).toEqual(anchor);
    expect(template.content).toContain("{{job_position}}");
  });

  it("fills every place of one variable, next to a typed placeholder too", () => {
    const work = createAnchor(CV, "Berlin", "Acme GmbH, Berlin")!;
    const home = createAnchor(CV, "Berlin", "Jane Doe Berlin, Germany")!;
    const both = [variable("city", home, { also: [work] })];
    expect(withAnchors(CV, both)).toBe(CV.split("Berlin").join("{{city}}"));
    expect(withAnchors(CV, both, { keys: true })).toContain("Acme GmbH, {{city#2}}");
    const file = docx(`<w:p>${run("{{city}}, Germany")}</w:p><w:p>${run("Acme, remote")}</w:p>`);
    const typed = [variable("city", undefined, { also: [createAnchor(readDocxText(file), "remote")!] })];
    expect(readDocxText(fillDocx(file, { city: "Munich" }, anchorsOf(typed)))).toBe("Munich, Germany\nAcme, Munich");
    expect(anchorsOf([{ ...typed[0], off: true }])).toEqual({});
  });

  it("an optional variable takes its text away, line and all; the CV's own text stays as it was typed", () => {
    const tab = "<w:r><w:tab/></w:r>";
    const file = docx(`<w:p>${run("Jane")}</w:p><w:p>${run("Born:", true)}${tab}${run("26.11.2001")}</w:p><w:p>${run("Acme, remote, Berlin")}</w:p>`);
    const text = readDocxText(file);
    const born = variable("birth_date", createAnchor(text, "Born: 26.11.2001")!, { mode: "choice", options: ["Born: 26.11.2001"], optional: true });
    const place = variable("place", createAnchor(text, ", remote")!, { optional: true });
    const fill = (values: Record<string, string>) => readDocxText(fillDocx(file, values, anchorsOf([born, place])));
    expect(valueOrOriginal(born, "")).toBe("");
    expect(fill({ birth_date: "", place: "" })).toBe("Jane\nAcme, Berlin");
    expect(fill({ birth_date: "Born: 26.11.2001" })).toBe(text);
  });

  it("fills a variable's further places in a PDF and in LaTeX", async () => {
    const pdf = fixture("chrome-placeholders.pdf");
    const also = [{ text: "Docker", before: "", after: "" }, { text: "Kubernetes", before: "", after: "" }];
    const { bytes } = await fillPdf(pdf, { x: "Go" }, { anchors: anchorsOf([variable("x", undefined, { also })]) });
    const text = (await pdfStreamText(bytes)).join("");
    expect(text).not.toMatch(/Docker|Kubernetes/);
    const project = await readLatexProject(new File(["\\documentclass{article}\\begin{document}Go and Rust\\end{document}"], "cv.tex"));
    const filled = fillLatexAnchors(project, { x: "C_1" }, anchorsOf([variable("x", { text: "Go", before: "", after: "" }, { also: [{ text: "Rust", before: "", after: "" }] })]));
    expect(mainSource(filled)).toContain("C\\_1 and C\\_1");
  });

  it("never leaves a hole, and shortens a list to its place", () => {
    const anchor = { text: "Go, Docker", before: "", after: "" };
    expect(valueOrOriginal({ anchor }, " ")).toBe("Go, Docker");
    expect(valueOrOriginal({ anchor, maxLength: 12 }, "Kafka, Go, Terraform")).toBe("Kafka, Go");
    expect(valueOrOriginal({ anchor, maxLength: 12 }, "Principal Platform Engineer")).toBe("Go, Docker");
  });
});

const W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
const run = (text: string, bold = false) => `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
const docx = (body: string) => zipSync({ "word/document.xml": strToU8(`<w:document ${W}><w:body>${body}</w:body></w:document>`) });

describe("Word", () => {
  const file = docx(`<w:p>${run("Ber")}${run("lin", true)}${run(", Germany")}</w:p><w:p>${run("Acme, Berlin")}</w:p>`);
  const anchors = { city: createAnchor(readDocxText(file), "Berlin", "Berlin, Germany")! };

  it("replaces the quote across runs, only where it was quoted", () => {
    expect(readDocxText(fillDocx(file, { city: "Munich" }, anchors))).toBe("Munich, Germany\nAcme, Berlin");
  });

  it("keeps the CV's text without a value", () => {
    expect(readDocxText(fillDocx(file, { city: "" }, anchors))).toBe("Berlin, Germany\nAcme, Berlin");
  });

  it("can't fill a quote over two paragraphs", () => {
    expect(docxAnchorNames(file, { ...anchors, both: { text: "Germany\nAcme", before: "", after: "" } })).toEqual(["city"]);
  });

  it("replaces passages and keeps each formatting on its own words", () => {
    const source = docx(`<w:p>${run("Built ")}${run("search", true)}</w:p><w:p>${run("2021")}</w:p><w:p>${run("Lead")}<w:r><w:tab/></w:r>${run("Berlin")}</w:p>`);
    expect(docxPassages(source)).toEqual(["<1>Built </1><2>search</2>", "<1>Lead</1><2>Berlin</2>"]);
    const { bytes, kept } = replaceDocxPassages(source, new Map([["<1>Built </1><2>search</2>", "<1>Baute die </1><2>Suche</2>"], ["<1>Lead</1><2>Berlin</2>", "Leitung Berlin"]]));
    expect(readDocxText(bytes)).toBe("Baute die Suche\n2021\nLead\tBerlin");
    expect(kept).toEqual(["<1>Lead</1><2>Berlin</2>"]);
  });
});

describe("PDF", () => {
  it.each(["chrome-placeholders.pdf", "latex-placeholders.pdf"])("replaces a quote in place and leaves the rest (%s)", async (name) => {
    const file = fixture(name);
    const anchor = { text: "Docker, Kubernetes, PostgreSQL", before: "", after: "" };
    expect(await checkPdfAnchor(file, anchor)).toBe("ok");
    const out = await fillPdf(file, { keywords: "PostgreSQL, Docker", main_language: "Go" }, { anchors: { keywords: anchor } });
    expect(out.filled).toContain("keywords");
    const text = (await pdfStreamText(out.bytes)).join("").replace(/\s+/g, "");
    expect(text).toContain("Go,PostgreSQL,Docker");
    expect(text).not.toContain("Kubernetes");
    expect(text).toContain("2021–now");
  });

  it.each([
    ["chrome-placeholders.pdf", "never visited"],
    ["latex-placeholders.pdf", "Built services in Munich"],
  ])("knows a quote that runs over a line end (%s)", async (name, text) => {
    expect(await checkPdfAnchor(fixture(name), { text, before: "", after: "" })).toBe("multiline");
  });

  it("knows a quote the PDF doesn't have", async () => {
    expect(await checkPdfAnchor(fixture("chrome-placeholders.pdf"), { text: "Haskell", before: "", after: "" })).toBe("missing");
  });
});

describe("LaTeX", () => {
  const project = () =>
    readLatexProject(
      new File(
        [
          zipSync({
            "main.tex": strToU8("\\documentclass{article}\n\\begin{document}\n% Berlin in a comment\n\\textbf{Jane} \\\\ Berlin, Germany\n\\input{work}\n\\end{document}"),
            "work.tex": strToU8("\\job{Software Engineer}{R\\&D, Berlin}{2020--2024}"),
          }),
        ],
        "cv.zip",
      ),
    );

  it("replaces quotes in the source, in whichever file has them, escaped", async () => {
    const anchors = {
      city: { text: "Berlin", before: "Jane ", after: ", Germany" },
      job_position: { text: "Software Engineer", before: "", after: "R&D, Berlin 2020–2024" },
    };
    const p = await project();
    expect(latexAnchorNames(p, anchors).sort()).toEqual(["city", "job_position"]);
    const out = fillLatexAnchors(p, { city: "Munich", job_position: "R&D Engineer" }, anchors);
    expect(mainSource(out)).toContain("% Berlin in a comment\n\\textbf{Jane} \\\\ Munich, Germany");
    expect(new TextDecoder().decode(out.files.get("work.tex"))).toBe("\\job{R\\&D Engineer}{R\\&D, Berlin}{2020--2024}");
  });

  it("leaves a quote that would tear a command apart", async () => {
    expect(latexAnchorNames(await project(), { x: { text: "Engineer R&D", before: "", after: "" } })).toEqual([]);
  });
});

describe("editDocxText (lasting changes of the CV's own text)", () => {
  const NS = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"';
  const r = (text: string, bold = false) => `<w:r>${bold ? "<w:rPr><w:b/></w:rPr>" : ""}<w:t xml:space="preserve">${text}</w:t></w:r>`;
  const make = (body: string) => zipSync({ "word/document.xml": strToU8(`<w:document ${NS}><w:body>${body}</w:body></w:document>`) });
  const edit = (bytes: Uint8Array, ...edits: [string, string][]) => {
    const text = readDocxText(bytes);
    return editDocxText(bytes, edits.map(([quote, to]) => ({ anchor: createAnchor(text, quote)!, text: to })));
  };
  const birth = `<w:p>${r("Website:", true)}<w:r><w:tab/></w:r>${r("example.com")}</w:p><w:p>${r("Geburtsdatum:", true)}<w:r><w:tab/></w:r>${r("01.02.1990")}</w:p>`;

  it("removes a whole line, tab and all", () => {
    const { bytes, missing } = edit(make(birth), ["Geburtsdatum:\t01.02.1990", ""]);
    expect(missing).toEqual([]);
    expect(readDocxText(bytes)).toBe("Website:\texample.com");
  });

  it("changes a label and leaves the tab, the value and the formatting", () => {
    const { bytes } = edit(make(birth), ["Geburtsdatum:\t01.02.1990", "Geboren:\t01.02.1990"]);
    expect(readDocxText(bytes)).toBe("Website:\texample.com\nGeboren:\t01.02.1990");
    const xml = strFromU8(unzipSync(bytes)["word/document.xml"]);
    expect(xml).toMatch(/<w:b\/><\/w:rPr><w:t[^>]*>Geboren:<\/w:t>/);
    expect(xml).toMatch(/<w:tab\/>/);
  });

  it("adds a line as a paragraph of its own, with the bullet of the one before", () => {
    const bullet = `<w:p><w:pPr><w:numPr/></w:pPr>${r("Built the search.")}</w:p><w:p>${r("Skills")}</w:p>`;
    const { bytes } = edit(make(bullet), ["Built the search.", "Built the search.\nLed a team of 3."]);
    expect(readDocxText(bytes)).toBe("Built the search.\nLed a team of 3.\nSkills");
    expect(strFromU8(unzipSync(bytes)["word/document.xml"]).match(/<w:numPr\/>/g)).toHaveLength(2);
  });

  it("keeps typed placeholders, and reports a quote over several lines", () => {
    const { bytes, missing } = edit(make(`<w:p>${r("{{city}}, Germany")}</w:p><w:p>${r("Go")}</w:p>`), ["Germany", "Deutschland"], ["Germany Go", "x"]);
    expect(missing).toEqual([1]);
    expect(readDocxText(bytes)).toBe("{{city}}, Deutschland\nGo");
  });
});
