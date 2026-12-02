import test from 'node:test';
import assert from 'node:assert/strict';
import { normalizeText, tokenize, anchorIndex } from '../src/text.js';
import { wordDelay } from '../src/timing.js';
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
  assert.ok(wordDelay('extraordinarily', 300) > base);
  assert.ok(wordDelay('end.', 300) > wordDelay('end,', 300));
  assert.ok(wordDelay('end,', 300) > base);
  assert.ok(wordDelay('word', 300, { paragraphEnd: true }) > base);
  assert.ok(wordDelay('Title', 300, { heading: true }) > wordDelay('Title', 300, { paragraphEnd: true }));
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
