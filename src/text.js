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

/** Version of the word-splitting rules. Books stored with an older version are converted when opened. */
export const TOKENIZER_VERSION = 2;

/** Split normalised text into display words. Punctuation stays attached to its word ("end." stays one word). */
export function tokenize(text) {
  const clean = normalizeText(text);
  return refine(clean ? clean.split(' ') : []).tokens;
}

const hasLetter = t => /[\p{L}\p{N}]/u.test(t);
const letterCount = t => t.replace(/[^\p{L}\p{N}]/gu, '').length;
const CHUNK_LETTERS = 12;

/**
 * Clean up a list of space-separated tokens:
 *  - punctuation on its own (". . .", "—", "’") is attached to the word before it; ". . ." becomes "…"
 *  - long hyphen chains ("The-Nile-is-the-longest-river-in-Africa") are split into readable chunks,
 *    each keeping its hyphen; ordinary compounds (well-known, mother-in-law) stay whole
 *  - words joined by a dash ("said—and") are split after the dash
 * @returns {{tokens:string[], origin:number[]}} origin[k] = index of the input token that output token k came from
 */
export function refine(input) {
  const tokens = [], origin = [];
  let pending = '';
  input.forEach((t, i) => {
    if (!hasLetter(t)) { // punctuation only
      if (tokens.length) tokens[tokens.length - 1] = tidy(tokens[tokens.length - 1] + t);
      else pending += t;
      return;
    }
    if (pending) { t = pending + t; pending = ''; }
    for (const part of splitCompound(t)) { tokens.push(part); origin.push(i); }
  });
  if (pending && tokens.length) tokens[tokens.length - 1] = tidy(tokens[tokens.length - 1] + pending);
  return { tokens, origin };
}
const tidy = t => t.replace(/\.{3,}/g, '…');

export function splitCompound(word) {
  const parts = word.split(/(?<=[\p{L}\p{N}][-‐])(?=[\p{L}\p{N}‘“'"])|(?<=[—–])(?=[^\s—–])/u);
  if (parts.length === 1) return [tidy(word)];
  const dashed = /[—–]./.test(word);
  if (!dashed && parts.length <= 3 && letterCount(word) <= 16) return [tidy(word)];
  const chunks = [];
  let cur = '';
  for (const p of parts) {
    if (cur && (/[—–]$/.test(cur) || letterCount(cur) + letterCount(p) > CHUNK_LETTERS)) { chunks.push(cur); cur = p; }
    else cur += p;
  }
  if (cur) chunks.push(cur);
  return chunks.map(tidy);
}

export const SENTENCE_END = /[.!?…]["'”’»)\]]*$/;
export const CLAUSE_END = /[,;:]["'”’»)\]]*$/;
export const DASH_END = /[–—]["'”’»)\]]*$/; // a hyphen at the end of a chunk ("longest-") is not a pause

/**
 * Which letter is red (the focus letter). Counted in letters/digits only, punctuation ignored.
 *   early    — the Spritz rule: 2nd letter for 2–5 letters, 3rd for 6–9, 4th for 10–13, 5th after (≈20–33% in)
 *   balanced — about 35% into the word (closer to lab "optimal viewing position" results)
 *   middle   — about 45% in: the middle letter, a touch left on even-length words (default)
 */
export const FOCUS_MODES = ['middle', 'balanced', 'early'];
let focusMode = 'middle';
export function setFocusMode(mode) { focusMode = FOCUS_MODES.includes(mode) ? mode : 'middle'; }
export function anchorIndex(word, mode = focusMode) {
  const chars = [...word];
  const letters = [];
  chars.forEach((ch, i) => { if (/[\p{L}\p{N}]/u.test(ch)) letters.push(i); });
  if (!letters.length) return -1;
  const n = letters.length;
  let pick;
  if (mode === 'early') pick = n <= 1 ? 0 : n <= 5 ? 1 : n <= 9 ? 2 : n <= 13 ? 3 : 4;
  else pick = Math.round((n - 1) * (mode === 'balanced' ? 0.35 : 0.45));
  return letters[Math.min(n - 1, pick)];
}
