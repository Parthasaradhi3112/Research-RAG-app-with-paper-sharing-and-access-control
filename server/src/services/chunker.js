import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";

const splitter = new RecursiveCharacterTextSplitter({
  chunkSize: 800,
  chunkOverlap: 150,
  separators: ["\n\n", "\n", ". ", " ", ""],
});

/**
 * Split extracted PDF pages into overlapping chunks while preserving page numbers.
 * @param {Array<{ pageNumber: number, text: string }>} pages
 * @returns {Promise<Array<{ pageNumber: number, chunkIndex: number, text: string }>>}
 */
export async function chunkPages(pages) {
  const allChunks = [];
  let chunkIndex = 0;

  for (const page of pages) {
    const splits = await splitter.splitText(page.text);
    for (const text of splits) {
      const cleaned = text.trim();
      if (!cleaned) continue;
      allChunks.push({
        pageNumber: page.pageNumber,
        chunkIndex,
        text: cleaned,
      });
      chunkIndex++;
    }
  }

  return allChunks;
}
