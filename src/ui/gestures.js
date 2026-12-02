// The touch controls as a small, explicit state machine (no DOM here, so it can be tested).
//
//   idle ──press──▶ pressing ──held 180 ms──▶ holding (reading) ──release──▶ idle (paused)
//                      │                         │  slide ◀ ▶ : speed
//                      │                         └─ swipe ▲   : locked ──release──▶ reading on its own
//                      └─ moved early ─▶ One word: drag ◀ ▶ = step through words (scrub), flick ▼ = dictionary
//                                         Flow: drag = look around
//   reading on its own (locked or keyboard) ──tap──▶ stopped

export const DEFAULTS = { holdMs: 180, slop: 10, lockDy: -70, pxPerStep: 26, wpmStep: 25, minWpm: 100, maxWpm: 900, swipeMs: 450, swipeMinPx: 50, pxPerWord: 30 };

/**
 * @param {object} host
 * @param {()=>boolean} host.isPlaying
 * @param {()=>boolean} host.play       start reading, returns whether it started
 * @param {()=>void} host.stop
 * @param {()=>number} host.getWpm
 * @param {(wpm:number)=>void} host.setWpm
 * @param {()=>'single'|'flow'|'pages'} host.mode
 * @param {(dx:number, dy:number)=>void} host.pan
 * @param {(direction:1|-1)=>void} host.sentence
 * @param {()=>void} [host.define]   flick down in One word: look up the current word
 * @param {(steps:number)=>void} [host.scrub]  drag sideways in One word: move this many words (negative = back)
 * @param {(active:boolean)=>void} [host.scrubbing]  scrubbing started / ended
 * @param {(event:{type:string, locked?:boolean, wpm?:number, direction?:number})=>void} host.feedback  HUD, hints, vibration
 * @param {(fn:Function, ms:number)=>any} [host.setTimer]
 * @param {(handle:any)=>void} [host.clearTimer]
 * @param {()=>number} [host.now]
 */
export function createGestures(host, options = {}) {
  const o = { ...DEFAULTS, ...options };
  const setTimer = host.setTimer || ((fn, ms) => setTimeout(fn, ms));
  const clearTimer = host.clearTimer || (h => clearTimeout(h));
  const now = host.now || (() => Date.now());
  let g = null;
  let locked = false;
  const clamp = v => Math.max(o.minWpm, Math.min(o.maxWpm, Math.round(v / o.wpmStep) * o.wpmStep));

  function beginHold(current) {
    if (g !== current) return;
    if (!host.play()) { g = null; return; }
    g.kind = 'holding'; g.x0 = g.x; g.y0 = g.y; g.baseWpm = host.getWpm();
    host.feedback({ type: 'hold', wpm: g.baseWpm, locked: false });
  }

  return {
    get locked() { return locked; },
    /** Call when reading stops for any other reason (end of book, menu, keyboard). */
    reset() { locked = false; },
    down(x, y, id) {
      if (g || host.mode() === 'pages') return false;
      g = { id, x, y, x0: x, y0: y, t0: now(), kind: host.isPlaying() ? 'stopTap' : 'pressing' };
      if (g.kind === 'pressing') { const cur = g; g.timer = setTimer(() => beginHold(cur), o.holdMs); }
      return true;
    },
    move(x, y, id) {
      if (!g || id !== g.id) return;
      const dx = x - g.x0, dy = y - g.y0;
      const stepX = x - g.x, stepY = y - g.y;
      g.x = x; g.y = y;
      if (g.kind === 'holding') {
        const wpm = clamp(g.baseWpm + Math.trunc(dx / o.pxPerStep) * o.wpmStep);
        const before = host.getWpm();
        if (wpm !== before) { host.setWpm(wpm); host.feedback({ type: 'speed', wpm, direction: Math.sign(wpm - before) }); }
        // How close the upward swipe is to locking (0 → 1). Halfway there, give a heads-up once per hold.
        const lockProgress = locked ? 1 : Math.max(0, Math.min(1, dy / o.lockDy));
        if (!locked && lockProgress >= 0.5 && !g.warned) { g.warned = true; host.feedback({ type: 'nearLock', wpm, lockProgress }); }
        if (!locked && lockProgress < 0.3) g.warned = false; // moved back down: warn again next time
        if (!locked && dy < o.lockDy) { locked = true; host.feedback({ type: 'lock', wpm, locked }); }
        host.feedback({ type: 'adjust', wpm, locked, direction: Math.sign(wpm - g.baseWpm), lockProgress: locked ? 1 : lockProgress });
        return;
      }
      if ((g.kind === 'pressing' || g.kind === 'stopTap') && Math.hypot(dx, dy) > o.slop) {
        clearTimer(g.timer);
        if (g.kind === 'stopTap') { host.stop(); locked = false; }
        if (host.mode() === 'flow') g.kind = 'pan';
        else if (Math.abs(dx) >= Math.abs(dy)) { g.kind = 'scrub'; g.applied = 0; host.scrubbing?.(true); }
        else g.kind = 'swipe';
      }
      if (g.kind === 'pan') host.pan(stepX, stepY);
      if (g.kind === 'scrub') {
        // Dragging right reveals the past (like pulling the text back), dragging left moves ahead.
        const target = -Math.trunc((x - g.x0) / o.pxPerWord);
        if (target !== g.applied) { host.scrub?.(target - g.applied); g.applied = target; }
      }
    },
    /** @returns {{suppressClick:boolean}} whether a following click should be ignored */
    up(x, y, id, cancelled = false) {
      if (!g || id !== g.id) return { suppressClick: false };
      const cur = g; g = null; clearTimer(cur.timer);
      const dx = x - cur.x0, dy = y - cur.y0;
      switch (cur.kind) {
        case 'holding':
          if (locked && !cancelled) host.feedback({ type: 'locked', wpm: host.getWpm(), locked: true });
          else { locked = false; host.stop(); host.feedback({ type: 'release', wpm: host.getWpm() }); }
          return { suppressClick: true };
        case 'stopTap':
          locked = false; host.stop(); host.feedback({ type: 'stopped', wpm: host.getWpm() });
          return { suppressClick: true };
        case 'pan':
          return { suppressClick: true };
        case 'scrub':
          host.scrubbing?.(false);
          return { suppressClick: true };
        case 'swipe':
          if (!cancelled && now() - cur.t0 < o.swipeMs && dy > o.swipeMinPx && dy > Math.abs(dx) * 1.5) host.define?.(); // flick down: look the word up
          return { suppressClick: true };
        default: // a short tap while paused
          if (!cancelled) host.feedback({ type: 'tap' });
          return { suppressClick: false };
      }
    },
  };
}
