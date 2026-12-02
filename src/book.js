// The book model. Importers produce chapters made of blocks (paragraphs and headings);
// buildBook flattens them into one word list while remembering where every paragraph and chapter starts.

import { tokenize, refine, SENTENCE_END, TOKENIZER_VERSION } from './text.js';

/**
 * @param {{title?:string, author?:string, chapters:{title?:string, blocks:{kind:'p'|'h', text:string}[]}[]}} source
 * @returns {{title:string, author:string, words:string[], paras:{start:number, end:number, kind:'p'|'h'}[], chapters:{title:string, start:number, end:number, para:number}[]}}
 */
export function buildBook(source) {
  const words = [], paras = [], chapters = [];
  source.chapters.forEach((chapter, c) => {
    const chapterStart = words.length, firstPara = paras.length;
    for (const block of chapter.blocks) {
      const tokens = tokenize(block.text);
      if (!tokens.length) continue;
      paras.push({ start: words.length, end: words.length + tokens.length, kind: block.kind === 'h' ? 'h' : 'p' });
      for (const t of tokens) words.push(t);
    }
    if (words.length === chapterStart) return; // empty chapter (cover page, blank file)
    const firstHeading = paras.slice(firstPara).find(p => p.kind === 'h');
    const fallback = firstHeading ? words.slice(firstHeading.start, Math.min(firstHeading.end, firstHeading.start + 8)).join(' ') : `Part ${chapters.length + 1}`;
    chapters.push({ title: (chapter.title || '').trim() || fallback, start: chapterStart, end: words.length, para: firstPara });
  });
  return { title: (source.title || '').trim() || 'Untitled', author: (source.author || '').trim(), words, paras, chapters, tv: TOKENIZER_VERSION };
}

/**
 * Convert a book stored with older word-splitting rules to the current ones, keeping every paragraph and chapter.
 * Returns the new book plus legacyMap: old word index → new word index (to translate saved/synced positions).
 */
export function upgradeBook(book) {
  if ((book.tv || 1) >= TOKENIZER_VERSION) return { book, changed: false };
  const words = [], paras = [], legacyMap = new Array(book.words.length);
  const paraMap = new Array(book.paras.length);
  book.paras.forEach((p, k) => {
    const old = book.words.slice(p.start, p.end);
    const { tokens, origin } = refine(old);
    const start = words.length;
    // Each old word maps to the first new word made from it; punctuation that was attached maps to its word.
    let q = 0;
    for (let j = 0; j < old.length; j++) {
      while (q < origin.length && origin[q] < j) q++;
      const target = q < origin.length && origin[q] === j ? q : Math.max(0, q - 1);
      legacyMap[p.start + j] = start + Math.min(target, Math.max(0, tokens.length - 1));
    }
    for (const t of tokens) words.push(t);
    paraMap[k] = paras.length;
    if (tokens.length) paras.push({ start, end: words.length, kind: p.kind });
  });
  for (let i = 0; i < legacyMap.length; i++) if (legacyMap[i] === undefined) legacyMap[i] = i ? legacyMap[i - 1] : 0;
  const chapters = book.chapters.map(c => {
    const start = legacyMap[c.start] ?? 0, end = c.end >= book.words.length ? words.length : legacyMap[c.end] ?? words.length;
    return { ...c, start, end, para: Math.min(paras.length - 1, paraMap[c.para] ?? 0) };
  });
  return { book: { ...book, words, paras, chapters, tv: TOKENIZER_VERSION, legacyMap }, changed: true };
}

/** Index of the last element whose .start <= i (binary search). */
export function findByStart(list, i) {
  let lo = 0, hi = list.length - 1;
  if (hi < 0) return -1;
  while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (list[mid].start <= i) lo = mid; else hi = mid - 1; }
  return lo;
}

/** Word index where the sentence containing `i` starts. */
export function sentenceStart(book, i) {
  const para = book.paras[findByStart(book.paras, i)];
  const floor = para ? para.start : 0;
  let j = i;
  while (j > floor && !SENTENCE_END.test(book.words[j - 1])) j--;
  return j;
}

/** Next / previous sentence start from word `i`. */
export function stepSentence(book, i, direction) {
  const last = book.words.length - 1;
  if (direction > 0) {
    const para = book.paras[findByStart(book.paras, i)];
    let j = i;
    while (j < last && !(para && j + 1 >= para.end) && !SENTENCE_END.test(book.words[j])) j++;
    return Math.min(last, j + 1);
  }
  const here = sentenceStart(book, i);
  return here < i ? here : sentenceStart(book, Math.max(0, here - 1));
}
