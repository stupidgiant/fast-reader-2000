// PDF import: PDF.js reads the text pieces, pdf-clean.js turns them into paragraphs,
// and the PDF's own table of contents (outline), if it has one, becomes the chapter list.
import { piecesToLines, stripFurniture, linesToBlocks } from './pdf-clean.js';

const PAGES_PER_PART = 15; // when a PDF has no table of contents

export async function importPdf(data, fileName, onProgress = () => {}) {
  const pdfjs = globalThis.pdfjsLib;
  if (!pdfjs) throw new Error('The PDF reader did not load.');
  const pdf = await pdfjs.getDocument({ data }).promise;
  const pages = [];
  for (let n = 1; n <= pdf.numPages; n++) {
    onProgress(n, pdf.numPages);
    const page = await pdf.getPage(n);
    const content = await page.getTextContent();
    pages.push(piecesToLines(content.items.filter(it => 'str' in it).map(it => ({
      str: it.str, x: it.transform[4], y: it.transform[5], width: it.width || 0,
      size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10,
    }))));
    page.cleanup?.();
  }
  const blocks = linesToBlocks(stripFurniture(pages));
  if (!blocks.length) throw new Error('NO_TEXT');

  let meta = {};
  try { meta = (await pdf.getMetadata())?.info || {}; } catch { /* no metadata */ }
  const marks = await outlinePages(pdf);
  const chapters = [];
  if (marks.length) {
    const starts = [...marks].sort((a, b) => a.page - b.page);
    if (starts[0].page > 0) starts.unshift({ page: 0, title: 'Beginning' });
    starts.forEach((mark, i) => {
      const nextPage = starts[i + 1]?.page ?? Infinity;
      const own = blocks.filter(b => b.page >= mark.page && b.page < nextPage);
      if (own.length) chapters.push({ title: mark.title, blocks: own });
    });
  } else {
    for (let p = 0; p < pdf.numPages; p += PAGES_PER_PART) {
      const own = blocks.filter(b => b.page >= p && b.page < p + PAGES_PER_PART);
      if (own.length) chapters.push({ title: `Pages ${p + 1}–${Math.min(pdf.numPages, p + PAGES_PER_PART)}`, blocks: own });
    }
  }
  await pdf.destroy?.();
  const title = typeof meta.Title === 'string' && meta.Title.trim().length > 2 ? meta.Title : fileName.replace(/\.pdf$/i, '');
  return { title, author: typeof meta.Author === 'string' ? meta.Author : '', chapters };
}

/** Top-level outline entries → [{title, page}] (0-based page). */
async function outlinePages(pdf) {
  let outline;
  try { outline = await pdf.getOutline(); } catch { return []; }
  if (!outline?.length) return [];
  const result = [];
  for (const item of outline.slice(0, 400)) {
    try {
      let dest = item.dest;
      if (typeof dest === 'string') dest = await pdf.getDestination(dest);
      if (!Array.isArray(dest)) continue;
      const page = typeof dest[0] === 'number' ? dest[0] : await pdf.getPageIndex(dest[0]);
      result.push({ title: String(item.title || '').trim(), page });
    } catch { /* broken link in the outline: skip it */ }
  }
  // keep one entry per page, in page order
  const byPage = new Map();
  for (const r of result) if (!byPage.has(r.page)) byPage.set(r.page, r);
  return [...byPage.values()];
}
