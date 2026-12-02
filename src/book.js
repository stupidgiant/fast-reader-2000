// The book model. Importers produce chapters made of blocks (paragraphs and headings);
// buildBook flattens them into one word list while remembering where every paragraph and chapter starts.

import { tokenize, SENTENCE_END } from './text.js';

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
  return { title: (source.title || '').trim() || 'Untitled', author: (source.author || '').trim(), words, paras, chapters };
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
