import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, tokenize, anchorIndex } from '../src/text.js';
import { wordDelay, easePlan, easeAt } from '../src/timing.js';
import { buildBook, findByStart, stepSentence } from '../src/book.js';

test('ligatures, soft hyphens and odd spaces are cleaned', () => {
  assert.equal(normalizeText('ﬁne ﬂow co­operate​'), 'fine flow cooperate');
  assert.deepEqual(tokenize('  Hello,\n world.  '), ['Hello,', 'world.']);
});

test('focus letter: early (Spritz rule), balanced, middle; punctuation ignored', () => {
  assert.equal(anchorIndex('a', 'early'), 0);
  assert.equal(anchorIndex('“Hello', 'early'), 2); // the e
  assert.equal(anchorIndex('...', 'early'), -1);
  assert.equal(anchorIndex('extraordinarily', 'early'), 4);
  const red = (w, m) => [...w][anchorIndex(w, m)];
  assert.equal(red('suddenly', 'middle'), 'd', 'su d|d enly: 4th of 8 — middle, a touch left');
  assert.equal(red('suddenly', 'balanced'), 'd');
  assert.equal(anchorIndex('suddenly', 'middle'), 3);
  assert.equal(anchorIndex('suddenly', 'balanced'), 2);
  assert.equal(anchorIndex('“Hello,”', 'middle'), 3, 'the middle l of Hello, ignoring quotes');
  assert.equal(red('incomprehensible', 'middle'), 'e', 'incompr e hensible');
  assert.equal(red('the', 'middle'), 'h');
  assert.equal(anchorIndex('I'), 0);
  assert.equal(anchorIndex('suddenly'), 3, 'default is middle');
});

test('timing: long words, punctuation and paragraph ends take longer', () => {
  const base = wordDelay('word', 300);
  assert.equal(base, 200);
  assert.ok(wordDelay('extraordinarily', 300) >= base * 1.8, 'a 15-letter word stays about twice as long');
  assert.ok(wordDelay('Pneumonoultramicroscopicsilicovolcanoconiosis', 300) <= base * 2.2, 'but capped');
  assert.ok(wordDelay('end.', 300) > base * 2.4, 'sentence end: clear pause');
  assert.ok(wordDelay('end.', 300) > wordDelay('end;', 300));
  assert.ok(wordDelay('end;', 300) > wordDelay('end,', 300));
  assert.ok(wordDelay('end,', 300) > base * 1.6);
  assert.ok(wordDelay('word', 300, { paragraphEnd: true }) > wordDelay('end.', 300), 'paragraph end pauses more than a sentence end');
  assert.ok(wordDelay('Title', 300, { heading: true }) > base * 3);
  assert.ok(wordDelay('end.', 300, { pauses: 2 }) > wordDelay('end.', 300) && wordDelay('end.', 300, { pauses: 0.5 }) < wordDelay('end.', 300), 'pause strength setting');
  assert.equal(wordDelay('word', 300, { pauses: 2 }), base, 'pause strength does not slow ordinary words');
  assert.equal(wordDelay('word', 300, { ease: 2 }), base * 2);
  // easing back in after a break
  const long = easePlan(Infinity), short = easePlan(3000);
  assert.ok(long.words > easePlan(60_000).words && easePlan(60_000).words > short.words, 'longer break → longer ramp');
  assert.ok(Math.abs(easeAt(long, 0) - 1 / 0.55) < 1e-9, 'starts at 55% speed after a long break');
  let prev = Infinity;
  for (let n = 0; n <= long.words; n++) { const e = easeAt(long, n); assert.ok(e <= prev, 'speed only increases'); prev = e; }
  assert.equal(easeAt(long, long.words), 1, 'then full speed');
});

test('book keeps chapters and paragraphs', () => {
  const book = buildBook({ title: 'T', chapters: [
    { title: '', blocks: [] },
    { title: 'One', blocks: [{ kind: 'h', text: 'Chapter One' }, { kind: 'p', text: 'First sentence here. Second one!' }, { kind: 'p', text: 'New para.' }] },
    { blocks: [{ kind: 'h', text: 'The Second Chapter' }, { kind: 'p', text: 'More text.' }] },
  ] });
  assert.equal(book.chapters.length, 2, 'empty chapters are dropped');
  assert.equal(book.chapters[0].title, 'One');
  assert.equal(book.chapters[1].title, 'The Second Chapter', 'falls back to the first heading');
  assert.deepEqual(book.paras.map(p => p.kind), ['h', 'p', 'p', 'h', 'p']);
  assert.equal(book.words.join(' '), 'Chapter One First sentence here. Second one! New para. The Second Chapter More text.');
  assert.equal(findByStart(book.paras, 3), 1);
  assert.equal(stepSentence(book, 2, 1), 5, 'next sentence');
  assert.equal(stepSentence(book, 6, -1), 5, 'back to start of this sentence');
  assert.equal(stepSentence(book, 5, -1), 2, 'already at start: previous sentence');
  assert.equal(stepSentence(book, 0, 1), 2, 'headings end at the paragraph boundary');
});

import { cleanWord, parseDefinitions, htmlToText } from '../src/dictionary.js';
import { DOMParser as LinkedomParser } from 'linkedom';
test('dictionary: words are cleaned and definitions parsed, English and Spanish first', () => {
  assert.equal(cleanWord('“Extraordinary,”'), 'Extraordinary');
  assert.equal(cleanWord("don't."), "don't");
  assert.equal(cleanWord('(well-known)'), 'well-known');
  assert.equal(cleanWord('—'), '');
  const json = {
    fr: [{ partOfSpeech: 'Noun', language: 'French', definitions: [{ definition: 'fr def' }] }],
    es: [{ partOfSpeech: 'Adjective', language: 'Spanish', definitions: [{ definition: '<span>raro</span>', examples: ['<i>es raro</i>'] }] }],
    en: [{ partOfSpeech: 'Adjective', language: 'English', definitions: [{ definition: 'Beyond <a href="x">what</a> is ordinary.' }, { definition: '' }] }],
  };
  const strip = h => h.replace(/<[^>]+>/g, '');
  const out = parseDefinitions(json, strip);
  assert.deepEqual(out.map(g => g.language), ['English', 'Spanish', 'French']);
  assert.equal(out[0].definitions.length, 1, 'empty definitions dropped');
  assert.equal(out[0].definitions[0].text, 'Beyond what is ordinary.');
  assert.equal(out[1].definitions[0].example, 'es raro');
  assert.deepEqual(parseDefinitions(null, strip), []);
});

test('dictionary: real-world shapes (Translingual first, many languages, empty definitions)', () => {
  const strip = h => h.replace(/<[^>]+>/g, '');
  const ran = { en: [{ language: 'Translingual', partOfSpeech: 'Symbol', definitions: [{ definition: 'ISO code' }] }, { language: 'English', partOfSpeech: 'Verb', definitions: [{ definition: 'simple past of run' }] }], de: [{ language: 'German', partOfSpeech: 'Adverb', definitions: [{ definition: 'near' }] }] };
  assert.deepEqual(parseDefinitions(ran, strip).map(g => g.language), ['English', 'Translingual', 'German']);
  const many = Object.fromEntries(['en', 'af', 'ca', 'es', 'fr', 'de'].map(c => [c, [{ language: c, partOfSpeech: 'Proper noun', definitions: [{ definition: '' }, { definition: `city (${c})` }] }]]));
  assert.deepEqual(parseDefinitions(many, strip).map(g => g.language), ['en', 'es', 'af'], 'English, Spanish, then at most one more language');
});

test('dictionary: hidden style blocks and citation marks are removed', () => {
  const html = 'Beyond <a href="/wiki/x">expression</a> in words; unspeakable.<style>.mw-parser-output .defdate{font-size:smaller}</style><sup class="reference">[1]</sup>';
  assert.equal(htmlToText(html, LinkedomParser), 'Beyond expression in words; unspeakable.');
});

import { refine, splitCompound } from '../src/text.js';
import { upgradeBook } from '../src/book.js';
test('word splitting: lone punctuation joins the word before; ". . ." becomes …', () => {
  assert.deepEqual(tokenize('the globe . . .’ The words'), ['the', 'globe…’', 'The', 'words']);
  assert.deepEqual(tokenize('wait — what'), ['wait—', 'what']);
  assert.deepEqual(tokenize('. . . began'), ['…began']);
});
test('word splitting: long hyphen chains become chunks, normal compounds stay whole', () => {
  assert.deepEqual(splitCompound('well-known'), ['well-known']);
  assert.deepEqual(splitCompound('mother-in-law'), ['mother-in-law']);
  assert.deepEqual(splitCompound('‘The-Nile-is-the-longest-river-in-Africa-and-the'), ['‘The-Nile-is-the-', 'longest-river-', 'in-Africa-and-', 'the']);
  assert.deepEqual(splitCompound('said—and'), ['said—', 'and']);
  for (const chunk of splitCompound('second-in-length-of-all-the-rivers-of-the-globe')) assert.ok(chunk.replace(/[^\p{L}]/gu, '').length <= 12, chunk);
  assert.equal(wordDelay('longest-', 300), wordDelay('longest', 300), 'a hyphen chunk does not pause');
  assert.ok(wordDelay('said—', 300) > wordDelay('said', 300), 'a dash does');
});
test('upgrading an old book keeps paragraphs, chapters and maps old positions', () => {
  const old = { words: ['Intro', 'here.', 'globe', '.', '.', '.', 'The-Nile-is-the-longest-river-in-Africa', 'end.', 'Two', 'starts'], paras: [{ start: 0, end: 2, kind: 'h' }, { start: 2, end: 8, kind: 'p' }, { start: 8, end: 10, kind: 'p' }], chapters: [{ title: 'A', start: 0, end: 8, para: 0 }, { title: 'B', start: 8, end: 10, para: 2 }] };
  const { book, changed } = upgradeBook(old);
  assert.ok(changed);
  assert.deepEqual(book.words, ['Intro', 'here.', 'globe…', 'The-Nile-is-the-', 'longest-river-', 'in-Africa', 'end.', 'Two', 'starts']);
  assert.deepEqual(book.paras.map(p => [p.start, p.end]), [[0, 2], [2, 7], [7, 9]]);
  assert.deepEqual(book.chapters.map(c => [c.start, c.end, c.para]), [[0, 7, 0], [7, 9, 2]]);
  assert.deepEqual(book.legacyMap, [0, 1, 2, 2, 2, 2, 3, 6, 7, 8], 'dots map to "globe…", the chain to its first chunk');
  assert.equal(upgradeBook(book).changed, false, 'already current');
});

import { buildTimeline, timeBetween } from '../src/timing.js';
test('time left: whole-book timing computed once, matches word-by-word timing at any speed', () => {
  const book = buildBook({ chapters: [{ title: 'A', blocks: [{ kind: 'h', text: 'Title' }, { kind: 'p', text: 'One extraordinarily long, sentence. Then more.' }] }, { title: 'B', blocks: [{ kind: 'p', text: 'Second chapter here.' }] }] });
  const tl = buildTimeline(book);
  for (const [wpm, pauses] of [[300, 1], [450, 2], [200, 0.5]]) {
    let sum = 0;
    book.paras.forEach(p => { for (let i = p.start; i < p.end; i++) { const last = i === p.end - 1; sum += wordDelay(book.words[i], wpm, { pauses, paragraphEnd: last && p.kind === 'p', heading: last && p.kind === 'h' }); } });
    assert.ok(Math.abs(timeBetween(tl, 0, book.words.length, wpm, pauses) - sum) < book.words.length, `${wpm} wpm ×${pauses}`);
  }
  const ch = book.chapters[1];
  assert.ok(timeBetween(tl, ch.start, ch.end, 300) > 0 && timeBetween(tl, ch.start, ch.end, 600) < timeBetween(tl, ch.start, ch.end, 300));
});
