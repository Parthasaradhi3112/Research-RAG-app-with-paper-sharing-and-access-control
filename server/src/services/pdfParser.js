import * as pdfjsLib from "pdfjs-dist/legacy/build/pdf.mjs";

const MIN_CHARS_PER_READABLE_PAGE = 30;

/**
 * Extract text page-by-page from a PDF buffer and detect scanned/missing sections.
 * @param {Buffer} buffer
 * @returns {Promise<{
 *   pageCount: number,
 *   pages: Array<{ pageNumber: number, text: string }>,
 *   parseStatus: "ok" | "scanned_no_text" | "partial",
 *   missingSections: string[],
 *   warnings: string[]
 * }>}
 */
export async function parsePdfPages(buffer) {
  const uint8Array = new Uint8Array(buffer);
  const loadingTask = pdfjsLib.getDocument({
    data: uint8Array,
    useSystemFonts: true,
    verbosity: 0,
  });

  const pdf = await loadingTask.promise;
  const pageCount = pdf.numPages;
  const pages = [];
  const emptyPages = [];

  for (let pageNum = 1; pageNum <= pageCount; pageNum++) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const pageText = textContent.items
      .map((item) => ("str" in item ? item.str : ""))
      .join(" ")
      .replace(/\s+/g, " ")
      .trim();

    if (pageText.length < MIN_CHARS_PER_READABLE_PAGE) {
      emptyPages.push(pageNum);
    }
    if (pageText.length > 0) {
      pages.push({ pageNumber: pageNum, text: pageText });
    }
  }

  const warnings = [];
  const missingSections = [];
  let parseStatus = "ok";

  if (pages.length === 0) {
    parseStatus = "scanned_no_text";
    warnings.push(
      "No extractable text found. This appears to be a scanned or image-only PDF and cannot be indexed."
    );
  } else if (emptyPages.length > 0) {
    parseStatus = "partial";
    warnings.push(
      `Pages with little or no extractable text (possibly scanned figures/pages): ${emptyPages.join(", ")}.`
    );
  }

  // Check first two pages for an Abstract section
  if (pages.length > 0) {
    const earlyText = pages
      .filter((p) => p.pageNumber <= 2)
      .map((p) => p.text)
      .join(" ")
      .toLowerCase();

    if (!/\babstract\b/.test(earlyText)) {
      missingSections.push("abstract");
      warnings.push(
        "No 'Abstract' section detected on the opening pages. Queries about the abstract will report it as missing."
      );
    }
  }

  return {
    pageCount,
    pages,
    parseStatus,
    missingSections,
    warnings,
  };
}
