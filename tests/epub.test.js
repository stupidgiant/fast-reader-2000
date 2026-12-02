import test from 'node:test';
import assert from 'node:assert/strict';
import { DOMParser } from 'linkedom';
import { parseEpub, resolve } from '../src/import/epub.js';
import { buildBook } from '../src/book.js';

const files = {
  'META-INF/container.xml': `<?xml version="1.0"?><container xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`,
  'OEBPS/content.opf': `<?xml version="1.0"?><package xmlns="http://www.idpf.org/2007/opf" xmlns:dc="http://purl.org/dc/elements/1.1/"><metadata><dc:title>Test Book</dc:title><dc:creator>A. Writer</dc:creator></metadata>
    <manifest><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="cover" href="cover.xhtml" media-type="application/xhtml+xml"/><item id="c1" href="text/ch%201.xhtml" media-type="application/xhtml+xml"/><item id="c2" href="text/ch2.xhtml" media-type="application/xhtml+xml"/></manifest>
    <spine><itemref idref="cover"/><itemref idref="nav" linear="no"/><itemref idref="c1"/><itemref idref="c2"/></spine></package>`,
  'OEBPS/nav.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops"><body><nav epub:type="toc"><ol><li><a href="text/ch%201.xhtml">The Beginning</a></li><li><a href="text/ch2.xhtml#x">Two</a></li></ol></nav></body></html>`,
  'OEBPS/cover.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><body><img src="c.jpg"/></body></html>`,
  'OEBPS/text/ch 1.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><head><style>p{}</style></head><body><section><h1>Chapter <em>One</em></h1><p>It was a <b>dark</b>&#160;night.<br/>Rain fell.</p><div><p>Second para.</p></div><script>alert(1)</script></section></body></html>`,
  'OEBPS/text/ch2.xhtml': `<html xmlns="http://www.w3.org/1999/xhtml"><body><div>Loose text in a div. <span>still loose</span></div><ul><li>Item one</li><li>Item two</li></ul></body></html>`,
};

test('EPUB: spine order, toc titles, paragraphs, headings, no scripts', () => {
  const source = parseEpub(p => files[p] ?? null, { DOMParser });
  assert.equal(source.title, 'Test Book');
  assert.equal(source.author, 'A. Writer');
  const book = buildBook(source);
  assert.deepEqual(book.chapters.map(c => c.title), ['The Beginning', 'Two']);
  const paras = book.paras.map(p => `${p.kind}:${book.words.slice(p.start, p.end).join(' ')}`);
  assert.deepEqual(paras, ['h:Chapter One', 'p:It was a dark night. Rain fell.', 'p:Second para.', 'p:Loose text in a div. still loose', 'p:Item one', 'p:Item two']);
  assert.ok(!book.words.includes('alert(1)'));
});

test('EPUB paths cannot escape the archive', () => {
  assert.equal(resolve('OEBPS/content.opf', 'text/ch%201.xhtml#a'), 'OEBPS/text/ch 1.xhtml');
  assert.throws(() => resolve('a/b.opf', 'https://evil.example/x'));
});
