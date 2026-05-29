// app.js — main application controller

const App = {
  _pendingNoteData: null,
  _currentTheme: 'cream',
  _fontScale: 1.0,
  _scrollMode: 'paginated',

  async init() {
    await App.loadSettings();
    await App.renderLibrary();
    App.setupEventListeners();
    App.initPWA();
  },

  // ===== SETTINGS LOAD =====
  async loadSettings() {
    App._currentTheme = await DB.Settings.get('theme', 'cream');
    App._fontScale = parseFloat(await DB.Settings.get('font_scale', '1.0'));
    App._scrollMode = await DB.Settings.get('scroll_mode', 'paginated');
    App.applyTheme(App._currentTheme);

    const token = await DB.Settings.get('gh_token', '');
    const gistId = await DB.Settings.get('gist_id', '');
    document.getElementById('gh-token').value = token;
    document.getElementById('gist-id').value = gistId;

    const fontLabel = Math.round(App._fontScale * 100) + '%';
    document.getElementById('font-size-label').textContent = fontLabel;

    // Load custom icon
    const iconData = await DB.Settings.get('app_icon', null);
    if (iconData) App.applyCustomIcon(iconData);

    // Scroll mode UI
    document.querySelectorAll('.toggle-btn[data-scroll]').forEach(btn => {
      btn.classList.toggle('active', btn.dataset.scroll === App._scrollMode);
    });

    // Theme swatch
    document.querySelectorAll('.swatch').forEach(s => {
      s.classList.toggle('active', s.dataset.theme === App._currentTheme);
    });
  },

  applyTheme(theme) {
    document.documentElement.setAttribute('data-theme', theme);
    App._currentTheme = theme;
    const colors = { cream: '#1a1208', dark: '#1a1208', white: '#ffffff', night: '#0d0d0d' };
    document.querySelector('meta[name=theme-color]').setAttribute('content', colors[theme] || '#1a1208');
  },

  applyCustomIcon(dataURL) {
    document.getElementById('app-logo-img').src = dataURL;
    document.getElementById('current-icon-preview').src = dataURL;
    document.getElementById('apple-touch-icon').href = dataURL;
    document.getElementById('favicon').href = dataURL;
    // Update manifest icon dynamically
    App.updateManifestIcon(dataURL);
  },

  updateManifestIcon(dataURL) {
    // Inject a custom manifest with the new icon
    const manifestData = {
      name: 'MyLibrary',
      short_name: 'MyLibrary',
      start_url: './',
      display: 'standalone',
      background_color: '#1a1208',
      theme_color: '#1a1208',
      orientation: 'portrait',
      icons: [
        { src: dataURL, sizes: '192x192', type: 'image/png', purpose: 'any maskable' },
        { src: dataURL, sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
      ]
    };
    const blob = new Blob([JSON.stringify(manifestData)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    let link = document.querySelector('link[rel="manifest"]');
    if (!link) { link = document.createElement('link'); link.rel = 'manifest'; document.head.appendChild(link); }
    link.href = url;
  },

  // ===== LIBRARY =====
  async renderLibrary() {
    const books = await DB.Books.getAll();
    const grid = document.getElementById('book-grid');
    const empty = document.getElementById('empty-library');

    grid.innerHTML = '';

    if (books.length === 0) {
      empty.style.display = 'flex';
      return;
    }
    empty.style.display = 'none';

    books.sort((a, b) => (b.lastRead || 0) - (a.lastRead || 0));

    books.forEach(book => {
      const card = document.createElement('div');
      card.className = 'book-card';
      card.dataset.bookId = book.id;

      const pct = book.totalPages ? Math.round((book.currentPage / book.totalPages) * 100) : 0;
      const initial = (book.title || '?')[0].toUpperCase();
      const colors = ['#8B4513','#2E7D32','#1565C0','#6A1B9A','#C62828','#00695C'];
      const color = colors[book.id.charCodeAt(0) % colors.length];

      card.innerHTML = `
        <div class="book-cover" style="background: linear-gradient(135deg, ${color} 0%, ${color}cc 100%)">
          <span class="book-cover-initial">${initial}</span>
          <div class="book-progress-bar">
            <div class="book-progress-fill" style="width:${pct}%"></div>
          </div>
        </div>
        <div class="book-info">
          <div class="book-name">${escHtml(book.title)}</div>
          <div class="book-pages">${book.currentPage || 1} / ${book.totalPages || '?'} pages</div>
        </div>
        <button class="book-delete" title="Remove book">✕</button>
      `;

      card.querySelector('.book-delete').addEventListener('click', async e => {
        e.stopPropagation();
        if (confirm(`Remove "${book.title}" from library?\n(Your annotations are kept in sync data)`)) {
          await DB.Books.delete(book.id);
          await App.renderLibrary();
          showToast('Book removed');
        }
      });

      card.addEventListener('click', () => App.openBook(book.id));
      grid.appendChild(card);
    });
  },

  async openBook(bookId) {
    const book = await DB.Books.get(bookId);
    if (!book || !book.pdfData) {
      showToast('PDF data not found. Please re-upload.');
      return;
    }

    App.showScreen('reader-screen');
    Reader.scrollMode = App._scrollMode;
    Reader.fontScale = App._fontScale;

    await Reader.load(bookId, book.title, book.pdfData);
    document.getElementById('pdf-container').scrollTop = 0;
  },

  showScreen(id) {
    document.querySelectorAll('.screen').forEach(s => s.classList.remove('active'));
    document.getElementById(id).classList.add('active');
  },

  // ===== UPLOAD PDF =====
  async handlePDFUpload(files) {
    for (const file of files) {
      if (!file.name.endsWith('.pdf')) continue;
      showToast('Loading ' + file.name + '…');
      try {
        const arrayBuffer = await file.arrayBuffer();
        const pdfData = new Uint8Array(arrayBuffer);

        // Get page count
        const pdf = await pdfjsLib.getDocument({ data: pdfData }).promise;
        const totalPages = pdf.numPages;

        const id = 'book_' + Date.now() + '_' + Math.random().toString(36).slice(2, 7);
        const book = {
          id,
          title: file.name.replace(/\.pdf$/i, ''),
          totalPages,
          currentPage: 1,
          pdfData: arrayBuffer,  // stored as ArrayBuffer in IDB
          addedAt: Date.now(),
          lastRead: Date.now()
        };

        await DB.Books.save(book);
        showToast(`"${book.title}" added!`);
      } catch (err) {
        showToast('Error loading PDF: ' + err.message);
        console.error(err);
      }
    }
    await App.renderLibrary();
  },

  // ===== BOOKMARKS =====
  async openBookmarkModal(pageNum) {
    const modal = document.getElementById('bookmark-modal');
    const existing = Reader.bookmarks.find(b => b.pageNum === pageNum);

    document.getElementById('bm-page-label').textContent = pageNum;
    document.getElementById('bm-note').value = existing?.note || '';

    const preview = document.getElementById('bm-img-preview');
    preview.innerHTML = existing?.imageData
      ? `<img src="${existing.imageData}" style="width:100%;height:100%;object-fit:cover;border-radius:4px" />`
      : '<span>No image</span>';

    document.getElementById('remove-bm-btn').style.display = existing ? 'inline-flex' : 'none';
    modal.dataset.pageNum = pageNum;
    modal._imageData = existing?.imageData || null;

    modal.classList.remove('hidden');
  },

  async saveBookmark(pageNum, note, imageData) {
    const id = `bm_${Reader.bookId}_${pageNum}`;
    const bm = { id, bookId: Reader.bookId, pageNum, note, imageData, createdAt: Date.now() };
    await DB.Bookmarks.save(bm);

    const idx = Reader.bookmarks.findIndex(b => b.pageNum === pageNum);
    if (idx >= 0) Reader.bookmarks[idx] = bm;
    else Reader.bookmarks.push(bm);

    Reader.renderBookmarkRibbon(pageNum);
    showToast('Bookmark saved 🔖');
  },

  async removeBookmark(pageNum) {
    const id = `bm_${Reader.bookId}_${pageNum}`;
    await DB.Bookmarks.delete(id);
    Reader.bookmarks = Reader.bookmarks.filter(b => b.pageNum !== pageNum);
    Reader.renderBookmarkRibbon(pageNum);
    showToast('Bookmark removed');
  },

  async renderBookmarksList() {
    const list = document.getElementById('bookmarks-list');
    const bms = Reader.bookmarks.sort((a, b) => a.pageNum - b.pageNum);
    list.innerHTML = '';

    if (bms.length === 0) {
      list.innerHTML = '<p style="padding:20px;color:var(--text-muted);font-size:0.85rem;text-align:center">No bookmarks yet</p>';
      return;
    }

    bms.forEach(bm => {
      const item = document.createElement('div');
      item.className = 'bookmark-item';
      const thumb = bm.imageData
        ? `<img src="${bm.imageData}" class="bookmark-thumb" />`
        : `<div class="bookmark-thumb-placeholder">🔖</div>`;

      item.innerHTML = `
        ${thumb}
        <div class="bookmark-info">
          <span class="bookmark-page">Page ${bm.pageNum}</span>
          ${bm.note ? `<span class="bookmark-note">${escHtml(bm.note)}</span>` : ''}
        </div>
      `;
      item.addEventListener('click', () => {
        closeAllPanels();
        Reader.goToPage(bm.pageNum, true);
      });
      list.appendChild(item);
    });
  },

  // ===== TOC =====
  async renderTOC() {
    const list = document.getElementById('toc-list');
    list.innerHTML = '';

    try {
      const outline = await Reader.pdfDoc.getOutline();
      if (!outline || outline.length === 0) {
        list.innerHTML = '<p style="padding:20px;color:var(--text-muted);font-size:0.85rem;text-align:center">No table of contents</p>';
        return;
      }

      const renderItems = (items, level = 1) => {
        items.forEach(item => {
          const el = document.createElement('div');
          el.className = `toc-item level-${Math.min(level, 3)}`;
          el.textContent = item.title;
          el.addEventListener('click', async () => {
            if (item.dest) {
              try {
                const dest = typeof item.dest === 'string'
                  ? await Reader.pdfDoc.getDestination(item.dest)
                  : item.dest;
                if (dest) {
                  const ref = dest[0];
                  const pageIndex = await Reader.pdfDoc.getPageIndex(ref);
                  closeAllPanels();
                  Reader.goToPage(pageIndex + 1, true);
                }
              } catch(e) { console.warn('TOC nav error', e); }
            }
          });
          list.appendChild(el);
          if (item.items && item.items.length) renderItems(item.items, level + 1);
        });
      };

      renderItems(outline);
    } catch (e) {
      list.innerHTML = '<p style="padding:20px;color:var(--text-muted);font-size:0.85rem;text-align:center">Could not load contents</p>';
    }
  },

  // ===== SEARCH =====
  async searchInBook(query) {
    const results = document.getElementById('search-results');
    results.innerHTML = '<div class="spinner" style="margin:20px auto"></div>';

    if (!query.trim()) { results.innerHTML = ''; return; }

    const found = [];
    for (let i = 1; i <= Reader.totalPages; i++) {
      const page = await Reader.pdfDoc.getPage(i);
      const textContent = await page.getTextContent();
      const text = textContent.items.map(it => it.str).join(' ');
      const lower = text.toLowerCase();
      const qLower = query.toLowerCase();

      let pos = lower.indexOf(qLower);
      while (pos !== -1 && found.length < 50) {
        const snippet = text.substring(Math.max(0, pos - 40), pos + query.length + 40);
        found.push({ page: i, snippet, pos });
        pos = lower.indexOf(qLower, pos + 1);
      }
    }

    results.innerHTML = '';
    if (found.length === 0) {
      results.innerHTML = '<p style="padding:16px;color:var(--text-muted);font-size:0.85rem">No results found</p>';
      return;
    }

    found.forEach(r => {
      const item = document.createElement('div');
      item.className = 'search-result-item';
      const highlighted = escHtml(r.snippet).replace(
        new RegExp(escRegex(query), 'gi'),
        m => `<mark>${m}</mark>`
      );
      item.innerHTML = `<div class="search-result-page">Page ${r.page}</div>
        <div class="search-result-text">…${highlighted}…</div>`;
      item.addEventListener('click', () => {
        closeAllPanels();
        Reader.goToPage(r.page, true);
      });
      results.appendChild(item);
    });

    showToast(`Found ${found.length} result${found.length !== 1 ? 's' : ''}`);
  },

  // ===== PWA =====
  initPWA() {
    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('sw.js').catch(e => console.warn('SW:', e));
    }
  },

  // ===== EVENT LISTENERS =====
  setupEventListeners() {
    // Upload FAB
    document.getElementById('upload-fab').addEventListener('click', () => {
      document.getElementById('pdf-upload').click();
    });
    document.getElementById('pdf-upload').addEventListener('change', e => {
      if (e.target.files.length) App.handlePDFUpload(e.target.files);
      e.target.value = '';
    });

    // Back button
    document.getElementById('back-btn').addEventListener('click', () => {
      App.showScreen('library-screen');
      App.renderLibrary();
    });

    // Bars toggle on tap center
    document.getElementById('pdf-container').addEventListener('click', e => {
      if (e.target.closest('.pdf-text-layer') || e.target.closest('.tap-zone')) return;
      const tb = document.getElementById('reader-topbar');
      const bb = document.getElementById('reader-bottombar');
      const visible = tb.classList.contains('visible');
      tb.classList.toggle('visible', !visible);
      bb.classList.toggle('visible', !visible);
    });

    // Tap zones
    document.getElementById('tap-left').addEventListener('click', () => {
      Reader.goToPage(Reader.currentPage - 1, true);
    });
    document.getElementById('tap-right').addEventListener('click', () => {
      Reader.goToPage(Reader.currentPage + 1, true);
    });

    // Nav buttons
    document.getElementById('prev-page-btn').addEventListener('click', () => {
      Reader.goToPage(Reader.currentPage - 1, true);
    });
    document.getElementById('next-page-btn').addEventListener('click', () => {
      Reader.goToPage(Reader.currentPage + 1, true);
    });

    // Slider
    document.getElementById('page-slider').addEventListener('input', e => {
      Reader.goToPage(parseInt(e.target.value));
    });

    // Keyboard
    document.addEventListener('keydown', e => {
      if (document.getElementById('reader-screen').classList.contains('active')) {
        if (e.key === 'ArrowRight' || e.key === 'ArrowDown') Reader.goToPage(Reader.currentPage + 1, true);
        if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') Reader.goToPage(Reader.currentPage - 1, true);
      }
    });

    // Swipe gesture
    let touchStartX = 0, touchStartY = 0;
    document.getElementById('pdf-container').addEventListener('touchstart', e => {
      touchStartX = e.touches[0].clientX;
      touchStartY = e.touches[0].clientY;
    }, { passive: true });
    document.getElementById('pdf-container').addEventListener('touchend', e => {
      if (Reader.scrollMode === 'continuous') return;
      const dx = e.changedTouches[0].clientX - touchStartX;
      const dy = e.changedTouches[0].clientY - touchStartY;
      if (Math.abs(dx) > Math.abs(dy) && Math.abs(dx) > 50) {
        if (dx < 0) Reader.goToPage(Reader.currentPage + 1, true);
        else Reader.goToPage(Reader.currentPage - 1, true);
      }
    }, { passive: true });

    // Settings button
    document.getElementById('settings-btn').addEventListener('click', () => {
      document.getElementById('settings-modal').classList.remove('hidden');
    });

    // Display button
    document.getElementById('display-btn').addEventListener('click', () => {
      document.getElementById('display-modal').classList.remove('hidden');
    });

    // Bookmark button
    document.getElementById('bookmark-btn').addEventListener('click', () => {
      App.openBookmarkModal(Reader.currentPage);
    });

    // Search button
    document.getElementById('search-btn').addEventListener('click', () => {
      openPanel('search-panel');
    });

    // TOC button
    document.getElementById('toc-btn').addEventListener('click', () => {
      App.renderTOC();
      openPanel('toc-panel');
    });

    // Annotation toolbar
    document.querySelectorAll('.tool-btn').forEach(btn => {
      btn.addEventListener('click', () => {
        document.querySelectorAll('.tool-btn').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        Reader.setTool(btn.dataset.tool);
      });
    });

    // Modal closes
    document.querySelectorAll('.modal-backdrop, .modal-close').forEach(el => {
      el.addEventListener('click', () => {
        el.closest('.modal').classList.add('hidden');
      });
    });

    document.querySelectorAll('.panel-close').forEach(el => {
      el.addEventListener('click', () => {
        el.closest('.side-panel').classList.remove('open');
        setTimeout(() => el.closest('.side-panel').classList.add('hidden'), 300);
      });
    });

    // Display settings
    document.getElementById('font-up').addEventListener('click', async () => {
      App._fontScale = Math.min(2.0, App._fontScale + 0.1);
      document.getElementById('font-size-label').textContent = Math.round(App._fontScale * 100) + '%';
      Reader.fontScale = App._fontScale;
      await DB.Settings.set('font_scale', App._fontScale);
      Reader.rerender();
    });
    document.getElementById('font-down').addEventListener('click', async () => {
      App._fontScale = Math.max(0.6, App._fontScale - 0.1);
      document.getElementById('font-size-label').textContent = Math.round(App._fontScale * 100) + '%';
      Reader.fontScale = App._fontScale;
      await DB.Settings.set('font_scale', App._fontScale);
      Reader.rerender();
    });

    document.querySelectorAll('.swatch').forEach(s => {
      s.addEventListener('click', async () => {
        document.querySelectorAll('.swatch').forEach(x => x.classList.remove('active'));
        s.classList.add('active');
        App.applyTheme(s.dataset.theme);
        await DB.Settings.set('theme', s.dataset.theme);
      });
    });

    document.querySelectorAll('.toggle-btn[data-scroll]').forEach(btn => {
      btn.addEventListener('click', async () => {
        document.querySelectorAll('.toggle-btn[data-scroll]').forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        App._scrollMode = btn.dataset.scroll;
        Reader.scrollMode = App._scrollMode;
        await DB.Settings.set('scroll_mode', App._scrollMode);
        if (Reader.pdfDoc) Reader.rerender();
      });
    });

    // Sync
    document.getElementById('save-sync-btn').addEventListener('click', async () => {
      const token = document.getElementById('gh-token').value.trim();
      const gistId = document.getElementById('gist-id').value.trim();
      const status = document.getElementById('sync-status');
      status.textContent = 'Testing…'; status.className = 'sync-status';
      if (!token) { status.textContent = 'Please enter a token.'; status.className = 'sync-status err'; return; }
      const ok = await Sync.testConnection(token);
      if (ok) {
        await Sync.saveConfig(token, gistId);
        status.textContent = '✓ Connected! Token saved.'; status.className = 'sync-status ok';
      } else {
        status.textContent = '✗ Invalid token or no internet.'; status.className = 'sync-status err';
      }
    });

    document.getElementById('sync-btn').addEventListener('click', async () => {
      try {
        showToast('Syncing…');
        await Sync.push();
        showToast('✓ Synced to cloud');
      } catch (e) {
        showToast('Sync error: ' + e.message);
        console.error(e);
      }
    });

    // Clear library
    document.getElementById('clear-library-btn').addEventListener('click', async () => {
      if (confirm('This will remove all books and annotations from this device. Are you sure?')) {
        await DB.Books.clearAll();
        document.getElementById('settings-modal').classList.add('hidden');
        App.showScreen('library-screen');
        await App.renderLibrary();
        showToast('Library cleared');
      }
    });

    // App icon change
    document.getElementById('change-icon-btn').addEventListener('click', () => {
      document.getElementById('icon-upload').click();
    });
    document.getElementById('icon-upload').addEventListener('change', async e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = async ev => {
        const dataURL = ev.target.result;
        App.applyCustomIcon(dataURL);
        await DB.Settings.set('app_icon', dataURL);
        showToast('App icon updated! Reinstall the app to see it.');
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    // Bookmark modal
    document.getElementById('bm-upload-img-btn').addEventListener('click', () => {
      document.getElementById('bm-img-upload').click();
    });
    document.getElementById('bm-img-upload').addEventListener('change', e => {
      const file = e.target.files[0];
      if (!file) return;
      const reader = new FileReader();
      reader.onload = ev => {
        document.getElementById('bookmark-modal')._imageData = ev.target.result;
        document.getElementById('bm-img-preview').innerHTML =
          `<img src="${ev.target.result}" style="width:100%;height:100%;object-fit:cover;border-radius:4px" />`;
      };
      reader.readAsDataURL(file);
      e.target.value = '';
    });

    document.getElementById('save-bm-btn').addEventListener('click', async () => {
      const modal = document.getElementById('bookmark-modal');
      const pageNum = parseInt(modal.dataset.pageNum);
      const note = document.getElementById('bm-note').value.trim();
      const imageData = modal._imageData || null;
      await App.saveBookmark(pageNum, note, imageData);
      modal.classList.add('hidden');
    });

    document.getElementById('remove-bm-btn').addEventListener('click', async () => {
      const modal = document.getElementById('bookmark-modal');
      const pageNum = parseInt(modal.dataset.pageNum);
      await App.removeBookmark(pageNum);
      modal.classList.add('hidden');
    });

    // Bookmarks list panel (triggered from bookmark icon long press or double tap)
    document.getElementById('bookmark-btn').addEventListener('dblclick', () => {
      App.renderBookmarksList();
      openPanel('bookmarks-panel');
    });

    // Ensure topbar and bottombar start visible in reader
    const tb = document.getElementById('reader-topbar');
    const bb = document.getElementById('reader-bottombar');
    document.getElementById('reader-screen').addEventListener('transitionend', () => {});
    // Show bars when entering reader
    const enterReader = () => {
      tb.classList.add('visible');
      bb.classList.add('visible');
      setTimeout(() => { tb.classList.remove('visible'); bb.classList.remove('visible'); }, 3000);
    };
    document.getElementById('back-btn').addEventListener('click', () => {
      tb.classList.remove('visible'); bb.classList.remove('visible');
    });
    // Show bars on entering reader screen
    const origOpenBook = App.openBook.bind(App);
    App.openBook = async function(bookId) {
      await origOpenBook(bookId);
      tb.classList.add('visible');
      bb.classList.add('visible');
    };

    // Search
    document.getElementById('do-search-btn').addEventListener('click', () => {
      App.searchInBook(document.getElementById('search-input').value);
    });
    document.getElementById('search-input').addEventListener('keydown', e => {
      if (e.key === 'Enter') App.searchInBook(e.target.value);
    });

    // Pinch zoom
    let lastDist = 0;
    document.getElementById('pdf-container').addEventListener('touchstart', e => {
      if (e.touches.length === 2) {
        lastDist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
      }
    }, { passive: true });
    document.getElementById('pdf-container').addEventListener('touchmove', async e => {
      if (e.touches.length === 2) {
        const dist = Math.hypot(
          e.touches[0].clientX - e.touches[1].clientX,
          e.touches[0].clientY - e.touches[1].clientY
        );
        const delta = dist - lastDist;
        lastDist = dist;
        if (Math.abs(delta) > 5) {
          App._fontScale = Math.max(0.6, Math.min(2.5, App._fontScale + delta * 0.005));
          Reader.fontScale = App._fontScale;
          document.getElementById('font-size-label').textContent = Math.round(App._fontScale * 100) + '%';
        }
      }
    }, { passive: true });
    document.getElementById('pdf-container').addEventListener('touchend', async () => {
      if (lastDist > 0) {
        lastDist = 0;
        await DB.Settings.set('font_scale', App._fontScale);
        Reader.rerender();
      }
    });
  }
};

// ===== PANEL UTILS =====
function openPanel(id) {
  closeAllPanels();
  const panel = document.getElementById(id);
  panel.classList.remove('hidden');
  requestAnimationFrame(() => panel.classList.add('open'));
}
function closeAllPanels() {
  document.querySelectorAll('.side-panel').forEach(p => {
    p.classList.remove('open');
    setTimeout(() => p.classList.add('hidden'), 300);
  });
}

// ===== HELPERS =====
function escHtml(str) {
  return String(str).replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;').replace(/"/g,'&quot;');
}
function escRegex(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

window.App = App;
window.openPanel = openPanel;
window.closeAllPanels = closeAllPanels;

// Boot
document.addEventListener('DOMContentLoaded', () => App.init());
