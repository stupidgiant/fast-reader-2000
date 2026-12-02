// Everything saved on this device (IndexedDB). Works offline; nothing here needs an account.
//   meta     — small card per book for the library list
//   books    — the processed text (words, paragraphs, chapters)
//   files    — the original PDF/EPUB, kept so it can be synced to your other device
//   progress — where you are in each book
//   sessions — reading sessions, for the stats

const DB_NAME = 'stillword', VERSION = 2;
let dbPromise;

function open() {
  dbPromise ??= new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const name of ['meta', 'books', 'files', 'progress', 'sessions']) if (!db.objectStoreNames.contains(name)) db.createObjectStore(name, { keyPath: 'id' });
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
    req.onblocked = () => reject(new Error('Close other Stillword tabs and try again.'));
  });
  return dbPromise;
}

async function run(stores, mode, work) {
  const db = await open();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode);
    let result;
    Promise.resolve(work(Object.fromEntries([stores].flat().map(s => [s, tx.objectStore(s)])))).then(r => { result = r; }, reject);
    tx.oncomplete = () => resolve(result);
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Storage was interrupted.'));
  });
}
const req = r => new Promise((resolve, reject) => { r.onsuccess = () => resolve(r.result); r.onerror = () => reject(r.error); });

export function metaOf(book) {
  return { id: book.id, title: book.title, author: book.author, format: book.format, fileName: book.fileName, size: book.size, addedAt: book.addedAt, wordCount: book.words.length, chapterCount: book.chapters.length };
}

export async function saveBook(book, blob) {
  await run(['meta', 'books', 'files'], 'readwrite', s => {
    s.meta.put(metaOf(book));
    s.books.put(book);
    s.files.put({ id: book.id, blob, name: book.fileName, type: blob.type || (book.format === 'pdf' ? 'application/pdf' : 'application/epub+zip') });
  });
}
/** Save a converted book (text only; the original file is unchanged). */
export const putBook = book => run(['meta', 'books'], 'readwrite', s => { s.meta.put(metaOf(book)); s.books.put(book); });
export const getBook = id => run('books', 'readonly', s => req(s.books.get(id)));
export const getFile = id => run('files', 'readonly', s => req(s.files.get(id)));
export const listMeta = () => run('meta', 'readonly', s => req(s.meta.getAll()));
export const getProgress = id => run('progress', 'readonly', s => req(s.progress.get(id)));
export const listProgress = () => run('progress', 'readonly', s => req(s.progress.getAll()));
export const putProgress = record => run('progress', 'readwrite', s => { s.progress.put(record); });
export const putSession = session => run('sessions', 'readwrite', s => { s.sessions.put(session); });
export const listSessions = async bookId => (await run('sessions', 'readonly', s => req(s.sessions.getAll()))).filter(x => !bookId || x.bookId === bookId);
/** Removes a book from THIS device only. Its Drive copy (if any) is never deleted. */
export const removeBook = id => run(['meta', 'books', 'files', 'progress'], 'readwrite', s => { for (const name of ['meta', 'books', 'files', 'progress']) s[name].delete(id); });

/** Ask the browser not to clear our storage when space runs low (important on Android). */
export async function keepStorage() {
  try { return (await navigator.storage?.persisted?.()) || (await navigator.storage?.persist?.()) || false; } catch { return false; }
}
