// Drawing the book: One word, Flow (fixed focus point), Pages (one chapter at a time).
import { anchorIndex } from '../text.js';
import { findByStart } from '../book.js';

const ESC = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
export const escapeHtml = s => String(s).replace(/[&<>"']/g, c => ESC[c]);

/** The word as three parts around its red anchor letter. */
export function anchoredHtml(word) {
  const chars = [...word], a = anchorIndex(word);
  if (a < 0) return `<span class="anchor-left"></span><span class="orp-anchor">${escapeHtml(word)}</span><span class="anchor-right"></span>`;
  return `<span class="anchor-left">${escapeHtml(chars.slice(0, a).join(''))}</span><span class="orp-anchor">${escapeHtml(chars[a])}</span><span class="anchor-right">${escapeHtml(chars.slice(a + 1).join(''))}</span>`;
}

/* ---------- One word ----------
   [previous word, grey] [left part][RED][right part] [next word, grey]
   The red letter always sits in the centre column. If the current word is too long for its half of the
   screen, the font shrinks just for that word, so you always see all of it; the grey neighbours are
   simply cut off at the screen edges. */
export function renderSingle(el, word, prev = '', next = '', centered = false) {
  const chars = [...word], a = anchorIndex(word);
  const left = a < 0 ? '' : chars.slice(0, a).join(''), mid = a < 0 ? word : chars[a], right = a < 0 ? '' : chars.slice(a + 1).join('');
  const ctxL = prev ? `<span class="ctx">${escapeHtml(prev)}</span>` : '', ctxR = next ? `<span class="ctx">${escapeHtml(next)}</span>` : '';
  el.classList.toggle('centered', centered);
  el.innerHTML = centered
    // Whole word in the middle column; the red letter still marks where to look.
    ? `<span class="side left">${ctxL}</span><span class="whole"><span class="anchor-left">${escapeHtml(left)}</span><span class="orp-anchor">${escapeHtml(mid)}</span><span class="anchor-right">${escapeHtml(right)}</span></span><span class="side right">${ctxR}</span>`
    // Red letter in the middle column: it never moves between words.
    : `<span class="side left">${ctxL}<span class="anchor-left">${escapeHtml(left)}</span></span><span class="orp-anchor">${escapeHtml(mid)}</span><span class="side right"><span class="anchor-right">${escapeHtml(right)}</span>${ctxR}</span>`;
  fitSingle(el);
}
export function fitSingle(el) {
  el.style.fontSize = '';
  if (!el.clientWidth) return;
  let room, need;
  if (el.classList.contains('centered')) {
    const W = el.querySelector('.whole'); if (!W) return;
    // measure the letters themselves: the grid cell may already be squeezed to the screen width
    const first = W.firstElementChild.getBoundingClientRect(), last = W.lastElementChild.getBoundingClientRect();
    room = el.clientWidth - parseFloat(getComputedStyle(el).paddingLeft) * 2 - 12; need = last.right - first.left;
  } else {
    const L = el.querySelector('.anchor-left'), R = el.querySelector('.anchor-right'), A = el.querySelector('.orp-anchor');
    if (!L) return;
    room = (el.clientWidth - A.offsetWidth) / 2 - 6; // room on each side of the red letter
    need = Math.max(L.offsetWidth, R.offsetWidth);
  }
  if (need > room && need > 0) el.style.fontSize = `${(parseFloat(getComputedStyle(el).fontSize) * room / need).toFixed(1)}px`;
}

/* ---------- Flow ----------
   The red anchor letter of the current word is pinned to FOCUS (a fixed point of the panel).
   We never scroll: the text block is moved with a transform so the eye never travels.
   Only paragraphs near the current word are drawn, so huge books stay fast. */
const FOCUS = { x: 0.5, y: 0.42 }, BEFORE = 500, AFTER = 1100;
export function createFlow(panel, textEl) {
  let book = null, range = [-1, -1], active = null, base = { x: 0, y: 0 }, pan = { x: 0, y: 0 };
  // calm = "line by line": the text block stays centred left/right and only slides up when a new line starts
  // (much less movement, kinder to motion sickness; your eye moves along the line instead).
  let calm = false, lastY = null;
  const apply = animate => {
    textEl.classList.toggle('flow-animate', !!animate);
    textEl.style.transform = `translate3d(${base.x + pan.x}px, ${base.y + pan.y}px, 0)`;
  };
  function draw(index) {
    const [r0, r1] = range;
    const inside = index >= r0 && index < r1 && (index - r0 >= 150 || r0 === 0) && (r1 - index >= 300 || r1 === book.words.length);
    if (inside) return; // current drawing still has enough text around the word
    const p = findByStart(book.paras, index);
    let first = p, last = p, before = 0, after = 0;
    while (first > 0 && before < BEFORE) { first--; before += book.paras[first].end - book.paras[first].start; }
    while (last < book.paras.length - 1 && after < AFTER) { last++; after += book.paras[last].end - book.paras[last].start; }
    const start = book.paras[first].start, end = book.paras[last].end;
    let html = '';
    for (let k = first; k <= last; k++) {
      const para = book.paras[k];
      let inner = '';
      for (let i = para.start; i < para.end; i++) inner += `<span class="w" data-i="${i}">${escapeHtml(book.words[i])}</span> `;
      html += para.kind === 'h' ? `<h3 class="flow-h">${inner}</h3>` : `<p>${inner}</p>`;
    }
    textEl.innerHTML = html; range = [start, end]; active = null;
  }
  function position(animate) {
    if (!active || panel.offsetParent === null) return;
    const anchor = active.querySelector('.orp-anchor') || active;
    const a = anchor.getBoundingClientRect(), t = textEl.getBoundingClientRect(); // both include the current transform
    const y = panel.clientHeight * FOCUS.y - ((a.top + a.bottom) / 2 - t.top);
    const x = calm ? (panel.clientWidth - textEl.offsetWidth) / 2 : panel.clientWidth * FOCUS.x - ((a.left + a.right) / 2 - t.left);
    const newLine = lastY !== null && Math.abs(y - lastY) > 1;
    lastY = y; base = { x, y };
    if (calm) textEl.style.setProperty('--flow-ms', newLine ? '260ms' : '0ms');
    apply(calm ? newLine : animate);
  }
  return {
    setBook(b) { book = b; range = [-1, -1]; active = null; lastY = null; textEl.innerHTML = ''; },
    setCalm(on) { calm = !!on; panel.classList.toggle('calm', calm); lastY = null; position(false); },
    show(index, animate = false) {
      if (!book) return;
      draw(index);
      if (active && +active.dataset.i !== index) { active.classList.remove('on'); active.textContent = book.words[+active.dataset.i]; }
      const next = textEl.querySelector(`[data-i="${index}"]`);
      if (next && next !== active) { next.classList.add('on'); next.innerHTML = anchoredHtml(book.words[index]); }
      active = next; pan = { x: 0, y: 0 };
      position(animate);
    },
    reposition() { position(false); },
    /** Look around without moving the reading position. Returns true while away from the current word. */
    pan(dx, dy) {
      const h = textEl.offsetHeight, ph = panel.clientHeight, pw = panel.clientWidth;
      pan.x = Math.max(-pw * 0.6, Math.min(pw * 0.6, pan.x + dx));
      pan.y = Math.max(-base.y - h + ph * 0.25, Math.min(-base.y + ph * 0.75, pan.y + dy));
      apply(false);
      return Math.abs(pan.x) + Math.abs(pan.y) > 4;
    },
    recenter(animate = true) { pan = { x: 0, y: 0 }; apply(animate); },
    get panned() { return Math.abs(pan.x) + Math.abs(pan.y) > 4; },
  };
}

/** Faint paragraph shown above the word while paused, so you know where you are. */
export function renderContextParagraph(el, book, index, span = 45) {
  const para = book.paras[findByStart(book.paras, index)];
  if (!para) { el.innerHTML = ''; return; }
  const from = Math.max(para.start, index - span), to = Math.min(para.end, index + span + 1);
  let html = from > para.start ? '… ' : '';
  for (let i = from; i < to; i++) html += i === index ? `<mark>${escapeHtml(book.words[i])}</mark> ` : `${escapeHtml(book.words[i])} `;
  if (to < para.end) html += '…';
  el.innerHTML = html;
  el.classList.toggle('heading', para.kind === 'h');
}

/* ---------- Pages: the current chapter as normal text ---------- */
export function createPages(container) {
  let book = null, chapter = -1, current = null;
  function draw(c) {
    const ch = book.chapters[c];
    const first = ch.para, parts = [`<p class="pages-chapter-label">${escapeHtml(`${c + 1} / ${book.chapters.length}`)}</p>`];
    for (let k = first; k < book.paras.length && book.paras[k].start < ch.end; k++) {
      const para = book.paras[k];
      let inner = '';
      for (let i = para.start; i < para.end; i++) inner += `<span class="w" data-i="${i}">${escapeHtml(book.words[i])}</span> `;
      parts.push(para.kind === 'h' ? `<h3>${inner}</h3>` : `<p>${inner}</p>`);
    }
    parts.push(`<nav class="pages-nav">${c > 0 ? `<button class="nier-button" type="button" data-chapter="${c - 1}"><span class="sq"></span>Previous: ${escapeHtml(book.chapters[c - 1].title)}</button>` : ''}${c < book.chapters.length - 1 ? `<button class="nier-button" type="button" data-chapter="${c + 1}"><span class="sq"></span>Next: ${escapeHtml(book.chapters[c + 1].title)}</button>` : ''}</nav>`);
    container.innerHTML = parts.join('');
    chapter = c; current = null;
  }
  return {
    setBook(b) { book = b; chapter = -1; container.innerHTML = ''; },
    show(index, { scroll = false, chapterOverride } = {}) {
      if (!book) return;
      const c = chapterOverride ?? findByStart(book.chapters, index);
      if (c !== chapter) draw(c);
      current?.classList.remove('on');
      current = container.querySelector(`[data-i="${index}"]`);
      current?.classList.add('on');
      if (scroll) (current || container.firstElementChild)?.scrollIntoView({ block: current ? 'center' : 'start' });
    },
    get chapter() { return chapter; },
  };
}
