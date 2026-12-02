// Word look-up via Wiktionary (free, no account, English + Spanish + many more).
// Results are kept on the device, so a word you've looked up once works offline.
// Looking up while offline saves the word; its definition is fetched when you're back online.

const API = 'https://en.wiktionary.org/api/rest_v1/page/definition/';
const LANG_ORDER = ['en', 'es'];

/** "“Extraordinary,”" → "Extraordinary". Keeps inner apostrophes and hyphens (don't, well-known). */
export function cleanWord(word) {
  return String(word).normalize('NFC').replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
}

/**
 * Wiktionary JSON → [{language, partOfSpeech, definitions:[{text, example}]}], best languages first.
 * @param {object} json  { en: [{partOfSpeech, language, definitions:[{definition, examples}]}], es: [...], ... }
 * @param {(html:string)=>string} toText  strips HTML
 */
export function parseDefinitions(json, toText, { maxGroups = 5, maxDefs = 3, maxLanguages = 3 } = {}) {
  if (!json || typeof json !== 'object') return [];
  const langs = Object.keys(json).sort((a, b) => rank(a) - rank(b));
  const out = [], seen = new Set();
  for (const lang of langs) {
    // Inside "en", Wiktionary may put "Translingual" (symbols, codes) first: real English goes first, Translingual last.
    const groups = (Array.isArray(json[lang]) ? json[lang] : []).slice().sort((a, b) => (a.language === 'Translingual') - (b.language === 'Translingual'));
    for (const group of groups) {
      const language = group.language || lang;
      if (!seen.has(language) && seen.size >= maxLanguages) continue;
      const definitions = (group.definitions || [])
        .map(d => ({ text: toText(d.definition || '').trim(), example: toText((d.examples || [])[0] || '').trim() }))
        .filter(d => d.text)
        .slice(0, maxDefs);
      if (definitions.length) { seen.add(language); out.push({ language, partOfSpeech: group.partOfSpeech || '', definitions }); }
      if (out.length >= maxGroups) return out;
    }
  }
  return out;
}
const rank = code => { const i = LANG_ORDER.indexOf(code); return i < 0 ? LANG_ORDER.length : i; };

export const htmlToText = (html, Parser = globalThis.DOMParser) => {
  const doc = new Parser().parseFromString(`<html><body>${html}</body></html>`, 'text/html');
  // Wiktionary sometimes embeds <style> blocks and citation markers inside definitions.
  doc.querySelectorAll('style, script, link, sup.reference, .mw-ref').forEach(el => el.remove());
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
};

/* ---------- device storage ---------- */
const KEY_CACHE = 'stillword:dict:', KEY_WORDS = 'stillword:words', KEY_REMOVED = 'stillword:wordsRemoved';
const read = (k, d) => { try { return JSON.parse(localStorage.getItem(k)) ?? d; } catch { return d; } };
const write = (k, v) => { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage full or blocked */ } };
export const cached = word => read(KEY_CACHE + word.toLowerCase(), null);

/**
 * @returns {Promise<{status:'ok'|'notfound'|'offline'|'error', entries?:object[], title?:string}>}
 */
export async function lookup(word, { fetchImpl = (...a) => fetch(...a) } = {}) {
  const clean = cleanWord(word);
  if (!clean) return { status: 'notfound' };
  const hit = cached(clean);
  if (hit) return hit;
  if (!navigator.onLine) return { status: 'offline' };
  const tries = [...new Set([clean, clean.toLowerCase(), clean[0].toUpperCase() + clean.slice(1).toLowerCase()])];
  try {
    for (const term of tries) {
      const res = await fetchImpl(API + encodeURIComponent(term), { headers: { Accept: 'application/json' } });
      if (res.status === 404) continue;
      if (!res.ok) return { status: 'error' };
      const entries = parseDefinitions(await res.json(), htmlToText);
      if (!entries.length) continue;
      const result = { status: 'ok', title: term, entries };
      write(KEY_CACHE + clean.toLowerCase(), result);
      return result;
    }
    const none = { status: 'notfound' };
    write(KEY_CACHE + clean.toLowerCase(), none);
    return none;
  } catch {
    return { status: navigator.onLine ? 'error' : 'offline' };
  }
}

/* ---------- your word list ---------- */
// One entry per word per book. Removals are remembered (with the time) so they sync to your other device.
const sameEntry = (a, b) => a.word.toLowerCase() === b.word.toLowerCase() && (a.bookId || '') === (b.bookId || '');
export const listWords = () => read(KEY_WORDS, []);
export const listRemoved = () => read(KEY_REMOVED, {});
export function saveWord(entry) {
  const words = listWords().filter(w => !sameEntry(w, entry));
  words.unshift({ ...entry, addedAt: Date.now() });
  write(KEY_WORDS, words.slice(0, 2000));
}
export function removeWord(word, bookId) {
  const target = { word, bookId };
  write(KEY_WORDS, listWords().filter(w => !sameEntry(w, target)));
  const removed = listRemoved(); removed[`${bookId || ''}|${word.toLowerCase()}`] = Date.now(); write(KEY_REMOVED, removed);
}
/** Replace the word list after a sync merge. */
export function setWordState({ words, removed }) { write(KEY_WORDS, words.slice(0, 2000)); write(KEY_REMOVED, removed); }

/** Fetch definitions for saved words that were looked up offline. */
export async function fillMissing() {
  let filled = 0;
  for (const w of listWords()) {
    if (!navigator.onLine) break;
    if (cached(w.word)) continue;
    const r = await lookup(w.word);
    if (r.status === 'ok' || r.status === 'notfound') filled++;
  }
  return filled;
}

export const wiktionaryUrl = (word, title) => `https://en.wiktionary.org/wiki/${encodeURIComponent(title || cleanWord(word).toLowerCase())}`;
