import test from 'node:test';
import assert from 'node:assert/strict';
import { piecesToLines, stripFurniture, linesToBlocks, joinLines, isPageNumber } from '../src/import/pdf-clean.js';

// Build a fake PDF page: lines of text at y positions, 10pt body, left margin 72.
function page(n, bodyLines, { heading, indentFirst = true } = {}) {
  const pieces = [{ str: 'THE LONG BOOK', x: 250, y: 760, width: 90, size: 9 }];
  let y = 720;
  if (heading) { pieces.push({ str: heading, x: 72, y, width: 200, size: 18 }); y -= 30; }
  bodyLines.forEach((text, i) => {
    if (text === '') { y -= 10; return; } // paragraph gap
    const indent = indentFirst && (i === 0 || bodyLines[i - 1] === '') ? 18 : 0;
    // split into two pieces to exercise joining
    const mid = Math.floor(text.length / 2);
    pieces.push({ str: text.slice(0, mid), x: 72 + indent, y, width: mid * 5, size: 10 });
    pieces.push({ str: text.slice(mid), x: 72 + indent + mid * 5, y, width: (text.length - mid) * 5, size: 10 });
    y -= 12;
  });
  pieces.push({ str: String(n), x: 300, y: 40, width: 10, size: 9 });
  return piecesToLines(pieces);
}

const LONG = 'aaaa bbbb cccc dddd eeee ffff gggg hhhh iiii jjjj kkkk llll mmmm nnnn oooo pppp qqqq rrrr';

test('page numbers recognised', () => {
  for (const t of ['12', '- 12 -', 'Page 3', 'xii', '4 / 300', 'Página 9']) assert.ok(isPageNumber(t), t);
  for (const t of ['1984 was a year', 'Chapter 2', 'I']) assert.equal(isPageNumber(t), t === 'I');
});

test('hyphenated words are rejoined', () => {
  assert.equal(joinLines('an extra-', 'ordinary day'), 'an extraordinary day');
  assert.equal(joinLines('Jean-', 'Paul said'), 'Jean-Paul said');
  assert.equal(joinLines('one', 'two'), 'one two');
});

test('headers, footers and page numbers are removed; paragraphs and headings found', () => {
  const pages = [
    page(1, [LONG, `${LONG} extra-`, 'ordinary ending here.', '', LONG, 'short end.'], { heading: 'Chapter One' }),
    page(2, [LONG, LONG, 'last line of page two continues'], { indentFirst: true }),
    page(3, ['into page three without a break.', '', LONG, 'Done.'], { indentFirst: false }),
    page(4, [LONG, 'Final words.'], { heading: 'Chapter Two' }),
    page(5, [LONG, 'More.'], { heading: 'Chapter Three' }),
  ];
  const blocks = linesToBlocks(stripFurniture(pages));
  const text = blocks.map(b => `${b.kind}:${b.text}`).join('\n');
  assert.ok(!/THE LONG BOOK/.test(text), 'running header removed');
  assert.ok(!/\n?p:\d+\n/.test(text) && !/ \d$/.test(blocks.at(-1).text), 'page numbers removed');
  assert.equal(blocks[0].kind, 'h');
  assert.equal(blocks[0].text, 'Chapter One');
  assert.deepEqual(blocks.filter(b => b.kind === 'h').map(b => b.text), ['Chapter One', 'Chapter Two', 'Chapter Three'], 'repeated chapter headings at page tops are kept');
  assert.ok(blocks[1].text.endsWith('extraordinary ending here.'), blocks[1].text);
  assert.ok(blocks.some(b => b.text === `${LONG} short end.`), 'gap starts a paragraph');
  assert.ok(blocks.some(b => b.text.includes('continues into page three without a break.')), 'paragraph continues across pages');
});
