import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, tokenize, anchorIndex } from '../src/text.js';
import { wordDelay, easePlan, easeAt } from '../src/timing.js';
import { buildBook, findByStart, stepSentence } from '../src/book.js';

test('ligatures, soft hyphens and odd spaces are cleaned', () => {
  assert.equal(normalizeText('ﬁne ﬂow co­operate​'), 'fine flow cooperate');
  assert.deepEqual(tokenize('  Hello,\n world.  '), ['Hello,', 'world.']);
});

test('anchor letter skips punctuation', () => {
  assert.equal(anchorIndex('a'), 0);
  assert.equal(anchorIndex('“Hello'), 2); // the e
  assert.equal(anchorIndex('...'), -1);
  assert.equal(anchorIndex('extraordinarily'), 4);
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
