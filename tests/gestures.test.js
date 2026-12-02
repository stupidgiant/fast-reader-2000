import test from 'node:test';
import assert from 'node:assert/strict';
import { createGestures } from '../src/ui/gestures.js';

function setup(mode = 'single') {
  let t = 0, timers = [], playing = false, wpm = 250;
  const log = [];
  const host = {
    isPlaying: () => playing, play: () => (playing = true), stop: () => { playing = false; },
    getWpm: () => wpm, setWpm: v => { wpm = v; }, mode: () => mode,
    pan: (dx, dy) => log.push(['pan', dx, dy]), sentence: d => log.push(['sentence', d]), define: () => log.push(['define']), scrub: n => log.push(['scrub', n]), scrubbing: a => log.push(['scrubbing', a]), feedback: e => log.push([e.type]),
    setTimer: (fn, ms) => { const h = { fn, at: t + ms }; timers.push(h); return h; }, clearTimer: h => { timers = timers.filter(x => x !== h); }, now: () => t,
  };
  const advance = ms => { t += ms; for (const h of timers.filter(h => h.at <= t)) { timers = timers.filter(x => x !== h); h.fn(); } };
  const gestures = createGestures(host);
  return { gestures, advance, log, state: () => ({ playing, wpm, locked: gestures.locked }) };
}

test('quick tap does not start reading', () => {
  const { gestures, advance, state, log } = setup();
  gestures.down(100, 100, 1); advance(80); gestures.up(100, 100, 1);
  assert.equal(state().playing, false);
  assert.deepEqual(log.at(-1), ['tap']);
});

test('hold reads, release pauses, sliding changes speed', () => {
  const { gestures, advance, state } = setup();
  gestures.down(100, 100, 1); advance(200);
  assert.equal(state().playing, true);
  gestures.move(100 + 26 * 3, 100, 1);
  assert.equal(state().wpm, 325);
  gestures.move(100 - 26 * 2, 100, 1);
  assert.equal(state().wpm, 200);
  gestures.up(48, 100, 1);
  assert.deepEqual(state(), { playing: false, wpm: 200, locked: false });
});

test('swipe up locks; release keeps reading; tap stops', () => {
  const { gestures, advance, state } = setup();
  gestures.down(100, 300, 1); advance(200);
  gestures.move(100, 200, 1);
  gestures.up(100, 200, 1);
  assert.deepEqual(state(), { playing: true, wpm: 250, locked: true });
  gestures.down(100, 300, 2); gestures.up(101, 300, 2);
  assert.deepEqual(state(), { playing: false, wpm: 250, locked: false });
});

test('speed stays within limits', () => {
  const { gestures, advance, state } = setup();
  gestures.down(0, 0, 1); advance(200); gestures.move(5000, 0, 1);
  assert.equal(state().wpm, 900);
  gestures.move(-5000, 0, 1);
  assert.equal(state().wpm, 100);
});

test('when stopped, dragging sideways in One word steps through words; Flow drags pan', () => {
  let s = setup('single');
  s.gestures.down(300, 100, 1); s.advance(50);
  s.gestures.move(290, 100, 1);           // past the slop: scrubbing starts
  s.gestures.move(300 - 30 * 3, 102, 1);  // dragged left 3 words → forward 3
  s.gestures.move(300 + 30 * 2, 100, 1);  // back past the start → 2 words back from where we began
  assert.deepEqual(s.gestures.up(360, 100, 1), { suppressClick: true });
  assert.deepEqual(s.log.filter(e => e[0].startsWith('scrub')), [['scrubbing', true], ['scrub', 3], ['scrub', -5], ['scrubbing', false]]);
  assert.equal(s.state().playing, false, 'scrubbing never starts reading');
  s = setup('flow');
  s.gestures.down(200, 100, 1); s.gestures.move(200, 130, 1); s.gestures.move(200, 150, 1);
  assert.deepEqual(s.log.filter(e => e[0] === 'pan').length, 2);
  assert.deepEqual(s.gestures.up(200, 150, 1), { suppressClick: true });
  assert.equal(s.state().playing, false, 'panning never starts reading');
});

test('a tap while reading, then a drag, stops and scrubs', () => {
  const s = setup('single');
  s.gestures.down(100, 100, 1); s.advance(200); s.gestures.up(100, 100, 1); // hold+release... paused
  s.gestures.down(100, 100, 2); s.advance(200); s.gestures.move(100, 20, 2); s.gestures.up(100, 20, 2); // locked
  assert.equal(s.state().playing, true);
  s.gestures.down(300, 100, 3); s.gestures.move(240, 100, 3); s.gestures.up(240, 100, 3);
  assert.equal(s.state().playing, false);
  assert.deepEqual(s.log.filter(e => e[0] === 'scrub'), [['scrub', 2]]);
});

test('Pages view ignores gestures (normal scrolling)', () => {
  const s = setup('pages');
  assert.equal(s.gestures.down(0, 0, 1), false);
});

test('flick down in One word opens the dictionary; slow drags do nothing', () => {
  let s = setup('single');
  s.gestures.down(100, 100, 1); s.advance(60); s.gestures.move(100, 140, 1); s.gestures.up(102, 180, 1);
  assert.deepEqual(s.log.at(-1), ['define']);
  s = setup('single');
  s.gestures.down(100, 100, 1); s.gestures.move(100, 140, 1); s.advance(900); s.gestures.up(100, 180, 1);
  assert.ok(!s.log.some(e => e[0] === 'define'), 'too slow: not a flick');
});

test('feedback: each speed step, a heads-up halfway to lock, then the lock', () => {
  const s = setup('single');
  s.gestures.down(100, 300, 1); s.advance(200);
  s.gestures.move(100 + 26, 300, 1); s.gestures.move(100 + 52, 300, 1); // two steps faster
  s.gestures.move(152, 300 - 40, 1);   // more than halfway to the lock (70 px)
  s.gestures.move(152, 300 - 50, 1);   // still not locked, no second warning
  s.gestures.move(152, 300 - 80, 1);   // locked
  const types = s.log.map(e => e[0]).filter(t => ['speed', 'nearLock', 'lock'].includes(t));
  assert.deepEqual(types, ['speed', 'speed', 'nearLock', 'lock']);
});
