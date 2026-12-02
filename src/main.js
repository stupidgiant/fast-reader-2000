// Stillword — wiring: reading, gestures, menu, library, sync.
import * as store from './store.js';
import { importBook, formatOf, bookId } from './import/index.js';
import { findByStart, stepSentence, sentenceStart, upgradeBook } from './book.js';
import { TOKENIZER_VERSION, setFocusMode, FOCUS_MODES } from './text.js';
import { wordDelay, easePlan, easeAt, buildTimeline, timeBetween } from './timing.js';
import { createGestures } from './ui/gestures.js';
import { renderSingle, fitSingle, renderContextParagraph, createFlow, createPages, escapeHtml } from './ui/views.js';
import { createDrive } from './sync/drive.js';
import { syncAll } from './sync/sync.js';
import * as auth from './sync/auth.js';
import { buildJournal, mergeWords, sessionsToStore } from './sync/journal.js';
import * as dict from './dictionary.js';
import { addBurst, computeStats, formatDuration } from './stats.js';

export const VERSION = '3.6.0';
if (globalThis.pdfjsLib) pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';

/* ---------- small helpers ---------- */
const $ = id => document.getElementById(id);
const prefs = {
  get: (k, d = null) => { try { const v = localStorage.getItem(`stillword:${k}`); return v === null ? d : v; } catch { return d; } },
  set: (k, v) => { try { localStorage.setItem(`stillword:${k}`, String(v)); } catch { /* private mode */ } },
};
let toastTimer;
function toast(message, kind = '', ms = 2800) {
  const el = $('toast'); el.textContent = message; el.className = `toast show ${kind}`;
  clearTimeout(toastTimer); toastTimer = setTimeout(() => el.classList.remove('show'), ms);
}
/** NieR-style system dialog. actions: [{label, value}] → resolves with the chosen value. */
function ask(title, text, actions) {
  return new Promise(resolve => {
    $('dialogTitle').textContent = title; $('dialogText').textContent = text;
    $('dialogActions').replaceChildren(...actions.map(a => {
      const b = document.createElement('button'); b.type = 'button'; b.className = 'nier-button';
      b.innerHTML = `<span class="sq"></span>${escapeHtml(a.label)}`;
      b.onclick = () => { $('dialog').hidden = true; resolve(a.value); };
      return b;
    }));
    $('dialog').hidden = false; $('dialogActions').firstElementChild?.focus();
  });
}

/* ---------- state ---------- */
const state = {
  book: null, index: 0, playing: false, timer: 0,
  wpm: clampWpm(Number(prefs.get('wpm', 300))),
  mode: ['single', 'flow', 'pages'].includes(prefs.get('mode')) ? prefs.get('mode') : 'single',
  lastReadingMode: 'single', night: prefs.get('night') === 'true', glide: prefs.get('glide') === 'true',
  progress: null, saveTimer: 0, suppressClick: false,
  ctxOpacity: Math.max(0, Math.min(80, Number(prefs.get('ctxOpacity', 0)) || 0)), burst: null, session: null,
  paraOpacity: Math.max(0, Math.min(80, Number(prefs.get('paraOpacity', 30)))),
  pauses: Math.max(0.5, Math.min(2.5, Number(prefs.get('pauses', 1)) || 1)),
  flowStyle: prefs.get('flowStyle') === 'calm' ? 'calm' : 'fixed', ticks: prefs.get('ticks', 'true') === 'true',
  font: prefs.get('font', 'zen'), textSize: Number(prefs.get('textSize', 100)) || 100, spacing: Number(prefs.get('spacing', 0)) || 0,
  align: prefs.get('align2', 'anchor') === 'center' ? 'center' : 'anchor', // default: red letter fixed at the centre
  focus: FOCUS_MODES.includes(prefs.get('focus')) ? prefs.get('focus') : 'middle',
  scrubbing: false, scrubTimer: 0, lastStop: 0, // 0 = app just opened → full ease-in
};
if (state.mode !== 'pages') state.lastReadingMode = state.mode;
function clampWpm(v) { return Number.isFinite(v) ? Math.max(100, Math.min(900, Math.round(v / 25) * 25)) : 300; }

const flow = createFlow($('flowView'), $('flowText'));
const pages = createPages($('pagesText'));

/* ---------- drawing ---------- */
function render({ scrollPages = false, animate = false } = {}) {
  const book = state.book;
  if (!book) return;
  const i = state.index, word = book.words[i];
  const para = book.paras[findByStart(book.paras, i)];
  const c = findByStart(book.chapters, i), chapter = book.chapters[c];
  if (state.mode === 'single') {
    const show = state.ctxOpacity > 0 || state.scrubbing; // stepping through words always shows them
    const prev = show && para && i > para.start ? book.words[i - 1] : '';
    const next = show && para && i < para.end - 1 ? book.words[i + 1] : '';
    $('singleWord').classList.toggle('heading', para?.kind === 'h');
    renderSingle($('singleWord'), word, prev, next, state.align === 'center');
    if (state.paraOpacity > 0 && !state.playing) renderContextParagraph($('contextPara'), book, i);
    else if (!state.playing) $('contextPara').innerHTML = '';
  }
  else if (state.mode === 'flow') flow.show(i, animate);
  else pages.show(i, { scroll: scrollPages });
  $('timeline').value = i;
  const pct = Math.floor((i / Math.max(1, book.words.length - 1)) * 100);
  $('progressText').textContent = `${pct}%`;
  $('chapterTitle').textContent = book.chapters.length > 1 ? chapter.title : '';
  $('positionText').textContent = `Word ${(i + 1).toLocaleString()} / ${book.words.length.toLocaleString()}`;
  // Time left uses the real timing (word lengths + pauses) at your current speed and pause setting.
  state.timeline ??= buildTimeline(book);
  const chapterLeft = timeBetween(state.timeline, i, chapter.end, state.wpm, state.pauses);
  const bookLeft = timeBetween(state.timeline, i, book.words.length, state.wpm, state.pauses);
  $('chapterProgress').textContent = book.chapters.length > 1 ? `Ch ${c + 1}/${book.chapters.length} · ${shortTime(chapterLeft)} left` : '';
  $('timeLeft').textContent = bookLeft > 30000 ? `Book ${shortTime(bookLeft)}` : 'Finished';
  if (c !== state.markedChapter) markChapter(c);
  scheduleSave();
}

const shortTime = ms => { const min = Math.max(1, Math.round(ms / 60000)); return min >= 60 ? `${Math.floor(min / 60)} h ${min % 60 ? `${min % 60} min` : ''}`.trim() : `${min} min`; };
function drawChapterMarks() {
  const book = state.book, box = $('chapterMarks'), band = $('currentChapterBand');
  box.replaceChildren(band);
  if (!book || book.chapters.length < 2) { band.style.width = '0'; return; }
  const total = Math.max(1, book.words.length - 1);
  for (const ch of book.chapters.slice(1)) { const mark = document.createElement('i'); mark.style.left = `${(ch.start / total) * 100}%`; box.append(mark); }
  state.markedChapter = -1;
}
function markChapter(c) {
  const book = state.book, ch = book.chapters[c], total = Math.max(1, book.words.length - 1), band = $('currentChapterBand');
  band.style.left = `${(ch.start / total) * 100}%`; band.style.width = `${((Math.min(ch.end, book.words.length) - ch.start) / total) * 100}%`;
  state.markedChapter = c;
}
function setMode(mode) {
  state.mode = mode; prefs.set('mode', mode);
  if (mode !== 'pages') state.lastReadingMode = mode;
  else stop();
  $('stage').className = `stage mode-${mode}`;
  document.body.classList.toggle('mode-is-flow', mode === 'flow');
  for (const b of $('modeChoices').children) b.classList.toggle('active', b.dataset.mode === mode);
  $('gestureHint').classList.remove('show');
  render({ scrollPages: true });
}

/* ---------- playback ---------- */
let wakeLock = null;
async function keepAwake(on) {
  try {
    if (on && !wakeLock && navigator.wakeLock) { wakeLock = await navigator.wakeLock.request('screen'); wakeLock.addEventListener?.('release', () => { wakeLock = null; }); }
    if (!on && wakeLock) { await wakeLock.release(); wakeLock = null; }
  } catch { wakeLock = null; }
}
function delayFor(i) {
  const book = state.book, para = book.paras[findByStart(book.paras, i)];
  const lastOfPara = para && i === para.end - 1;
  const ease = state.burst ? easeAt(state.burst.ease, i - state.burst.startIndex) : 1;
  return wordDelay(book.words[i], state.wpm, { paragraphEnd: lastOfPara && para.kind === 'p', heading: lastOfPara && para.kind === 'h', pauses: state.pauses, ease });
}
function tick() {
  if (state.index >= state.book.words.length - 1) { stop(); finishBook(); return; }
  state.index++;
  render({ animate: state.glide });
  state.timer = setTimeout(tick, delayFor(state.index));
}
function play() {
  if (!state.book || state.playing || state.mode === 'pages') return false;
  state.playing = true; flow.recenter(false); $('recenter').hidden = true;
  // Ease back in: the longer since you last read (on this device), the gentler the start.
  const away = state.lastStop ? Date.now() - state.lastStop : Infinity;
  state.burst = { bookId: state.book.id, start: Date.now(), startIndex: state.index, ease: easePlan(away) };
  $('stage').classList.add('reading');
  $('playIcon').textContent = '❚❚'; $('playText').textContent = 'Pause';
  state.timer = setTimeout(tick, delayFor(state.index));
  keepAwake(true);
  return true;
}
function stop() {
  if (state.playing) { saveNow(); endBurst(); state.lastStop = Date.now(); }
  state.playing = false; clearTimeout(state.timer); gestures.reset();
  clearTimeout(hudTimer); $('speedHud').classList.remove('show');
  $('stage').classList.remove('reading');
  if (state.book && state.mode === 'single') render(); // bring the paused paragraph back
  $('playIcon').textContent = '▶'; $('playText').textContent = 'Play';
  keepAwake(false);
}
function endBurst() {
  const b = state.burst; state.burst = null;
  if (!b || !state.book || b.bookId !== state.book.id) return;
  const words = state.index - b.startIndex, end = Date.now();
  if (words <= 0) return;
  state.session = { ...addBurst(state.session, { bookId: b.bookId, start: b.start, end, words, activeMs: end - b.start, wpmSetting: state.wpm }), device: deviceId() };
  store.putSession(state.session).catch(() => {});
}
function jump(i, opts) { if (!state.book) return; state.index = Math.max(0, Math.min(state.book.words.length - 1, i)); render(opts); }
function setWpm(v) {
  state.wpm = clampWpm(v); prefs.set('wpm', state.wpm);
  $('speed').value = state.wpm; $('speedOutput').value = state.wpm;
  if (state.book) render(); // the next word's timing picks up the new speed
}

/* ---------- saving your place ---------- */
function scheduleSave() { if (!state.saveTimer) state.saveTimer = setTimeout(saveNow, 1500); }
async function saveNow() {
  clearTimeout(state.saveTimer); state.saveTimer = 0;
  if (!state.book) return;
  const prev = state.progress?.id === state.book.id ? state.progress : {};
  if (prev.index === state.index) return;
  state.progress = { ...prev, id: state.book.id, index: state.index, total: state.book.words.length, updatedAt: Date.now(), dirty: true, device: deviceName(), tv: TOKENIZER_VERSION };
  try { await store.putProgress(state.progress); } catch { toast('Could not save your place on this device.', 'error'); }
}

/* ---------- gestures ---------- */
let hudTimer, hintTimer;
function hud(stateLabel, direction = 0, lockProgress = 0) {
  clearTimeout(hudTimer);
  $('speedHud').style.setProperty('--lock', String(gestures?.locked ? 1 : lockProgress));
  $('speedHudValue').textContent = state.wpm; $('speedHudState').textContent = stateLabel;
  const el = $('speedHud'); el.classList.add('show');
  el.classList.toggle('locked', gestures.locked); el.classList.toggle('faster', direction > 0); el.classList.toggle('slower', direction < 0);
}
const hideHud = ms => { clearTimeout(hudTimer); hudTimer = setTimeout(() => $('speedHud').classList.remove('show'), ms); };
function showHint() {
  if (state.mode === 'pages' || !state.book) return;
  $('gestureHint').classList.add('show'); clearTimeout(hintTimer);
  hintTimer = setTimeout(() => $('gestureHint').classList.remove('show'), 4500);
}
const vibrate = p => { try { navigator.vibrate?.(p); } catch { /* unsupported */ } };
const gestures = createGestures({
  isPlaying: () => state.playing, play, stop, getWpm: () => state.wpm, setWpm, mode: () => state.mode,
  pan: (dx, dy) => { stop(); $('recenter').hidden = !flow.pan(dx, dy); },
  sentence: d => { if (state.book) jump(stepSentence(state.book, state.index, d)); },
  scrub: n => {
    if (!state.book) return;
    const before = state.index;
    jump(state.index + n);
    if (state.index !== before) sound.step(Math.abs(state.index - before));
  },
  scrubbing: active => {
    clearTimeout(state.scrubTimer);
    if (active) { state.scrubbing = true; render(); }
    else state.scrubTimer = setTimeout(() => { state.scrubbing = false; render(); }, 1500); // neighbours linger briefly
  },
  define: () => define(state.index),
  feedback: e => {
    if (e.type === 'hold') { vibrate(8); hud('HOLD · ▲ LOCK'); prefs.set('hintSeen', 'true'); $('gestureHint').classList.remove('show'); }
    else if (e.type === 'adjust') hud(e.locked ? 'LOCKED' : e.lockProgress >= 0.5 ? 'KEEP GOING ▲' : 'HOLD · ▲ LOCK', e.direction, e.lockProgress);
    else if (e.type === 'speed') sound.speed(e.direction);
    else if (e.type === 'nearLock') sound.nearLock();
    else if (e.type === 'lock') sound.lock();
    else if (e.type === 'locked') { hud('LOCKED · TAP TO STOP'); hideHud(1800); }
    else if (e.type === 'release') hideHud(700);
    else if (e.type === 'stopped') { hud('STOPPED'); hideHud(900); }
    else if (e.type === 'tap' && state.mode === 'single') showHint();
  },
});
const stage = $('stage');
const capture = id => { try { stage.setPointerCapture(id); } catch { /* gone */ } };
stage.addEventListener('contextmenu', e => { if (state.mode !== 'pages') e.preventDefault(); });
stage.addEventListener('pointerdown', e => {
  if (!state.book || (e.button || 0) > 0 || e.target.closest('button, a, input')) return;
  if (gestures.down(e.clientX, e.clientY, e.pointerId)) capture(e.pointerId);
});
stage.addEventListener('pointermove', e => gestures.move(e.clientX, e.clientY, e.pointerId));
stage.addEventListener('pointerup', e => { state.suppressClick = gestures.up(e.clientX, e.clientY, e.pointerId).suppressClick; setTimeout(() => { state.suppressClick = false; }, 0); });
stage.addEventListener('pointercancel', e => gestures.up(e.clientX, e.clientY, e.pointerId, true));
// Pointer capture makes the click land on the stage, so find the word under the finger ourselves.
stage.addEventListener('click', e => {
  if (state.suppressClick || state.mode !== 'flow') return;
  const el = document.elementFromPoint(e.clientX, e.clientY)?.closest?.('#flowText [data-i]');
  if (!el) return;
  const i = +el.dataset.i, now = Date.now();
  if (lastFlowTap.i === i && now - lastFlowTap.t < 450) { lastFlowTap = {}; define(i); return; } // double-tap: dictionary
  lastFlowTap = { i, t: now };
  stop(); jump(i);
});
let lastFlowTap = {};
$('flowView').addEventListener('wheel', e => { e.preventDefault(); stop(); $('recenter').hidden = !flow.pan(-e.deltaX, -e.deltaY * (e.deltaMode === 1 ? 40 : 1)); }, { passive: false });
$('recenter').onclick = () => { flow.recenter(); $('recenter').hidden = true; };
$('pagesText').addEventListener('click', e => {
  const nav = e.target.closest('[data-chapter]');
  if (nav) { jump(state.book.chapters[+nav.dataset.chapter].start, { scrollPages: true }); return; }
  const w = e.target.closest('[data-i]');
  if (w) { state.index = +w.dataset.i; setMode(state.lastReadingMode); }
});
$('pagesText').addEventListener('contextmenu', e => { const w = e.target.closest('[data-i]'); if (w) { e.preventDefault(); define(+w.dataset.i); } });
new ResizeObserver(() => flow.reposition()).observe($('flowView'));
/* Centre the word on the whole SCREEN, not just the space between the top and bottom bars (they differ in height). */
function centreOnScreen() {
  const r = $('stage').getBoundingClientRect();
  $('singleView').style.setProperty('--screen-shift', `${Math.round(innerHeight / 2 - (r.top + r.height / 2))}px`);
}
new ResizeObserver(() => { centreOnScreen(); if (state.mode === 'single' && state.book) fitSingle($('singleWord')); }).observe($('singleView'));
addEventListener('resize', centreOnScreen);
document.fonts?.ready?.then(() => flow.reposition());

/* ---------- opening books ---------- */
async function openBook(id, message = '') {
  stop(); await saveNow();
  const book = await store.getBook(id);
  if (!book) { toast('That book is no longer on this device.', 'error'); return; }
  state.book = book; state.timeline = null; state.progress = (await store.getProgress(id)) || null;
  state.index = Math.min(state.progress?.index || 0, book.words.length - 1);
  flow.setBook(book); pages.setBook(book);
  $('bookTitle').textContent = book.title; document.title = `${book.title} — Stillword`;
  $('timeline').max = book.words.length - 1; drawChapterMarks();
  document.body.classList.add('has-book'); prefs.set('lastBook', id);
  state.session = null; closeMenu(); setMode(state.mode); renderBookPage();
  const parts = [message || book.title, state.index ? `resumed at ${Math.floor(state.index / Math.max(1, book.words.length - 1) * 100)}%` : ''].filter(Boolean);
  toast(parts.join(' · '), 'success', 3600);
  if (prefs.get('hintSeen') !== 'true') setTimeout(showHint, 3800);
}

async function importFile(file) {
  if (!file) return;
  if (!formatOf(file)) { toast('Please choose a PDF or EPUB file.', 'error'); return; }
  stop();
  toast(`Importing “${file.name}”…`, '', 600000);
  try {
    const buffer = await file.arrayBuffer();
    const id = await bookId(buffer);
    if (await store.getBook(id)) { await openBook(id, 'Already in your library · opened'); return; }
    const book = await importBook(file, buffer, (n, total) => { if (n % 5 === 0 || n === total) toast(`Reading page ${n} of ${total}…`, '', 600000); });
    await store.saveBook(book, file);
    store.keepStorage();
    await openBook(book.id, `Book loaded · ${book.words.length.toLocaleString()} words · ${book.chapters.length} part${book.chapters.length === 1 ? '' : 's'}`);
    if (autoSyncReady()) runSync({ quiet: true });
  } catch (error) {
    console.error(error);
    toast(error.message === 'NO_TEXT' ? 'No text found. This may be a scanned PDF that needs OCR first.' : `Could not import: ${error.message}`, 'error', 6000);
  }
}
$('fileInput').onchange = e => { importFile(e.target.files[0]); e.target.value = ''; };
$('openFromEmpty').onclick = $('openBook').onclick = () => $('fileInput').click();
document.addEventListener('dragover', e => { e.preventDefault(); document.body.classList.add('dragging'); });
document.addEventListener('dragleave', e => { if (!e.relatedTarget) document.body.classList.remove('dragging'); });
document.addEventListener('drop', e => { e.preventDefault(); document.body.classList.remove('dragging'); importFile(e.dataTransfer?.files?.[0]); });

/* ---------- menu ---------- */
function openMenu(page) { document.body.classList.add('menu-open'); $('menuButton').setAttribute('aria-expanded', 'true'); if (page) showPage(page); }
function closeMenu() { document.body.classList.remove('menu-open'); $('menuButton').setAttribute('aria-expanded', 'false'); }
function showPage(page) {
  document.querySelectorAll('.menu-tabs [data-page]').forEach(b => b.classList.toggle('active', b.dataset.page === page));
  document.querySelectorAll('.menu-page').forEach(p => p.classList.toggle('active', p.dataset.page === page));
  if (page === 'library') renderLibrary();
  if (page === 'book') renderBookPage();
}
$('menuButton').onclick = () => (document.body.classList.contains('menu-open') ? closeMenu() : openMenu());
$('menuClose').onclick = $('menuBackdrop').onclick = closeMenu;
$('hudTitle').onclick = () => { if (state.book) openMenu('book'); };
document.querySelectorAll('.menu-tabs [data-page]').forEach(b => { b.onclick = () => showPage(b.dataset.page); });
$('modeChoices').onclick = e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); };
$('playButton').onclick = () => (state.playing ? stop() : play());
$('prevSentence').onclick = () => state.book && jump(stepSentence(state.book, state.index, -1));
$('nextSentence').onclick = () => state.book && jump(stepSentence(state.book, state.index, 1));
$('speed').oninput = e => setWpm(+e.target.value);
$('timeline').oninput = e => { stop(); jump(+e.target.value); };
function setNight(on) { state.night = on; prefs.set('night', on); document.body.classList.toggle('night', on); $('nightToggle').classList.toggle('active', on); document.querySelector('meta[name="theme-color"]').content = on ? '#000000' : '#e6e1cd'; }
function setGlide(on) { state.glide = on; prefs.set('glide', on); $('glideToggle').classList.toggle('active', on); }
$('nightToggle').onclick = () => setNight(!state.night);
$('glideToggle').onclick = () => setGlide(!state.glide);
/** 0 = plain one word; 5–80 = how visible the previous/next words are. */
function setCtxOpacity(v) {
  state.ctxOpacity = v; prefs.set('ctxOpacity', v);
  $('ctxOpacity').value = v; $('ctxOpacityOutput').value = v ? `${v}%` : 'Off';
  $('singleWord').style.setProperty('--ctx-opacity', String(v / 100));
  render();
}
$('ctxOpacity').oninput = e => setCtxOpacity(+e.target.value);
function setParaOpacity(v) {
  state.paraOpacity = v; prefs.set('paraOpacity', v);
  $('paraOpacity').value = v; $('paraOpacityOutput').value = v ? `${v}%` : 'Off';
  $('contextPara').style.setProperty('--para-opacity', String(v / 100));
  render();
}
$('paraOpacity').oninput = e => setParaOpacity(+e.target.value);
function setFocus(mode) {
  state.focus = mode; prefs.set('focus', mode); setFocusMode(mode);
  for (const b of $('focusChoices').children) b.classList.toggle('active', b.dataset.focus === mode);
  flow.setBook(state.book); pages.setBook(state.book); render(); // redraw everything with the new red letters
}
$('focusChoices').onclick = e => { const b = e.target.closest('[data-focus]'); if (b) setFocus(b.dataset.focus); };
function setAlign(a) {
  state.align = a; prefs.set('align2', a);
  for (const b of $('alignChoices').children) b.classList.toggle('active', b.dataset.align === a);
  render();
}
$('alignChoices').onclick = e => { const b = e.target.closest('[data-align]'); if (b) setAlign(b.dataset.align); };
const PAUSE_NAMES = { 0.5: 'Light', 0.75: 'Lighter', 1: 'Normal', 1.25: 'Longer', 1.5: 'Long', 1.75: 'Longer still', 2: 'Very long', 2.25: 'Very long', 2.5: 'Longest' };
function setPauses(v) { state.pauses = v; prefs.set('pauses', v); $('pauses').value = v; $('pausesOutput').value = `${PAUSE_NAMES[v] || ''} ×${v}`; render(); }
$('pauses').oninput = e => setPauses(+e.target.value);
function setFlowStyle(style) {
  state.flowStyle = style; prefs.set('flowStyle', style);
  for (const b of $('flowChoices').children) b.classList.toggle('active', b.dataset.flow === style);
  $('glideToggle').disabled = style === 'calm';
  flow.setCalm(style === 'calm');
}
$('flowChoices').onclick = e => { const b = e.target.closest('[data-flow]'); if (b) setFlowStyle(b.dataset.flow); };
function setTicks(on) { state.ticks = on; prefs.set('ticks', on); $('tickToggle').classList.toggle('active', on); $('tickToggle').setAttribute('aria-pressed', String(on)); }
$('tickToggle').onclick = () => { setTicks(!state.ticks); if (state.ticks) sound.lock(); };
const FONTS = { zen: 'var(--font)', opendyslexic: '"OpenDyslexic", var(--font)', atkinson: '"Atkinson Hyperlegible", var(--font)', lexend: '"Lexend", var(--font)', literata: '"Literata", Georgia, serif' };
function setText({ font = state.font, size = state.textSize, spacing = state.spacing } = {}) {
  if (!FONTS[font]) font = 'zen';
  Object.assign(state, { font, textSize: size, spacing });
  prefs.set('font', font); prefs.set('textSize', size); prefs.set('spacing', spacing);
  const root = document.documentElement.style;
  root.setProperty('--read-font', FONTS[font]); root.setProperty('--read-scale', String(size / 100)); root.setProperty('--read-spacing', `${spacing / 100}em`);
  for (const b of $('fontChoices').children) b.classList.toggle('active', b.dataset.font === font);
  $('textSize').value = size; $('textSizeOutput').value = `${size}%`;
  $('letterSpacing').value = spacing; $('letterSpacingOutput').value = spacing ? `+${spacing}%` : 'Normal';
  const family = { zen: 'Zen Kaku', opendyslexic: 'OpenDyslexic', atkinson: 'Atkinson Hyperlegible', lexend: 'Lexend', literata: 'Literata' }[font];
  document.fonts?.load?.(`500 40px "${family}"`).then(() => { render(); flow.reposition(); }, () => {});
  render(); flow.reposition();
}
$('fontChoices').onclick = e => { const b = e.target.closest('[data-font]'); if (b) setText({ font: b.dataset.font }); };
$('textSize').oninput = e => setText({ size: +e.target.value });
$('letterSpacing').oninput = e => setText({ spacing: +e.target.value });

/* Sounds + vibration (Menu → Read → Sounds & vibration). Short, soft, mechanical — like a dial clicking. */
let audio = null, lastBlip = 0;
function blip(from, to, { at = 0, length = 0.045, volume = 0.09 } = {}) {
  try {
    const a = ctx(), t = a.currentTime + at;
    const osc = a.createOscillator(), gain = a.createGain(), filter = a.createBiquadFilter();
    osc.type = 'triangle'; osc.frequency.setValueAtTime(from, t); osc.frequency.exponentialRampToValueAtTime(to, t + length * 0.7);
    filter.type = 'lowpass'; filter.frequency.value = 2800;
    gain.gain.setValueAtTime(0.0001, t); gain.gain.exponentialRampToValueAtTime(volume, t + 0.003); gain.gain.exponentialRampToValueAtTime(0.0001, t + length);
    osc.connect(filter).connect(gain).connect(a.destination);
    osc.start(t); osc.stop(t + length + 0.01);
  } catch { /* audio unavailable */ }
}
function ctx() { audio ??= new (window.AudioContext || window.webkitAudioContext)(); if (audio.state === 'suspended' && !(audio instanceof OfflineAudioContext)) audio.resume(); return audio; }
/** short filtered noise burst: the "click" of a mechanism */
function noise({ at = 0, length = 0.015, freq = 3000, volume = 0.2 }) {
  try {
    const a = ctx(), t = a.currentTime + at, frames = Math.ceil(a.sampleRate * length);
    const buf = a.createBuffer(1, frames, a.sampleRate), data = buf.getChannelData(0);
    for (let i = 0; i < frames; i++) data[i] = (Math.random() * 2 - 1) * (1 - i / frames) ** 2;
    const src = a.createBufferSource(), bp = a.createBiquadFilter(), g = a.createGain();
    src.buffer = buf; bp.type = 'bandpass'; bp.frequency.value = freq; bp.Q.value = 1.2; g.gain.value = volume;
    src.connect(bp).connect(g).connect(a.destination); src.start(t);
  } catch { /* audio unavailable */ }
}
/** low falling sine: the weight of something latching */
function thud({ at = 0, from = 180, to = 60, length = 0.1, volume = 0.3 }) {
  try {
    const a = ctx(), t = a.currentTime + at, o = a.createOscillator(), g = a.createGain();
    o.type = 'sine'; o.frequency.setValueAtTime(from, t); o.frequency.exponentialRampToValueAtTime(to, t + length);
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + 0.004); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    o.connect(g).connect(a.destination); o.start(t); o.stop(t + length + 0.02);
  } catch { /* audio unavailable */ }
}
/** soft bell: sine + quiet overtone, long gentle decay */
function bell({ at = 0, freq = 1320, length = 0.5, volume = 0.04 }) {
  try {
    const a = ctx(), t = a.currentTime + at, g = a.createGain();
    g.gain.setValueAtTime(0.0001, t); g.gain.exponentialRampToValueAtTime(volume, t + 0.006); g.gain.exponentialRampToValueAtTime(0.0001, t + length);
    g.connect(a.destination);
    for (const [mult, level] of [[1, 1], [2.76, 0.18]]) {
      const o = a.createOscillator(), og = a.createGain();
      o.type = 'sine'; o.frequency.value = freq * mult; og.gain.value = level;
      o.connect(og).connect(g); o.start(t); o.stop(t + length + 0.02);
    }
  } catch { /* audio unavailable */ }
}
const buzz = pattern => { try { navigator.vibrate?.(pattern); } catch { /* unsupported */ } };
const sound = {
  /** stepping through words while stopped */
  step(count = 1) {
    if (!state.ticks) return;
    const now = performance.now(); if (now - lastBlip < 28) return; lastBlip = now; // fast drags: don't machine-gun
    buzz(count > 3 ? 8 : 5); blip(1500, 650);
  },
  /** each 25 wpm step while sliding: higher click = faster, lower = slower */
  speed(direction) {
    if (!state.ticks) return;
    buzz(6); direction > 0 ? blip(2100, 1300, { volume: 0.08 }) : blip(900, 520, { volume: 0.08 });
  },
  /** halfway to the lock: a soft rising nudge */
  nearLock() { if (!state.ticks) return; buzz(10); blip(700, 1050, { length: 0.08, volume: 0.06 }); },
  /** locked: a mechanical "ka-chunk" — click, low latch thud, second click, then a soft two-note chime */
  lock() {
    if (!state.ticks) return;
    buzz([10, 35, 28]);
    noise({ at: 0, length: 0.012, freq: 3200, volume: 0.13 });        // ka-
    thud({ at: 0.004, from: 190, to: 62, length: 0.11, volume: 0.15 }); // (weight)
    noise({ at: 0.07, length: 0.018, freq: 2200, volume: 0.16 });       // -chunk
    thud({ at: 0.072, from: 150, to: 48, length: 0.14, volume: 0.18 });
    bell({ at: 0.11, freq: 1318.5, length: 0.55, volume: 0.035 });      // E6
    bell({ at: 0.15, freq: 1975.5, length: 0.6, volume: 0.028 });       // B6: a fifth above, sounds "settled"
  },
};

function renderContents() {
  const list = $('contentsList'), book = state.book;
  if (!book) return;
  const current = findByStart(book.chapters, state.index);
  list.replaceChildren(...book.chapters.map((ch, c) => {
    const b = document.createElement('button'); b.type = 'button'; b.className = `nier-button row-button${c === current ? ' active' : ''}`;
    const pct = Math.floor(ch.start / Math.max(1, book.words.length - 1) * 100);
    b.innerHTML = `<span class="sq"></span><span class="label">${escapeHtml(ch.title)}</span><span class="side">${pct}%</span>`;
    b.onclick = () => { stop(); jump(ch.start, { scrollPages: true }); closeMenu(); toast(ch.title); };
    return b;
  }));
}
const fmtDate = t => new Date(t).toLocaleDateString([], { day: 'numeric', month: 'short', year: 'numeric' });
const fmtDay = key => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d).toLocaleDateString([], { day: 'numeric', month: 'short' }); };
async function bookStats() {
  const book = state.book;
  // Close the current burst so stats include it; keep reading at full speed (no new ease-in).
  endBurst(); if (state.playing) state.burst = { bookId: book.id, start: Date.now(), startIndex: state.index, ease: { words: 0, startSpeed: 1 } };
  const sessions = await store.listSessions(book.id).catch(() => []);
  const lookups = dict.listWords().filter(w => w.bookId === book.id).length;
  return computeStats(sessions, { totalWords: book.words.length, index: state.index, addedAt: book.addedAt, lookups, finishedAt: state.progress?.finishedAt });
}
function statsHtml(st) {
  const cell = (k, v, sub = '') => `<div class="stat"><span class="k">${k}</span><span class="v">${v}</span>${sub ? `<span class="s">${sub}</span>` : ''}</div>`;
  const parts = [];
  if (st.trend) parts.push(`<p class="trend ${st.trend.change >= 0 ? 'up' : ''}">${st.trend.change >= 0 ? '▲' : '▼'} ${Math.abs(st.trend.change)}% ${st.trend.change >= 0 ? 'faster' : 'slower'} than your first sessions (${st.trend.first} → ${st.trend.last} wpm)</p>`);
  parts.push('<div class="stat-grid">',
    cell('Progress', `${Math.floor(st.progress * 100)}%`, st.finishedAt ? `finished ${fmtDate(st.finishedAt)}` : st.minutesLeft ? `about ${formatDuration(st.minutesLeft * 60000)} left at your pace` : ''),
    cell('Started', st.started ? fmtDate(st.started) : '—', st.lastRead ? `last read ${fmtDate(st.lastRead)}` : ''),
    cell('Time reading', st.activeMs ? formatDuration(st.activeMs) : '—', `${st.sessions} session${st.sessions === 1 ? '' : 's'} · ${st.daysRead} day${st.daysRead === 1 ? '' : 's'}`),
    cell('Real speed', st.avgWpm ? `${st.avgWpm} wpm` : '—', 'words ÷ time on screen'),
    cell('Best day', st.bestDay ? `${st.bestDay.words.toLocaleString()} words` : '—', st.bestDay ? fmtDay(st.bestDay.day) : ''),
    cell('Biggest session', st.bestSession ? `${st.bestSession.words.toLocaleString()} words` : '—', st.bestSession ? fmtDate(st.bestSession.start) : ''),
    cell('Longest session', st.longestSession ? formatDuration(st.longestSession.activeMs) : '—', st.longestSession ? fmtDate(st.longestSession.start) : ''),
    cell('Words looked up', String(st.lookups), st.words ? `1 every ${Math.round(st.words / Math.max(1, st.lookups)).toLocaleString()} words` : ''),
    '</div>');
  const series = st.speedSeries.slice(-30);
  if (series.length >= 2) {
    const max = Math.max(...series.map(p => p.wpm)), w = 300, h = 70, bw = w / series.length;
    const bars = series.map((p, k) => `<rect class="${k === series.length - 1 ? 'last' : ''}" x="${(k * bw + 1).toFixed(1)}" y="${(h - (p.wpm / max) * (h - 4)).toFixed(1)}" width="${Math.max(1, bw - 2).toFixed(1)}" height="${((p.wpm / max) * (h - 4)).toFixed(1)}"><title>${p.wpm} wpm · ${fmtDate(p.start)}</title></rect>`).join('');
    parts.push(`<svg class="speed-chart" viewBox="0 0 ${w} ${h}" preserveAspectRatio="none" role="img" aria-label="Real reading speed per session">${bars}</svg><div class="chart-label"><span>Speed per session</span><span>max ${max} wpm</span></div>`);
  }
  return parts.join('');
}
async function renderBookPage() {
  const book = state.book;
  if (!book) return;
  $('contentsHeading').textContent = book.title;
  renderContents();
  $('statsBox').innerHTML = statsHtml(await bookStats());
  renderWords();
}
function renderWords() {
  const list = $('wordsList'), words = dict.listWords().filter(w => w.bookId === state.book?.id);
  if (!words.length) { list.innerHTML = '<p class="menu-note">None yet. Flick down on a word to look it up.</p>'; return; }
  list.replaceChildren(...words.map(w => {
    const row = document.createElement('div'); row.className = 'word-item';
    const b = document.createElement('button'); b.type = 'button'; b.className = 'nier-button row-button';
    const known = dict.cached(w.word);
    b.innerHTML = `<span class="sq"></span><span class="label">${escapeHtml(w.word)}</span><span class="side">${known?.status === 'ok' ? '' : known?.status === 'notfound' ? 'not found' : 'to look up'}</span>`;
    b.onclick = () => showDefinition(w.word, w.context);
    const x = document.createElement('button'); x.type = 'button'; x.className = 'nier-button remove'; x.textContent = '×'; x.setAttribute('aria-label', `Remove ${w.word}`);
    x.onclick = () => { dict.removeWord(w.word, w.bookId); renderWords(); };
    row.append(b, x); return row;
  }));
}

/* ---------- dictionary ---------- */
function sentenceAround(i) {
  const book = state.book, s0 = sentenceStart(book, i);
  let e = i; while (e < book.words.length - 1 && e - s0 < 40 && !/[.!?…]["'”’»)\]]*$/.test(book.words[e])) e++;
  return book.words.slice(Math.max(s0, i - 25), e + 1).map((w, k, arr) => (Math.max(s0, i - 25) + k === i ? `\u0001${w}\u0002` : w)).join(' ');
}
function define(i) {
  if (!state.book) return;
  stop();
  const word = dict.cleanWord(state.book.words[i]);
  if (!word) { toast('Nothing to look up there.'); return; }
  const context = sentenceAround(i);
  dict.saveWord({ word, bookId: state.book.id, bookTitle: state.book.title, context, index: i });
  showDefinition(word, context);
}
async function showDefinition(word, context = '') {
  $('defineWord').textContent = word;
  $('defineContext').innerHTML = escapeHtml(context).replace('\u0001', '<mark>').replace('\u0002', '</mark>');
  $('defineLink').href = dict.wiktionaryUrl(word);
  $('defineBody').innerHTML = '<p class="menu-note">Looking up…</p>';
  $('defineSheet').hidden = false;
  const r = await dict.lookup(word);
  if ($('defineWord').textContent !== word) return; // another word was opened meanwhile
  if (r.status === 'ok') {
    $('defineLink').href = dict.wiktionaryUrl(word, r.title);
    $('defineBody').innerHTML = r.entries.map(g => `<div class="define-group"><h4>${escapeHtml(g.language)} · ${escapeHtml(g.partOfSpeech)}</h4><ol>${g.definitions.map(d => `<li>${escapeHtml(d.text)}${d.example ? `<span class="ex">${escapeHtml(d.example)}</span>` : ''}</li>`).join('')}</ol></div>`).join('');
  } else {
    $('defineBody').innerHTML = `<p class="menu-note">${r.status === 'offline' ? 'You’re offline. The word is saved in Book → Words you looked up, and its meaning will be fetched next time you’re online.' : r.status === 'notfound' ? 'No entry found for this word. It’s saved in your word list; try Wiktionary for other spellings.' : 'The dictionary didn’t answer. The word is saved; try again later.'}</p>`;
  }
  if (document.querySelector('.menu-page.active')?.dataset.page === 'book') renderWords();
}
const closeDefine = () => { $('defineSheet').hidden = true; };
$('defineClose').onclick = closeDefine;
$('defineSheet').addEventListener('click', e => { if (e.target === $('defineSheet')) closeDefine(); });
window.addEventListener('online', () => dict.fillMissing().catch(() => {}));

/* ---------- finishing a book ---------- */
async function finishBook() {
  if (!state.book) return;
  if (!state.progress?.finishedAt) {
    state.progress = { ...(state.progress || {}), id: state.book.id, index: state.index, total: state.book.words.length, finishedAt: Date.now(), updatedAt: Date.now(), dirty: true };
    await store.putProgress(state.progress).catch(() => {});
  }
  const st = await bookStats();
  const lines = [
    st.started && `Started ${fmtDate(st.started)} · finished ${fmtDate(st.finishedAt || Date.now())}`,
    st.activeMs && `${formatDuration(st.activeMs)} of reading over ${st.daysRead} day${st.daysRead === 1 ? '' : 's'}`,
    st.avgWpm && `Real speed ${st.avgWpm} wpm${st.trend ? ` (${st.trend.change >= 0 ? '+' : ''}${st.trend.change}% from your first sessions)` : ''}`,
    st.bestDay && `Best day: ${st.bestDay.words.toLocaleString()} words on ${fmtDay(st.bestDay.day)}`,
    `${st.lookups} word${st.lookups === 1 ? '' : 's'} looked up`,
  ].filter(Boolean).join('\n');
  const next = await ask(`Finished: ${state.book.title}`, lines, [{ label: 'See all stats', value: 'stats' }, { label: 'Close', value: 'close' }]);
  if (next === 'stats') openMenu('book');
}

async function renderLibrary() {
  const list = $('libraryList');
  try {
    const [metas, progress] = await Promise.all([store.listMeta(), store.listProgress()]);
    const pos = new Map(progress.map(p => [p.id, p]));
    metas.sort((a, b) => (pos.get(b.id)?.updatedAt || b.addedAt) - (pos.get(a.id)?.updatedAt || a.addedAt));
    if (!metas.length) { list.innerHTML = '<p class="menu-note">No books yet.</p>'; return; }
    list.replaceChildren(...metas.map(m => {
      const row = document.createElement('div'); row.className = 'library-item';
      const open = document.createElement('button'); open.type = 'button'; open.className = `nier-button row-button${m.id === state.book?.id ? ' active' : ''}`;
      const pct = Math.floor(((pos.get(m.id)?.index || 0) / Math.max(1, m.wordCount - 1)) * 100);
      open.innerHTML = `<span class="sq"></span><span class="label">${escapeHtml(m.title)}</span><span class="side">${pct}%</span>`;
      open.onclick = () => openBook(m.id, 'Opened');
      const remove = document.createElement('button'); remove.type = 'button'; remove.className = 'nier-button remove'; remove.textContent = '×'; remove.setAttribute('aria-label', `Remove ${m.title} from this device`);
      remove.onclick = async () => {
        const ok = await ask('Remove from this device?', `“${m.title}” will be removed from this device only. If it was synced, it stays in your Google Drive and can come back with the next sync.`, [{ label: 'Remove from this device', value: true }, { label: 'Cancel', value: false }]);
        if (!ok) return;
        await store.removeBook(m.id);
        if (state.book?.id === m.id) { stop(); state.book = null; document.body.classList.remove('has-book'); $('bookTitle').textContent = 'Stillword'; $('chapterTitle').textContent = ''; $('progressText').textContent = ''; }
        renderLibrary();
      };
      row.append(open, remove);
      return row;
    }));
    const estimate = await navigator.storage?.estimate?.();
    const persisted = await navigator.storage?.persisted?.();
    $('storageNote').textContent = `${metas.length} book${metas.length === 1 ? '' : 's'}${estimate ? ` · ${(estimate.usage / 1048576).toFixed(0)} MB used` : ''}${persisted ? ' · protected from automatic clean-up' : ''}`;
  } catch { list.innerHTML = '<p class="menu-note">Could not open this device’s book storage.</p>'; }
}

/* ---------- sync ---------- */
const deviceName = () => prefs.get('device') || (/Android|iPad|Mobile/i.test(navigator.userAgent) ? 'Tablet' : 'Computer');
/** A random id for this device (not its name, which you can change). */
function deviceId() {
  let id = prefs.get('deviceId');
  if (!id) { id = [...crypto.getRandomValues(new Uint8Array(8))].map(b => b.toString(16).padStart(2, '0')).join(''); prefs.set('deviceId', id); }
  return id;
}
/** Stats + looked-up words, exchanged as one journal file per device. */
function journalSync() {
  let seen = {}; try { seen = JSON.parse(prefs.get('journalSeen', '{}')); } catch { /* reset */ }
  return {
    deviceId: deviceId(), seen, lastUploaded: prefs.get('journalUploaded', ''),
    build: async () => buildJournal({ deviceId: deviceId(), device: deviceName(), sessions: await store.listSessions(), words: dict.listWords(), removed: dict.listRemoved() }),
    apply: async journals => {
      if (!journals.length) return { sessions: 0, words: 0 };
      const local = await store.listSessions();
      const byId = new Map(local.map(x => [x.id, x]));
      const fresh = sessionsToStore(byId, journals.flatMap(j => (j.sessions || []).map(x => ({ ...x, device: x.device || j.deviceId }))));
      for (const x of fresh) await store.putSession(x);
      const before = dict.listWords().length;
      const merged = mergeWords([dict.listWords(), ...journals.map(j => j.words)], [dict.listRemoved(), ...journals.map(j => j.removed)]);
      dict.setWordState(merged);
      return { sessions: fresh.length, words: Math.max(0, merged.words.length - before) };
    },
    remember: (nextSeen, uploaded) => { prefs.set('journalSeen', JSON.stringify(nextSeen)); prefs.set('journalUploaded', uploaded); },
  };
}
$('deviceName').value = deviceName();
$('deviceName').onchange = e => prefs.set('device', e.target.value.trim() || deviceName());
$('autoSync').checked = prefs.get('autoSync', 'true') === 'true';
$('autoSync').onchange = e => prefs.set('autoSync', e.target.checked);
const drive = createDrive(auth.getToken);
let syncing = false;
const autoSyncReady = () => $('autoSync').checked && !!auth.getToken() && navigator.onLine && !syncing;
const syncStatus = t => { $('syncStatus').textContent = t; };

async function runSync({ quiet = false } = {}) {
  if (syncing) return;
  if (!navigator.onLine) { syncStatus('Offline. Your books and places are saved on this device; sync when you’re back online.'); if (!quiet) toast('Offline — sync later.'); return; }
  syncing = true; $('syncButton').disabled = true;
  try {
    const { email } = await auth.connect({ hint: prefs.get('account', '') });
    const bound = prefs.get('account');
    if (bound !== email) {
      const ok = await ask('Sync with this account?', bound ? `This device used to sync with ${bound}.\nNow signed in as ${email}.\n\nSync this device’s library with ${email}?` : `Your library will sync with the Google Drive of\n${email}.\n\nUse the same account on your other device.`, [{ label: `Yes, use ${email}`, value: true }, { label: 'Cancel', value: false }]);
      if (!ok) { syncStatus('Sync cancelled.'); return; }
      prefs.set('account', email);
    }
    $('disconnectButton').hidden = false;
    await saveNow();
    const summary = await syncAll({
      drive, store, device: deviceName(), status: syncStatus, journal: journalSync(),
      mapRemote: async (id, remote) => { const b = await store.getBook(id); const i = b?.legacyMap?.[remote.index]; return i === undefined ? remote : { ...remote, index: i, tv: TOKENIZER_VERSION }; },
      importRemote: async (f, buffer) => {
        const id = await bookId(buffer);
        if (id !== f.appProperties.bookId) throw new Error('A downloaded book was damaged. Try syncing again.');
        const name = f.appProperties.fileName || `${f.appProperties.title || 'book'}.${f.appProperties.format || 'pdf'}`;
        const file = new File([buffer], name, { type: f.appProperties.format === 'epub' ? 'application/epub+zip' : 'application/pdf' });
        await store.saveBook(await importBook(file, buffer), file);
      },
      askConflict: async (meta, local, remote) => {
        const pct = p => `${Math.floor((p.index / Math.max(1, (meta?.wordCount || p.total || 1) - 1)) * 100)}%`;
        const when = t => new Date(t).toLocaleString([], { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' });
        return ask('Two reading positions', `“${meta?.title || 'A book'}” was read on both devices.\n\n${deviceName()}: ${pct(local)} (${when(local.updatedAt)})\n${remote.device || 'Other device'}: ${pct(remote)} (${when(remote.updatedAt)})`, [{ label: `Keep ${deviceName()} · ${pct(local)}`, value: 'local' }, { label: `Use ${remote.device || 'other device'} · ${pct(remote)}`, value: 'remote' }]);
      },
      onPulled: (id, index) => {
        if (state.book?.id !== id) return;
        state.progress = { ...(state.progress || {}), id, index, dirty: false };
        if (!state.playing) { jump(index); toast('Reading position updated from your other device.'); }
      },
    });
    const bits = [summary.uploaded && `${summary.uploaded} book${summary.uploaded === 1 ? '' : 's'} sent`, summary.downloaded && `${summary.downloaded} book${summary.downloaded === 1 ? '' : 's'} received`, summary.positions && `${summary.positions} position${summary.positions === 1 ? '' : 's'} updated`, summary.sessions && `${summary.sessions} reading session${summary.sessions === 1 ? '' : 's'}`, summary.words && `${summary.words} word${summary.words === 1 ? '' : 's'}`].filter(Boolean);
    dict.fillMissing().catch(() => {});
    if (state.book && document.querySelector('.menu-page.active')?.dataset.page === 'book') renderBookPage();
    syncStatus(`Synced with ${email} at ${new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}. ${bits.join(' · ') || 'Everything was already up to date.'}`);
    if (!quiet || bits.length) toast(`Sync complete${bits.length ? ` · ${bits.join(' · ')}` : ''}`, 'success');
    if (document.querySelector('.menu-page.active')?.dataset.page === 'library') renderLibrary();
    if (state.progress) state.progress = (await store.getProgress(state.progress.id)) || state.progress;
  } catch (error) {
    console.error(error);
    syncStatus(error.message);
    if (!quiet) toast(error.message, 'error', 5000);
  } finally { syncing = false; $('syncButton').disabled = false; }
}
$('syncButton').onclick = () => runSync();
$('disconnectButton').onclick = () => { auth.disconnect(); $('disconnectButton').hidden = true; syncStatus('Disconnected. Books stay on this device.'); };
setInterval(() => { if (autoSyncReady() && !state.playing) runSync({ quiet: true }); }, 3 * 60 * 1000);
window.addEventListener('online', () => { auth.prepareAuth(); if (autoSyncReady()) runSync({ quiet: true }); });

/* ---------- keyboard & lifecycle ---------- */
document.addEventListener('keydown', e => {
  if (!$('dialog').hidden) return;
  if (e.key === 'Escape') { closeDefine(); closeMenu(); return; }
  if (!$('defineSheet').hidden) return;
  if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName) && document.activeElement.type !== 'range') return;
  if (e.key.toLowerCase() === 'm') { document.body.classList.contains('menu-open') ? closeMenu() : openMenu(); return; }
  if (!state.book) return;
  if (e.code === 'Space') { e.preventDefault(); state.playing ? stop() : play(); }
  else if (e.key === 'ArrowLeft') { e.preventDefault(); jump(state.index - 1); }
  else if (e.key === 'ArrowRight') { e.preventDefault(); jump(state.index + 1); }
  else if (e.key.toLowerCase() === 'j') jump(stepSentence(state.book, state.index, -1));
  else if (e.key.toLowerCase() === 'k') jump(stepSentence(state.book, state.index, 1));
  else if (e.key.toLowerCase() === 'd') define(state.index);
});
document.addEventListener('visibilitychange', () => { if (document.hidden) { stop(); saveNow(); } else if (state.playing) keepAwake(true); });
window.addEventListener('pagehide', () => saveNow());

/* ---------- start ---------- */
document.body.classList.toggle('is-touch', matchMedia('(pointer: coarse)').matches);
setNight(state.night); setGlide(state.glide); setCtxOpacity(state.ctxOpacity); setParaOpacity(state.paraOpacity); setAlign(state.align); setFocusMode(state.focus); for (const b of $('focusChoices').children) b.classList.toggle('active', b.dataset.focus === state.focus); setPauses(state.pauses); setFlowStyle(state.flowStyle); setTicks(state.ticks); setText(); setWpm(state.wpm); setMode(state.mode);
if (navigator.onLine) dict.fillMissing().catch(() => {});
$('versionNote').textContent = `Stillword ${VERSION}`;
auth.prepareAuth();
if ('serviceWorker' in navigator && (location.protocol === 'https:' || location.hostname === 'localhost')) {
  // Updates: a new version downloads in the background; we offer it, and apply it on your yes.
  const offerUpdate = async worker => {
    if (!worker || !navigator.serviceWorker.controller) return;
    const yes = await ask('New version ready', 'An update for Stillword has downloaded. Update now? Your books and places are kept.', [{ label: 'Update now', value: true }, { label: 'Later', value: false }]);
    if (yes) { await saveNow(); worker.postMessage('activate-now'); }
  };
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => { if (!reloading) { reloading = true; location.reload(); } });
  navigator.serviceWorker.register('sw.js').then(reg => {
    if (reg.waiting) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => { if (w.state === 'installed') offerUpdate(w); });
    });
    const check = () => { if (navigator.onLine) reg.update().catch(() => {}); };
    setInterval(check, 30 * 60 * 1000);
    document.addEventListener('visibilitychange', () => { if (!document.hidden) check(); });
  }).catch(() => {});
}
/* Books imported with older word-splitting rules are converted once (paragraphs, chapters and your place kept). */
async function upgradeLibrary() {
  let n = 0;
  for (const meta of await store.listMeta()) {
    const book = await store.getBook(meta.id);
    if (!book || (book.tv || 1) >= TOKENIZER_VERSION) continue;
    const { book: next } = upgradeBook(book);
    await store.putBook(next);
    const p = await store.getProgress(meta.id);
    if (p && (p.tv || 1) < TOKENIZER_VERSION) await store.putProgress({ ...p, index: next.legacyMap[p.index] ?? p.index, total: next.words.length, tv: TOKENIZER_VERSION });
    n++;
  }
  if (n) toast(`Improved word splitting in ${n} book${n === 1 ? '' : 's'} · your places are kept`, 'success', 4000);
}
const last = prefs.get('lastBook');
upgradeLibrary().catch(e => console.error(e)).finally(() => { if (last) store.getBook(last).then(b => b && openBook(last)).catch(() => {}); });
window.stillword = { state, openBook, importFile, store, jump, setMode, define, finishBook, play, stop,
  /** debugging: render one of the feedback sounds to audio samples (used to preview them as files) */
  async renderSound(name, seconds = 0.9) {
    const live = audio, ticks = state.ticks; audio = new OfflineAudioContext(1, Math.ceil(44100 * seconds), 44100); state.ticks = true;
    try { sound[name](1); return Array.from((await audio.startRendering()).getChannelData(0)); } finally { audio = live; state.ticks = ticks; }
  } }; // handy for debugging
