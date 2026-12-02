// Text helpers shared by every importer: normalising characters and splitting into words.

const SOFT_HYPHEN = /­/g;
const ZERO_WIDTH = /[​-‍﻿]/g;
const ODD_SPACES = /[   -   　]/g;

/** Make text comparable and readable: ligatures (ﬁ ﬂ) become letters, odd spaces become normal ones. */
export function normalizeText(text) {
  return String(text)
    .normalize('NFKC') // ﬁ → fi, full-width letters → normal, etc.
    .replace(SOFT_HYPHEN, '')
    .replace(ZERO_WIDTH, '')
    .replace(ODD_SPACES, ' ')
    .replace(/[ \t\r\n\f\v]+/g, ' ')
    .trim();
}

/** Split normalised text into display words. Punctuation stays attached to its word ("end." stays one word). */
export function tokenize(text) {
  const clean = normalizeText(text);
  return clean ? clean.split(' ') : [];
}

export const SENTENCE_END = /[.!?…]["'”’»)\]]*$/;
export const CLAUSE_END = /[,;:]["'”’»)\]]*$/;
export const DASH_END = /[-–—]["'”’»)\]]*$/;

/** Position of the red anchor letter (optimal recognition point), counted in letters/digits only. */
export function anchorIndex(word) {
  const chars = [...word];
  const letters = [];
  chars.forEach((ch, i) => { if (/[\p{L}\p{N}]/u.test(ch)) letters.push(i); });
  if (!letters.length) return -1;
  const n = letters.length;
  const pick = n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;
  return letters[Math.min(n - 1, pick)];
}
