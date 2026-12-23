import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { strToU8, zipSync } from "fflate";
import { createAnchor, locateAnchor, valueOrOriginal, withAnchors } from "@/features/cv-template/anchor";
import { docxAnchorNames, docxPassages, fillDocx, readDocxText, replaceDocxPassages } from "@/features/cv-template/docx";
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
