import test from 'node:test';
import assert from 'node:assert/strict';
import { addBurst, computeStats, realWpm, formatDuration, SESSION_GAP } from '../src/stats.js';

const MIN = 60000, DAY = 24 * 60 * MIN;
const T0 = new Date(2026, 11, 1, 20, 0).getTime();

test('bursts close together form one session; a long break starts a new one', () => {
  let s = addBurst(null, { bookId: 'A', start: T0, end: T0 + 5 * MIN, words: 1000, activeMs: 4 * MIN, wpmSetting: 250 });
  s = addBurst(s, { bookId: 'A', start: T0 + 8 * MIN, end: T0 + 10 * MIN, words: 500, activeMs: 2 * MIN, wpmSetting: 300 });
  assert.equal(s.words, 1500); assert.equal(s.activeMs, 6 * MIN); assert.equal(s.id, `A:${T0}`);
  const next = addBurst(s, { bookId: 'A', start: s.end + SESSION_GAP + 1, end: s.end + SESSION_GAP + MIN, words: 10, activeMs: MIN, wpmSetting: 300 });
  assert.notEqual(next.id, s.id);
  const other = addBurst(s, { bookId: 'B', start: s.end + 1, end: s.end + 2, words: 1, activeMs: 1, wpmSetting: 300 });
  assert.notEqual(other.id, s.id, 'a different book is a different session');
  assert.equal(realWpm(s), 250);
});

test('stats: totals, best day/session, speed trend, time left', () => {
  const sessions = [
    { start: T0, end: T0 + 30 * MIN, words: 5000, activeMs: 25 * MIN, lookups: 2 },              // 200 wpm
    { start: T0 + 2 * 60 * MIN, end: T0 + 140 * MIN, words: 4400, activeMs: 20 * MIN, lookups: 1 }, // 220, same day
    { start: T0 + DAY, end: T0 + DAY + 20 * MIN, words: 5000, activeMs: 20 * MIN },               // 250
    { start: T0 + 2 * DAY, end: T0 + 2 * DAY + 20 * MIN, words: 5600, activeMs: 20 * MIN },       // 280
    { start: T0 + 3 * DAY, end: T0 + 3 * DAY + 5 * MIN, words: 0, activeMs: 0 },                  // ignored
  ];
  const st = computeStats(sessions, { totalWords: 50001, index: 20000 });
  assert.equal(st.sessions, 4);
  assert.equal(st.words, 20000);
  assert.equal(st.daysRead, 3);
  assert.equal(st.bestDay.words, 9400);
  assert.equal(st.bestSession.words, 5600);
  assert.equal(st.longestSession.activeMs, 25 * MIN);
  assert.deepEqual(st.trend, { first: 210, last: 265, change: 26 }, 'faster than at the start');
  assert.equal(st.lookups, 3);
  assert.equal(st.started, T0);
  assert.equal(st.avgWpm, Math.round(20000 / 85));
  assert.equal(st.minutesLeft, Math.ceil(30000 / st.avgWpm));
  assert.equal(st.trend.change > 0, true);
});

test('stats with no reading yet', () => {
  const st = computeStats([], { totalWords: 100, index: 0, addedAt: T0 });
  assert.equal(st.sessions, 0); assert.equal(st.started, T0); assert.equal(st.trend, null); assert.equal(st.minutesLeft, null);
  assert.equal(formatDuration(90 * MIN), '1 h 30 min'); assert.equal(formatDuration(20 * 1000), 'under a minute');
});
