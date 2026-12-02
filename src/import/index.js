// One door in for every book file.
import { buildBook } from '../book.js';
import { importPdf } from './pdf.js';
import { importEpub } from './epub.js';

export function formatOf(file) {
  if (/\.epub$/i.test(file.name) || file.type === 'application/epub+zip') return 'epub';
  if (/\.pdf$/i.test(file.name) || file.type === 'application/pdf') return 'pdf';
  return null;
}

/** SHA-256 of the file's bytes: the same book has the same id on every device, whatever its file name. */
export async function bookId(buffer) {
  const hash = await crypto.subtle.digest('SHA-256', buffer);
  return [...new Uint8Array(hash)].map(b => b.toString(16).padStart(2, '0')).join('');
}

/** @returns {Promise<object>} a book record ready to store */
export async function importBook(file, buffer, onProgress) {
  const format = formatOf(file);
  if (!format) throw new Error('UNSUPPORTED');
  const source = format === 'pdf' ? await importPdf(buffer.slice(0), file.name, onProgress) : await importEpub(buffer);
  const book = buildBook({ ...source, title: source.title || file.name.replace(/\.(pdf|epub)$/i, '') });
  if (!book.words.length) throw new Error('NO_TEXT');
  return { ...book, id: await bookId(buffer), format, fileName: file.name, size: buffer.byteLength, addedAt: Date.now() };
}
