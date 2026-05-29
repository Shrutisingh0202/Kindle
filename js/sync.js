// sync.js — GitHub Gist sync for annotations & bookmarks

const Sync = {
  async getConfig() {
    const token = await DB.Settings.get('gh_token');
    const gistId = await DB.Settings.get('gist_id');
    return { token, gistId };
  },

  async saveConfig(token, gistId) {
    await DB.Settings.set('gh_token', token);
    if (gistId) await DB.Settings.set('gist_id', gistId);
  },

  async testConnection(token) {
    try {
      const r = await fetch('https://api.github.com/user', {
        headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github.v3+json' }
      });
      return r.ok;
    } catch { return false; }
  },

  // Build the full sync payload (all annotations + bookmarks, NO pdf data)
  async buildPayload() {
    const books = await DB.Books.getAll();
    const payload = {};
    for (const book of books) {
      const annotations = await DB.Annotations.getForBook(book.id);
      const bookmarks = await DB.Bookmarks.getForBook(book.id);
      // Strip imageData from bookmarks (can be large), keep everything else
      const bmsClean = bookmarks.map(b => {
        const { imageData, ...rest } = b;
        return rest;
      });
      payload[book.id] = {
        title: book.title,
        totalPages: book.totalPages,
        currentPage: book.currentPage,
        lastRead: book.lastRead,
        annotations,
        bookmarks: bmsClean
      };
    }
    return payload;
  },

  async push() {
    const { token, gistId } = await Sync.getConfig();
    if (!token) throw new Error('No GitHub token configured. Go to Settings to set it up.');

    const payload = await Sync.buildPayload();
    const content = JSON.stringify(payload, null, 2);

    let url = 'https://api.github.com/gists';
    let method = 'POST';
    let body = {
      description: 'MyLibrary sync data',
      public: false,
      files: { 'mylibrary-data.json': { content } }
    };

    if (gistId) {
      url = `https://api.github.com/gists/${gistId}`;
      method = 'PATCH';
    }

    const r = await fetch(url, {
      method,
      headers: {
        Authorization: `token ${token}`,
        Accept: 'application/vnd.github.v3+json',
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(body)
    });

    if (!r.ok) {
      const err = await r.json().catch(() => ({}));
      throw new Error(err.message || `GitHub error ${r.status}`);
    }

    const data = await r.json();
    if (!gistId) {
      await DB.Settings.set('gist_id', data.id);
      document.getElementById('gist-id').value = data.id;
    }
    return data.id;
  },

  async pull() {
    const { token, gistId } = await Sync.getConfig();
    if (!token) throw new Error('No GitHub token configured.');
    if (!gistId) throw new Error('No Gist ID found. Push first or enter a Gist ID in Settings.');

    const r = await fetch(`https://api.github.com/gists/${gistId}`, {
      headers: { Authorization: `token ${token}`, Accept: 'application/vnd.github.v3+json' }
    });
    if (!r.ok) throw new Error(`Could not fetch Gist: ${r.status}`);

    const data = await r.json();
    const file = data.files['mylibrary-data.json'];
    if (!file) throw new Error('Sync file not found in Gist.');

    // Fetch raw content if truncated
    let content = file.content;
    if (file.truncated) {
      const raw = await fetch(file.raw_url);
      content = await raw.text();
    }

    const payload = JSON.parse(content);

    // Merge: update annotations and bookmarks, don't overwrite local PDF data
    for (const [bookId, remote] of Object.entries(payload)) {
      const localBook = await DB.Books.get(bookId);

      if (localBook) {
        // Merge progress (take latest)
        if (remote.lastRead > (localBook.lastRead || 0)) {
          localBook.currentPage = remote.currentPage;
          localBook.lastRead = remote.lastRead;
          await DB.Books.save(localBook);
        }
        // Replace annotations
        await DB.Annotations.clearForBook(bookId);
        for (const ann of (remote.annotations || [])) {
          await DB.Annotations.save(ann);
        }
        // Merge bookmarks (keep local imageData if present)
        for (const bm of (remote.bookmarks || [])) {
          const existing = await DB.Bookmarks.get(bm.id);
          await DB.Bookmarks.save({ ...bm, imageData: existing?.imageData || null });
        }
      }
      // If book not local, store metadata only (PDF will need re-upload)
    }

    return Object.keys(payload).length;
  }
};

window.Sync = Sync;
