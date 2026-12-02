// How long each word stays on screen.
import { SENTENCE_END, CLAUSE_END, DASH_END } from './text.js';

/**
 * @param {string} word
 * @param {number} wpm words per minute (the base pace for an ordinary word)
 * @param {{paragraphEnd?:boolean, heading?:boolean, pauses?:number, ease?:number}} [context]
 *   pauses  — how strongly punctuation and paragraph ends pause (1 = normal, 0.5 light, 2.5 very long)
 *   ease    — ≥ 1, slows this word down while easing back into reading (1 = full speed)
 * @returns {number} milliseconds
 */
export function wordDelay(word, wpm, context = {}) {
  const base = 60000 / wpm;
  const u = wordUnits(word, context);
  let delay = base * (u.length + u.pause * (context.pauses ?? 1));
  if (context.ease > 1) delay *= context.ease;
  return Math.round(delay);
}

/**
 * A word's time, in "ordinary words": a length part and a pause part (punctuation, paragraph end, heading).
 * delay = (60000 / wpm) × (length + pause × pauseStrength) — so a whole book's timing can be computed once
 * and rescaled instantly for any speed or pause setting.
 */
export function wordUnits(word, context = {}) {
  const letters = word.replace(/[^\p{L}\p{N}]/gu, '').length;
  // Length: short words a bit quicker, then every letter past 6 adds 9% (capped at 2.2×).
  let length = letters <= 2 ? 0.8 : letters <= 6 ? 1 : Math.min(2.2, 1 + (letters - 6) * 0.09);
  if (/\d/.test(word)) length += 0.3; // numbers take longer to take in
  let pause = 0;
  if (SENTENCE_END.test(word)) pause = 1.6;
  else if (/[:;]["'”’»)\]]*$/.test(word)) pause = 1.0;
  else if (CLAUSE_END.test(word)) pause = 0.75;
  else if (DASH_END.test(word)) pause = 0.5;
  if (/^["“«(¿¡]/.test(word)) pause += 0.15; // opening a quote or aside
  if (context.heading) pause = Math.max(pause, 2.2);
  else if (context.paragraphEnd) pause = Math.max(pause, 1.0) + 0.8;
  return { length, pause };
}

/** Running totals of length and pause units for a whole book (computed once per book). */
export function buildTimeline(book) {
  const n = book.words.length, L = new Float64Array(n + 1), P = new Float64Array(n + 1);
  let k = 0;
  for (const para of book.paras) {
    for (; k < para.start; k++) { L[k + 1] = L[k] + 1; P[k + 1] = P[k]; } // (words outside paragraphs: none normally)
    for (let i = para.start; i < para.end; i++, k++) {
      const last = i === para.end - 1;
      const u = wordUnits(book.words[i], { paragraphEnd: last && para.kind === 'p', heading: last && para.kind === 'h' });
      L[i + 1] = L[i] + u.length; P[i + 1] = P[i] + u.pause;
    }
  }
  for (; k < n; k++) { L[k + 1] = L[k] + 1; P[k + 1] = P[k]; }
  return { L, P };
}
/** Milliseconds to read words [from, to) at this speed and pause strength. */
export function timeBetween(timeline, from, to, wpm, pauses = 1) {
  const { L, P } = timeline;
  return (60000 / wpm) * ((L[to] - L[from]) + pauses * (P[to] - P[from]));
}

/**
 * Easing back in: the longer you've been away, the slower and longer the ramp up to your saved speed.
 * @param {number} awayMs time since you last stopped reading (Infinity = just opened the app)
 * @returns {{words:number, startSpeed:number}} startSpeed = fraction of your speed for the first word
 */
export function easePlan(awayMs) {
  if (awayMs < 10_000) return { words: 4, startSpeed: 0.85 };
  if (awayMs < 5 * 60_000) return { words: 12, startSpeed: 0.75 };
  return { words: 30, startSpeed: 0.55 };
}
/** Delay multiplier for word number n (0-based) of a reading burst. Smooth ramp up to 1. */
export function easeAt(plan, n) {
  if (n >= plan.words) return 1;
  const t = n / plan.words, smooth = t * t * (3 - 2 * t); // smoothstep
  const speed = plan.startSpeed + (1 - plan.startSpeed) * smooth;
  return 1 / speed;
}
