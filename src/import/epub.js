// EPUB import. Reads the book in spine order without running or displaying any of the book's own code,
// keeps paragraphs and headings, and names chapters from the book's table of contents.

const BLOCK_TAGS = new Set(['p', 'div', 'section', 'article', 'blockquote', 'li', 'ul', 'ol', 'dl', 'dd', 'dt', 'figure', 'figcaption', 'pre', 'table', 'tr', 'td', 'th', 'tbody', 'thead', 'aside', 'header', 'footer', 'main', 'body', 'hr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6']);
const SKIP_TAGS = new Set(['script', 'style', 'head', 'nav', 'svg', 'math', 'noscript', 'template', 'rt', 'rp']);
const HEADING = /^h[1-6]$/;

/**
 * @param {(path:string)=>string|null} readText returns a file's text from the archive, or null
 * @param {{DOMParser: any}} env
 */
export function parseEpub(readText, env) {
  const parser = new env.DOMParser();
  const parse = (path, type = 'application/xhtml+xml') => {
    const text = readText(path);
    if (text == null) return null;
    let doc = parser.parseFromString(text, type);
    if (descendants(doc).some(el => localName(el) === 'parsererror')) doc = parser.parseFromString(text, 'text/html'); // forgiving fallback
    return doc;
  };
  const byTag = (node, name) => descendants(node).filter(el => localName(el) === name);

  const container = parse('META-INF/container.xml', 'application/xml');
  if (!container) throw new Error('This file is not an EPUB.');
  const rootfile = byTag(container, 'rootfile')[0];
  const opfPath = rootfile?.getAttribute('full-path');
  const opf = opfPath && parse(opfPath, 'application/xml');
  if (!opf) throw new Error('This EPUB has no package file.');

  const title = textOf(byTag(opf, 'title')[0]);
  const author = textOf(byTag(opf, 'creator')[0]);
  const manifest = new Map(byTag(opf, 'item').map(item => [item.getAttribute('id'), { href: resolve(opfPath, item.getAttribute('href') || ''), type: item.getAttribute('media-type') || '', props: item.getAttribute('properties') || '' }]));
  const tocTitles = readToc(opf, opfPath, manifest, parse, byTag);

  const chapters = [];
  for (const ref of byTag(opf, 'itemref')) {
    if (ref.getAttribute('linear') === 'no') continue;
    const item = manifest.get(ref.getAttribute('idref'));
    if (!item || !/x?html/.test(item.type)) continue;
    const doc = parse(item.href);
    if (!doc) continue;
    const body = descendants(doc).find(el => localName(el) === 'body') || doc.documentElement;
    const blocks = [];
    collectBlocks(body, blocks);
    if (!blocks.length) continue;
    chapters.push({ title: tocTitles.get(item.href) || '', blocks });
  }
  if (!chapters.length) throw new Error('NO_TEXT');
  return { title, author, chapters };
}

function collectBlocks(node, blocks) {
  let inline = '';
  const flushInline = () => { if (inline.trim()) blocks.push({ kind: 'p', text: inline }); inline = ''; };
  for (const child of node.childNodes) {
    if (child.nodeType === 3) { inline += child.nodeValue; continue; }
    if (child.nodeType !== 1) continue;
    const tag = localName(child);
    if (SKIP_TAGS.has(tag)) continue;
    if (tag === 'br') { inline += ' '; continue; }
    if (!BLOCK_TAGS.has(tag)) { inline += inlineText(child); continue; }
    flushInline();
    if (HEADING.test(tag)) { const t = inlineText(child); if (t.trim()) blocks.push({ kind: 'h', text: t }); continue; }
    if (hasBlockChildren(child)) collectBlocks(child, blocks);
    else { const t = inlineText(child); if (t.trim()) blocks.push({ kind: 'p', text: t }); }
  }
  flushInline();
}
function hasBlockChildren(el) { for (const c of el.children || []) if (BLOCK_TAGS.has(localName(c))) return true; return false; }
function inlineText(el) {
  let out = '';
  for (const c of el.childNodes) {
    if (c.nodeType === 3) out += c.nodeValue;
    else if (c.nodeType === 1) { const tag = localName(c); if (SKIP_TAGS.has(tag)) continue; out += tag === 'br' ? ' ' : inlineText(c); }
  }
  return out;
}
function descendants(node, out = []) { for (const c of node.children || []) { out.push(c); descendants(c, out); } return out; }
function localName(el) { return (el.localName || el.nodeName || '').toLowerCase().replace(/^.*:/, ''); }
function textOf(el) { return el ? (el.textContent || '').replace(/\s+/g, ' ').trim() : ''; }

/** Resolve an href relative to the file it appears in, as a path inside the archive. */
export function resolve(base, href) {
  const url = new URL(href.split('#')[0], 'https://epub.invalid/' + base.split('/').map(encodeURIComponent).join('/'));
  if (url.origin !== 'https://epub.invalid') throw new Error('This EPUB points outside itself.');
  return decodeURIComponent(url.pathname.slice(1));
}

/** Map chapter file → title from the EPUB 3 nav document or the EPUB 2 NCX. */
function readToc(opf, opfPath, manifest, parse, byTag) {
  const titles = new Map();
  const add = (base, href, label) => {
    if (!href || !label) return;
    try { const path = resolve(base, href); if (!titles.has(path)) titles.set(path, label.replace(/\s+/g, ' ').trim()); } catch { /* ignore */ }
  };
  const nav = [...manifest.values()].find(m => /\bnav\b/.test(m.props));
  const navDoc = nav && parse(nav.href);
  if (navDoc) {
    const tocNav = byTag(navDoc, 'nav').find(n => /toc/.test(n.getAttribute('epub:type') || n.getAttribute('type') || '')) || byTag(navDoc, 'nav')[0];
    if (tocNav) for (const a of byTag(tocNav, 'a')) add(nav.href, a.getAttribute('href'), a.textContent);
  }
  const spine = byTag(opf, 'spine')[0];
  const ncxItem = manifest.get(spine?.getAttribute('toc')) || [...manifest.values()].find(m => m.type === 'application/x-dtbncx+xml');
  const ncx = ncxItem && parse(ncxItem.href, 'application/xml');
  if (ncx) for (const point of byTag(ncx, 'navPoint'.toLowerCase())) {
    const label = byTag(point, 'text')[0]?.textContent;
    const src = byTag(point, 'content')[0]?.getAttribute('src');
    add(ncxItem.href, src, label);
  }
  return titles;
}

/** Browser entry point: unzip with fflate and parse. */
export async function importEpub(data) {
  const fflate = globalThis.fflate;
  if (!fflate) throw new Error('The EPUB reader did not load.');
  let total = 0;
  const files = fflate.unzipSync(new Uint8Array(data), { filter(entry) {
    if (!/\.(xml|opf|ncx|xhtml|html|htm)$/i.test(entry.name)) return false;
    total += entry.originalSize;
    if (entry.originalSize > 16 * 1024 * 1024 || total > 120 * 1024 * 1024) throw new Error('This EPUB is too large to import.');
    return true;
  } });
  const decoder = new TextDecoder();
  return parseEpub(path => files[path] ? decoder.decode(files[path]) : null, { DOMParser: globalThis.DOMParser });
}
