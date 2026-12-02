// Turning raw PDF text pieces into clean paragraphs. Pure functions (no PDF.js here) so they can be tested.
//
// A PDF has no paragraphs — just pieces of text placed at x/y positions. We:
//  1. group pieces into lines,
//  2. drop running headers/footers and page numbers that repeat on many pages,
//  3. rejoin words broken across lines ("extra-" + "ordinary"),
//  4. start a new paragraph on a bigger gap, an indent, or a short line ending a sentence,
//  5. mark noticeably larger text as a heading.

import { normalizeText } from '../text.js';

/**
 * @typedef {{str:string, x:number, y:number, width:number, size:number}} Piece  y grows upwards (PDF space)
 * @typedef {{text:string, x:number, y:number, right:number, size:number}} Line
 */

/** Group one page's pieces into lines, top to bottom. */
export function piecesToLines(pieces) {
  const sorted = pieces.filter(p => p.str && p.str.trim()).sort((a, b) => b.y - a.y || a.x - b.x);
  const lines = [];
  for (const p of sorted) {
    const tol = Math.max(1.5, p.size * 0.45);
    let line = lines.find(l => Math.abs(l.y - p.y) <= tol);
    if (!line) { line = { pieces: [], y: p.y }; lines.push(line); }
    line.pieces.push(p);
  }
  return lines
    .map(l => {
      const ps = l.pieces.sort((a, b) => a.x - b.x);
      let text = '';
      let cursor = null;
      for (const p of ps) {
        if (cursor !== null) {
          const gap = p.x - cursor;
          if (gap > p.size * 0.15 && !text.endsWith(' ') && !p.str.startsWith(' ')) text += ' ';
        }
        text += p.str;
        cursor = p.x + p.width;
      }
      const size = median(ps.map(p => p.size));
      return { text: normalizeText(text), x: ps[0].x, y: l.y, right: cursor, size };
    })
    .filter(l => l.text)
    .sort((a, b) => b.y - a.y);
}

const ROMAN = /^(?=[ivxlcdm]+$)m{0,3}(cm|cd|d?c{0,3})(xc|xl|l?x{0,3})(ix|iv|v?i{0,3})$/i;
/** "Page 12", "12", "- 12 -", "xii", "12 / 300" → true */
export function isPageNumber(text) {
  const t = text.trim().replace(/^[-–—\s]+|[-–—\s]+$/g, '');
  return /^(page|p\.|pág\.?|página)?\s*\d{1,4}(\s*(\/|of|de)\s*\d{1,4})?$/i.test(t) || (t.length <= 6 && ROMAN.test(t));
}
const signature = text => text.toLowerCase().replace(/\d+/g, '#').replace(/[^\p{L}#]+/gu, '');

/** Remove headers, footers and page numbers. Returns new arrays of lines per page. */
export function stripFurniture(pages) {
  const EDGE = 2; // look at the first/last two lines of each page
  const counts = new Map();
  pages.forEach(lines => {
    const seen = new Set();
    const edges = [...lines.slice(0, EDGE), ...lines.slice(-EDGE)];
    for (const l of edges) { const s = signature(l.text); if (s.length >= 3 && !seen.has(s)) { seen.add(s); counts.set(s, (counts.get(s) || 0) + 1); } }
  });
  const threshold = Math.max(3, Math.ceil(pages.length * 0.25));
  const repeated = new Set([...counts].filter(([, n]) => n >= threshold).map(([s]) => s));
  const bodySize = median(pages.flat().map(l => l.size)) || 10;
  return pages.map(lines => lines.filter((l, i) => {
    const atEdge = i < EDGE || i >= lines.length - EDGE;
    if (!atEdge) return true;
    if (l.size > bodySize * 1.15) return true; // big text at the top of a page is a heading, not a running header
    if (isPageNumber(l.text)) return false;
    return !(pages.length >= 4 && repeated.has(signature(l.text)));
  }));
}

/** Join two line texts, repairing a word broken by a hyphen at the line end. */
export function joinLines(a, b) {
  if (/[\p{L}]-$/u.test(a) && /^[\p{Ll}]/u.test(b)) return a.slice(0, -1) + b; // extra- + ordinary
  if (/[\p{L}]-$/u.test(a)) return a + b;                                     // Jean- + Paul → Jean-Paul
  return a + ' ' + b;
}

/**
 * Turn cleaned lines of all pages into blocks. Paragraphs may continue across pages.
 * @param {Line[][]} pages
 * @returns {{kind:'p'|'h', text:string, page:number}[]}
 */
export function linesToBlocks(pages) {
  const all = pages.flatMap((lines, page) => lines.map(l => ({ ...l, page })));
  if (!all.length) return [];
  const bodySize = median(all.map(l => l.size)) || 10;
  const bodyLines = all.filter(l => Math.abs(l.size - bodySize) < bodySize * 0.15);
  const left = percentile(bodyLines.map(l => l.x), 0.2);
  const typicalRight = percentile(bodyLines.map(l => l.right), 0.8);
  const gaps = [];
  for (let i = 1; i < all.length; i++) if (all[i].page === all[i - 1].page) { const g = all[i - 1].y - all[i].y; if (g > 0) gaps.push(g); }
  const lineGap = median(gaps) || bodySize * 1.3;

  const blocks = [];
  let current = null;
  const flush = () => { if (current && current.text.trim()) blocks.push(current); current = null; };
  all.forEach((line, i) => {
    const prev = all[i - 1];
    const heading = line.size > bodySize * 1.22 && line.text.length < 140;
    if (heading) {
      if (current?.kind === 'h' && prev && prev.page === line.page && prev.y - line.y < line.size * 1.8) { current.text = joinLines(current.text, line.text); return; }
      flush(); current = { kind: 'h', text: line.text, page: line.page }; return;
    }
    let startNew = !current || current.kind === 'h';
    if (!startNew && prev) {
      const samePage = prev.page === line.page;
      const bigGap = samePage && prev.y - line.y > lineGap * 1.45;
      const indented = line.x > left + bodySize * 0.9 && line.x < left + bodySize * 6;
      const prevShortEnd = /[.!?…:"”’»)]$/.test(prev.text) && prev.right < typicalRight - bodySize * 2.5;
      const newPageCapital = !samePage && /[.!?…"”’»]$/.test(prev.text) && /^[\p{Lu}"“‘«(]/u.test(line.text) && line.x > left + bodySize * 0.9;
      startNew = bigGap || indented || prevShortEnd || newPageCapital;
    }
    if (startNew) { flush(); current = { kind: 'p', text: line.text, page: line.page }; }
    else current.text = joinLines(current.text, line.text);
  });
  flush();
  return blocks;
}

function median(values) { return percentile(values, 0.5); }
function percentile(values, q) {
  const v = values.filter(Number.isFinite).sort((a, b) => a - b);
  if (!v.length) return 0;
  return v[Math.min(v.length - 1, Math.floor(q * (v.length - 1) + 0.5))];
}
