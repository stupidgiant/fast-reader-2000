// Reading stats. A "session" is a stretch of reading with no break longer than SESSION_GAP.
// Each session records: when, how many words, how long the words were actually on screen, look-ups.

export const SESSION_GAP = 10 * 60 * 1000;

/** Merge one burst of reading (a play → stop) into the current session, or start a new one. */
export function addBurst(session, burst) {
  // burst: { bookId, start, end, words, activeMs, wpmSetting }
  if (session && session.bookId === burst.bookId && burst.start - session.end < SESSION_GAP) {
    return { ...session, end: burst.end, words: session.words + burst.words, activeMs: session.activeMs + burst.activeMs, wpmSetting: burst.wpmSetting };
  }
  return { id: `${burst.bookId}:${burst.start}`, bookId: burst.bookId, start: burst.start, end: burst.end, words: burst.words, activeMs: burst.activeMs, lookups: 0, wpmSetting: burst.wpmSetting };
}

const dayKey = t => { const d = new Date(t); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`; };
export const realWpm = s => (s.activeMs > 0 ? Math.round(s.words / (s.activeMs / 60000)) : 0);

/**
 * @param {object[]} sessions  this book's sessions
 * @param {{totalWords:number, index:number, addedAt?:number, lookups?:number, finishedAt?:number}} book
 */
export function computeStats(sessions, book) {
  const list = [...sessions].filter(s => s.words > 0).sort((a, b) => a.start - b.start);
  const words = list.reduce((n, s) => n + s.words, 0);
  const activeMs = list.reduce((n, s) => n + s.activeMs, 0);
  const avgWpm = activeMs ? Math.round(words / (activeMs / 60000)) : 0;
  const days = new Map();
  for (const s of list) days.set(dayKey(s.start), (days.get(dayKey(s.start)) || 0) + s.words);
  const bestDay = [...days].sort((a, b) => b[1] - a[1])[0];
  const bestSession = list.reduce((best, s) => (!best || s.words > best.words ? s : best), null);
  const longestSession = list.reduce((best, s) => (!best || s.activeMs > best.activeMs ? s : best), null);
  const speeds = list.filter(s => s.words >= 50).map(realWpm);
  let trend = null;
  if (speeds.length >= 4) {
    const k = Math.min(3, Math.floor(speeds.length / 2));
    const first = mean(speeds.slice(0, k)), last = mean(speeds.slice(-k));
    trend = { first: Math.round(first), last: Math.round(last), change: Math.round(((last - first) / first) * 100) };
  }
  const remaining = Math.max(0, book.totalWords - book.index - 1);
  return {
    sessions: list.length, words, activeMs, avgWpm, daysRead: days.size,
    started: list[0]?.start ?? book.addedAt ?? null, lastRead: list.at(-1)?.end ?? null, finishedAt: book.finishedAt ?? null,
    bestDay: bestDay ? { day: bestDay[0], words: bestDay[1] } : null,
    bestSession, longestSession, trend,
    speedSeries: list.filter(s => s.words >= 50).map(s => ({ start: s.start, wpm: realWpm(s) })),
    lookups: book.lookups ?? list.reduce((n, s) => n + (s.lookups || 0), 0),
    progress: book.totalWords > 1 ? book.index / (book.totalWords - 1) : 0,
    minutesLeft: avgWpm ? Math.ceil(remaining / avgWpm) : null,
  };
}
const mean = a => a.reduce((x, y) => x + y, 0) / a.length;

export function formatDuration(ms) {
  const min = Math.round(ms / 60000);
  if (min < 1) return 'under a minute';
  if (min < 60) return `${min} min`;
  return `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim();
}
