import type { jsPDF } from "jspdf";
import { describe, expect, it } from "vitest";
import { markdownToPdf } from "@/features/prompts/lib/pdf-export";

/** Each line of text on the first page with the font it is set in, read from the PDF content stream. */
function textRuns(doc: jsPDF): { font: string; size: number; text: string }[] {
  const stream = (doc.internal as unknown as { pages: string[][] }).pages[1].join("\n");
  const ids: Record<string, string> = {};
  for (const [name, style] of [["helvetica", "normal"], ["helvetica", "bold"], ["courier", "normal"]]) {
    doc.setFont(name, style);
    ids[doc.getFont().id] = `${name} ${style}`;
  }
  return [...stream.matchAll(/\/(F\d+) ([\d.]+) Tf[\s\S]*?\((.*)\) Tj/g)].map(([, id, size, text]) => ({
    font: ids[id] ?? id,
    size: Number(size),
    text,
  }));
}

const fontOf = (doc: jsPDF, text: string) => textRuns(doc).find((run) => run.text === text)?.font;

describe("markdownToPdf", () => {
  it("produces a non-empty PDF for a typical artifact", () => {
    const md = `# Streak Coach, Produktanforderungen

## Vision
Ein durchdachter Habit-Tracker.

## Im Scope
- Habit-CRUD mit täglichem Check-in
- **Wichtig**: KI-generierte Belohnungsvorschläge
- \`inline code\` sollte auch nicht crashen
`;
    const doc = markdownToPdf("Produktplan", md);
    const blob = doc.output("arraybuffer");
    expect(blob.byteLength).toBeGreaterThan(0);
    expect(doc.getNumberOfPages()).toBeGreaterThanOrEqual(1);
  });

  it("kennzeichnet die PDF als KI-erzeugt: Dokumenteigenschaften und sichtbarer Hinweis auf jeder Seite", () => {
    const doc = markdownToPdf("Produktplan", "# Titel Text");
    const raw = doc.output();

    expect(raw).toContain("ai-generated");
    // Klammern stehen in PDF-Zeichenketten maskiert, deshalb nur der Anfang des Betreffs.
    expect(raw).toMatch(/\/Subject \(Made with AI/);
    expect(raw).toContain("made with AI");
  });

  it("paginates long content across multiple pages", () => {
    const longMd = Array.from({ length: 400 }, (_, i) => `Zeile ${i} mit etwas Text zum Umbrechen.`).join(
      "\n"
    );
    const doc = markdownToPdf("Langes Dokument", longMd);
    expect(doc.getNumberOfPages()).toBeGreaterThan(1);
  });

  it("does not throw on empty content", () => {
    expect(() => markdownToPdf("Leer", "")).not.toThrow();
  });

  describe("fenced code blocks", () => {
    it("sets a code block as written in courier, without printing the fences", () => {
      const md = "Write a deploy script. Use this as a base:\n\n```bash\n# build the image\ndocker build -t app .\n```\n";
      const doc = markdownToPdf("Deploy", md);

      expect(fontOf(doc, "# build the image")).toBe("courier normal");
      expect(fontOf(doc, "build the image")).toBeUndefined();
      expect(fontOf(doc, "docker build -t app .")).toBe("courier normal");
      expect(textRuns(doc).filter((run) => run.text.includes("```"))).toEqual([]);
    });

    it("keeps list markers, emphasis, backticks and indentation inside a block", () => {
      const md = "~~~\n- item\n* other\n  **bold** and `tick`\n~~~";
      const texts = textRuns(markdownToPdf("Code", md)).map((run) => run.text);

      expect(texts).toEqual(expect.arrayContaining(["- item", "* other", "  **bold** and `tick`"]));
      expect(texts.some((text) => text.startsWith("•"))).toBe(false);
    });

    it("closes a fence only with the same character and at least as many of it", () => {
      const md = "````md\n```\n~~~~\n# inside\n````\n# after";
      const doc = markdownToPdf("Fences", md);

      expect(fontOf(doc, "```")).toBe("courier normal");
      expect(fontOf(doc, "~~~~")).toBe("courier normal");
      expect(fontOf(doc, "# inside")).toBe("courier normal");
      expect(fontOf(doc, "after")).toBe("helvetica bold");
    });

    it("runs an unclosed block to the end and handles Markdown again after a closed one", () => {
      const closed = markdownToPdf("Closed", "```\nx = 1\n```\n- item\n# Title");
      // The bullet is a WinAnsi byte in the stream, so only the end of the list item is compared.
      expect(textRuns(closed).find((run) => run.text.endsWith("  item"))?.font).toBe("helvetica normal");
      expect(fontOf(closed, "Title")).toBe("helvetica bold");

      const open = markdownToPdf("Open", "```\n# still code\n- still code");
      expect(fontOf(open, "# still code")).toBe("courier normal");
      expect(fontOf(open, "- still code")).toBe("courier normal");
    });

    it("does not take a line with a backtick in the info string for a fence", () => {
      const doc = markdownToPdf("Inline", "```js` is not a fence\n# Heading");
      expect(fontOf(doc, "Heading")).toBe("helvetica bold");
    });
  });
});
