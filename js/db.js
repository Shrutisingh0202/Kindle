// db.js — IndexedDB wrapper for offline storage

const DB_NAME = 'mylibrary';
const DB_VERSION = 2;

let db = null;

function openDB() {
  return new Promise((resolve, reject) => {
    if (db) return resolve(db);
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = e => {
      const d = e.target.result;
      if (!d.objectStoreNames.contains('books')) {
        const books = d.createObjectStore('books', { keyPath: 'id' });
        books.createIndex('by_title', 'title');
      }
      if (!d.objectStoreNames.contains('annotations')) {
        const ann = d.createObjectStore('annotations', { keyPath: 'id', autoIncrement: true });
        ann.createIndex('by_book', 'bookId');
      }
      if (!d.objectStoreNames.contains('bookmarks')) {
        const bm = d.createObjectStore('bookmarks', { keyPath: 'id' });
        bm.createIndex('by_book', 'bookId');
      }
      if (!d.objectStoreNames.contains('settings')) {
        d.createObjectStore('settings', { keyPath: 'key' });
      }
    };
    req.onsuccess = e => { db = e.target.result; resolve(db); };
    req.onerror = () => reject(req.error);
  });
}

async function tx(storeName, mode, fn) {
  const d = await openDB();
  return new Promise((resolve, reject) => {
    const t = d.transaction(storeName, mode);
    const store = t.objectStore(storeName);
    const req = fn(store);
    if (req && req.onsuccess !== undefined) {
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    } else {
      t.oncomplete = () => resolve();
      t.onerror = () => reject(t.error);
    }
  });
}

// ===== BOOKS =====
const Books = {
  async save(book) {
    return tx('books', 'readwrite', s => s.put(book));
  },
  async get(id) {
    return tx('books', 'readonly', s => s.get(id));
  },
  async getAll() {
    return new Promise(async (resolve, reject) => {
      const d = await openDB();
      const t = d.transaction('books', 'readonly');
      const store = t.objectStore('books');
      const req = store.getAll();
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async delete(id) {
    return tx('books', 'readwrite', s => s.delete(id));
  },
  async updateProgress(id, page) {
    const book = await Books.get(id);
    if (book) { book.currentPage = page; book.lastRead = Date.now(); await Books.save(book); }
  },
  async clearAll() {
    return tx('books', 'readwrite', s => s.clear());
  }
};

// ===== ANNOTATIONS =====
const Annotations = {
  async save(ann) {
    const d = await openDB();
    return new Promise((resolve, reject) => {
      const t = d.transaction('annotations', 'readwrite');
      const store = t.objectStore('annotations');
      const req = ann.id ? store.put(ann) : store.add(ann);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async getForBook(bookId) {
    return new Promise(async (resolve, reject) => {
      const d = await openDB();
      const t = d.transaction('annotations', 'readonly');
      const idx = t.objectStore('annotations').index('by_book');
      const req = idx.getAll(bookId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async delete(id) {
    return tx('annotations', 'readwrite', s => s.delete(id));
  },
  async clearForBook(bookId) {
    const anns = await Annotations.getForBook(bookId);
    const d = await openDB();
    return new Promise((resolve, reject) => {
      const t = d.transaction('annotations', 'readwrite');
      const store = t.objectStore('annotations');
      let count = anns.length;
      if (count === 0) return resolve();
      anns.forEach(a => {
        const r = store.delete(a.id);
        r.onsuccess = () => { if (--count === 0) resolve(); };
        r.onerror = () => reject(r.error);
      });
    });
  }
};

// ===== BOOKMARKS =====
const Bookmarks = {
  async save(bm) {
    return tx('bookmarks', 'readwrite', s => s.put(bm));
  },
  async getForBook(bookId) {
    return new Promise(async (resolve, reject) => {
      const d = await openDB();
      const t = d.transaction('bookmarks', 'readonly');
      const idx = t.objectStore('bookmarks').index('by_book');
      const req = idx.getAll(bookId);
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => reject(req.error);
    });
  },
  async get(id) {
    return tx('bookmarks', 'readonly', s => s.get(id));
  },
  async delete(id) {
    return tx('bookmarks', 'readwrite', s => s.delete(id));
  }
};

// ===== SETTINGS =====
const Settings = {
  async set(key, value) {
    return tx('settings', 'readwrite', s => s.put({ key, value }));
  },
  async get(key, fallback = null) {
    return new Promise(async (resolve, reject) => {
      const d = await openDB();
      const t = d.transaction('settings', 'readonly');
      const req = t.objectStore('settings').get(key);
      req.onsuccess = () => resolve(req.result ? req.result.value : fallback);
      req.onerror = () => resolve(fallback);
    });
  }
};

window.DB = { Books, Annotations, Bookmarks, Settings };
