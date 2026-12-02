// How long each word stays on screen.
import { SENTENCE_END, CLAUSE_END, DASH_END } from './text.js';

/**
 * @param {string} word
 * @param {number} wpm words per minute
 * @param {{paragraphEnd?:boolean, heading?:boolean}} [context]
 * @returns {number} milliseconds
 */
export function wordDelay(word, wpm, context = {}) {
  const base = 60000 / wpm;
  const letters = word.replace(/[^\p{L}\p{N}]/gu, '').length;
  let factor = letters > 12 ? 1.4 : letters > 9 ? 1.22 : letters > 6 ? 1.1 : letters < 3 ? 0.85 : 1;
  if (/\d/.test(word)) factor += 0.2; // numbers take longer to take in
  let delay = base * factor;
  if (SENTENCE_END.test(word)) delay += base * 0.8;
  else if (CLAUSE_END.test(word)) delay += base * 0.38;
  else if (DASH_END.test(word)) delay += base * 0.2;
  if (context.heading) delay += base * 1.2;
  else if (context.paragraphEnd) delay += base * 0.7;
  return Math.round(delay);
}
