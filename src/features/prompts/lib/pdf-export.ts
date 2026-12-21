import { jsPDF } from "jspdf";
import { AI_GENERATED_FOOTER, AI_GENERATED_KEYWORD, AI_GENERATED_SUBJECT } from "@/shared/lib/ai-marker";

// Export eines gespeicherten Prompts als PDF, für jedes Konto. Der Markdown wird als echter, markierbarer Text
// gesetzt, nicht als gerastertes Bildschirmfoto (der Weg über jsPDFs `.html()` und html2canvas): die Datei bleibt
// klein, scharf in jeder Vergrösserung, durchsuchbar und kopierbar. Markdown nur flach (Überschriften,
// Aufzählungen, Hervorhebungszeichen entfernt): es sind Dokumente zum Lesen, kein vollständiger Markdown-Renderer,
// dafür reichen eine Gliederung und lesbarer Fliesstext.

const MARGIN = 18; // mm
const LINE_HEIGHT = 5.2; // mm
const FONT = { body: 10, code: 9, h1: 16, h2: 13, h3: 11 } as const;

/** An open fenced code block: the fence character and how many of it opened the block. */
type Fence = { char: "`" | "~"; length: number };

/**
 * The fence a line opens, as in CommonMark: up to three spaces, then at least three backticks or tildes. After
 * backticks, the info string (`bash`, `text`) must not contain a backtick, otherwise the line is inline code.
 */
function openingFence(line: string): Fence | undefined {
  const match = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!match) return undefined;
  const char = match[1][0] as Fence["char"];
  if (char === "`" && match[2].includes("`")) return undefined;
  return { char, length: match[1].length };
}

/** A fence closes only with the same character, at least as many of it, and nothing after it but spaces. */
function closesFence(line: string, fence: Fence): boolean {
  const match = /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  return match !== null && match[1][0] === fence.char && match[1].length >= fence.length;
}

export function markdownToPdf(title: string, markdown: string): jsPDF {
  const doc = new jsPDF({ unit: "mm", format: "a4" });
  // Als KI-Inhalt maschinenlesbar gekennzeichnet (EU-KI-Verordnung Art. 50 Abs. 2): Dokumenteigenschaften
  // der PDF, dazu unten auf jeder Seite sichtbar (shared/lib/ai-marker.ts).
  doc.setProperties({
    title,
    subject: AI_GENERATED_SUBJECT,
    keywords: AI_GENERATED_KEYWORD,
    creator: "PromptPrinter",
  });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const contentWidth = pageWidth - MARGIN * 2;
  let y = MARGIN;

  function ensureSpace(needed: number) {
    if (y + needed > pageHeight - MARGIN) {
      doc.addPage();
      y = MARGIN;
    }
  }

  function heading(text: string, size: number, gapAfter: number) {
    doc.setFont("helvetica", "bold");
    doc.setFontSize(size);
    const lines = doc.splitTextToSize(text, contentWidth) as string[];
    ensureSpace(LINE_HEIGHT * lines.length);
    for (const line of lines) {
      doc.text(line, MARGIN, y);
      y += LINE_HEIGHT * (size / FONT.body) * 0.6 + LINE_HEIGHT * 0.5;
    }
    y += gapAfter;
  }

  function paragraph(text: string, indent = 0) {
    doc.setFont("helvetica", "normal");
    doc.setFontSize(FONT.body);
    const lines = doc.splitTextToSize(text, contentWidth - indent) as string[];
    for (const line of lines) {
      ensureSpace(LINE_HEIGHT);
      doc.text(line, MARGIN + indent, y);
      y += LINE_HEIGHT;
    }
  }

  // Code is set as written, in a monospace font: a `# comment` in a shell example is not a heading, and `-`, `**`
  // or backticks in code are part of it. A blank line inside the block keeps its full height.
  function codeLine(text: string) {
    doc.setFont("courier", "normal");
    doc.setFontSize(FONT.code);
    const lines = text.trim() === "" ? [""] : (doc.splitTextToSize(text, contentWidth) as string[]);
    for (const line of lines) {
      ensureSpace(LINE_HEIGHT);
      if (line !== "") doc.text(line, MARGIN, y);
      y += LINE_HEIGHT;
    }
  }

  heading(title, FONT.h1, 4);

  // The block that is open, if any. An unclosed fence runs to the end of the prompt, as in CommonMark.
  let fence: Fence | undefined;
  for (const raw of markdown.split("\n")) {
    const line = raw.replace(/\r$/, "");
    if (fence) {
      if (closesFence(line, fence)) fence = undefined;
      else codeLine(line);
      continue;
    }
    fence = openingFence(line);
    if (fence) continue;

    if (line.trim() === "") {
      y += LINE_HEIGHT * 0.5;
      continue;
    }

    const h3 = /^### +(.*)/.exec(line);
    const h2 = /^## +(.*)/.exec(line);
    const h1 = /^# +(.*)/.exec(line);
    if (h1) {
      ensureSpace(LINE_HEIGHT * 2.5);
      heading(h1[1], FONT.h1, 2);
      continue;
    }
    if (h2) {
      ensureSpace(LINE_HEIGHT * 2);
      heading(h2[1], FONT.h2, 1.5);
      continue;
    }
    if (h3) {
      ensureSpace(LINE_HEIGHT * 1.5);
      heading(h3[1], FONT.h3, 1);
      continue;
    }

    // Strip markdown emphasis/code markers rather than rendering them, real
    // inline bold/mono runs would need per-span styling jsPDF's plain text()
    // doesn't give for free, and isn't worth it for a reference export.
    const clean = line
      .replace(/^[-*]\s+/, "•  ")
      .replace(/\*\*(.*?)\*\*/g, "$1")
      .replace(/`([^`]*)`/g, "$1");
    const isListItem = /^[-*]\s+/.test(line);
    paragraph(clean, isListItem ? 4 : 0);
  }

  // Footer on every page, added last so the page count is final.
  const pageCount = doc.getNumberOfPages();
  doc.setFont("helvetica", "normal");
  doc.setFontSize(8);
  doc.setTextColor(150);
  for (let i = 1; i <= pageCount; i++) {
    doc.setPage(i);
    doc.text(AI_GENERATED_FOOTER, MARGIN, pageHeight - 10);
    doc.text(`${i} / ${pageCount}`, pageWidth - MARGIN, pageHeight - 10, { align: "right" });
  }

  return doc;
}

export function downloadMarkdownAsPdf(filename: string, title: string, markdown: string): void {
  markdownToPdf(title, markdown).save(filename);
}
