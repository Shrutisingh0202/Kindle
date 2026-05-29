// reader.js — PDF rendering engine, text selection, annotations

pdfjsLib.GlobalWorkerOptions.workerSrc =
  'https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js';

const Reader = {
  pdfDoc: null,
  bookId: null,
  bookTitle: '',
  totalPages: 0,
  currentPage: 1,
  scale: 1.0,
  fontScale: 1.0,
  scrollMode: 'paginated', // 'paginated' | 'continuous'
  renderTask: null,
  annotations: [],
  bookmarks: [],
  pageElements: {},   // pageNum -> { wrapper, canvas, textLayer, annLayer }
  renderedPages: new Set(),
  pendingAnnotation: null,  // { type, color?, pageNum, rects }

  async load(bookId, bookTitle, pdfData) {
    Reader.bookId = bookId;
    Reader.bookTitle = bookTitle;
    Reader.renderedPages.clear();
    Reader.pageElements = {};

    document.getElementById('reader-book-title').textContent = bookTitle;
    document.getElementById('pdf-viewer').innerHTML = '';

    const loadingTask = pdfjsLib.getDocument({ data: pdfData });
    Reader.pdfDoc = await loadingTask.promise;
    Reader.totalPages = Reader.pdfDoc.numPages;

    document.getElementById('page-slider').max = Reader.totalPages;

    // Load saved state
    const book = await DB.Books.get(bookId);
    Reader.currentPage = book?.currentPage || 1;

    // Load annotations & bookmarks
    Reader.annotations = await DB.Annotations.getForBook(bookId);
    Reader.bookmarks = await DB.Bookmarks.getForBook(bookId);

    if (Reader.scrollMode === 'continuous') {
      await Reader.renderAllPages();
    } else {
      await Reader.renderPage(Reader.currentPage);
    }

    Reader.updateUI();
    Reader.setupIntersectionObserver();
  },

  async renderPage(pageNum, forceRerender = false) {
    if (Reader.renderedPages.has(pageNum) && !forceRerender) return;

    const page = await Reader.pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: Reader.getScale() });

    let wrapper = Reader.pageElements[pageNum]?.wrapper;
    if (!wrapper) {
      wrapper = document.createElement('div');
      wrapper.className = 'page-wrapper';
      wrapper.dataset.page = pageNum;
      wrapper.style.width = viewport.width + 'px';

      const canvas = document.createElement('canvas');
      canvas.className = 'page-canvas';
      canvas.width = viewport.width;
      canvas.height = viewport.height;

      const textLayer = document.createElement('div');
      textLayer.className = 'pdf-text-layer';

      const annLayer = document.createElement('div');
      annLayer.className = 'annotations-layer';

      wrapper.appendChild(canvas);
      wrapper.appendChild(textLayer);
      wrapper.appendChild(annLayer);

      document.getElementById('pdf-viewer').appendChild(wrapper);
      Reader.pageElements[pageNum] = { wrapper, canvas, textLayer, annLayer };

      // Selection events
      textLayer.addEventListener('mouseup', Reader.handleSelection);
      textLayer.addEventListener('touchend', Reader.handleSelection);
    }

    const { canvas, textLayer, annLayer } = Reader.pageElements[pageNum];
    canvas.width = viewport.width;
    canvas.height = viewport.height;
    wrapper.style.width = viewport.width + 'px';

    const ctx = canvas.getContext('2d');
    await page.render({ canvasContext: ctx, viewport }).promise;

    // Text layer
    textLayer.innerHTML = '';
    textLayer.style.width = viewport.width + 'px';
    textLayer.style.height = viewport.height + 'px';
    const textContent = await page.getTextContent();
    pdfjsLib.renderTextLayer({
      textContent,
      container: textLayer,
      viewport,
      textDivs: []
    });
    textLayer.classList.add('selectable');

    // Annotations
    Reader.renderAnnotationsForPage(pageNum, viewport);

    // Bookmark ribbon
    Reader.renderBookmarkRibbon(pageNum);

    Reader.renderedPages.add(pageNum);
  },

  async renderAllPages() {
    const viewer = document.getElementById('pdf-viewer');
    viewer.innerHTML = '';
    Reader.pageElements = {};
    Reader.renderedPages.clear();

    // Create placeholders for all pages
    for (let i = 1; i <= Reader.totalPages; i++) {
      const ph = document.createElement('div');
      ph.className = 'page-loading';
      ph.dataset.page = i;
      ph.innerHTML = '<div class="spinner"></div>';
      viewer.appendChild(ph);
    }

    // Render visible pages first, then rest lazily
    for (let i = 1; i <= Reader.totalPages; i++) {
      await Reader.renderPage(i);
    }
  },

  getScale() {
    const container = document.getElementById('pdf-container');
    const maxW = container.clientWidth * 0.98;
    return Math.min((maxW / 612) * Reader.fontScale, 3.0);
  },

  renderAnnotationsForPage(pageNum, viewport) {
    const { annLayer } = Reader.pageElements[pageNum];
    if (!annLayer) return;
    annLayer.innerHTML = '';

    const pageAnns = Reader.annotations.filter(a => a.pageNum === pageNum);
    pageAnns.forEach(ann => {
      if (!ann.rects) return;
      ann.rects.forEach(rect => {
        const el = document.createElement('div');
        el.className = `annotation-mark ${ann.type}`;
        el.dataset.annId = ann.id;

        const scaleX = viewport.width / (ann.viewportWidth || viewport.width);
        const scaleY = viewport.height / (ann.viewportHeight || viewport.height);

        el.style.left = (rect.left * scaleX) + 'px';
        el.style.top = (rect.top * scaleY) + 'px';
        el.style.width = (rect.width * scaleX) + 'px';
        el.style.height = (rect.height * scaleY) + 'px';

        if (ann.type === 'highlight') {
          el.style.background = ann.color || '#FFE066';
        }
        if (ann.type === 'note') {
          el.textContent = '💬';
          el.title = ann.noteText || '';
        }

        el.addEventListener('click', e => {
          e.stopPropagation();
          if (Reader.currentTool === 'eraser') {
            Reader.deleteAnnotation(ann.id, pageNum);
          } else if (ann.noteText) {
            showToast('📝 ' + ann.noteText);
          }
        });

        annLayer.appendChild(el);
      });
    });
  },

  renderBookmarkRibbon(pageNum) {
    const { wrapper } = Reader.pageElements[pageNum];
    if (!wrapper) return;
    const existing = wrapper.querySelector('.page-bookmark-ribbon');
    if (existing) existing.remove();

    const bm = Reader.bookmarks.find(b => b.pageNum === pageNum);
    if (!bm) return;

    const ribbon = document.createElement('div');
    ribbon.className = 'page-bookmark-ribbon';
    ribbon.style.cssText = 'position:absolute;top:0;right:12px;width:32px;z-index:10;cursor:pointer;filter:drop-shadow(0 2px 4px rgba(0,0,0,0.3))';

    if (bm.imageData) {
      const img = document.createElement('img');
      img.src = bm.imageData;
      img.style.cssText = 'width:32px;border-radius:0 0 4px 4px;';
      ribbon.appendChild(img);
    } else {
      ribbon.innerHTML = `<svg viewBox="0 0 32 50" xmlns="http://www.w3.org/2000/svg" style="width:32px">
        <path d="M2 0h28v48l-14-10L2 48V0z" fill="#C4793A"/>
      </svg>`;
    }

    ribbon.addEventListener('click', e => {
      e.stopPropagation();
      App.openBookmarkModal(pageNum);
    });

    wrapper.appendChild(ribbon);
  },

  handleSelection(e) {
    setTimeout(() => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed || !sel.toString().trim()) {
        hideAnnotationTooltip();
        return;
      }
      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      showAnnotationTooltip(rect, sel, e.currentTarget.parentElement);
    }, 50);
  },

  currentTool: 'select',

  setTool(tool) {
    Reader.currentTool = tool;
  },

  async addAnnotation(type, color, pageNum, rects, viewport, noteText = '') {
    const ann = {
      bookId: Reader.bookId,
      type,
      color,
      pageNum,
      rects,
      viewportWidth: viewport.width,
      viewportHeight: viewport.height,
      noteText,
      createdAt: Date.now()
    };
    const id = await DB.Annotations.save(ann);
    ann.id = id;
    Reader.annotations.push(ann);
    Reader.renderAnnotationsForPage(pageNum, viewport);
  },

  async deleteAnnotation(annId, pageNum) {
    await DB.Annotations.delete(annId);
    Reader.annotations = Reader.annotations.filter(a => a.id !== annId);
    const page = await Reader.pdfDoc.getPage(pageNum);
    const viewport = page.getViewport({ scale: Reader.getScale() });
    Reader.renderAnnotationsForPage(pageNum, viewport);
    showToast('Annotation removed');
  },

  async goToPage(pageNum, smooth = false) {
    pageNum = Math.max(1, Math.min(pageNum, Reader.totalPages));
    Reader.currentPage = pageNum;

    if (Reader.scrollMode === 'continuous') {
      const el = document.querySelector(`[data-page="${pageNum}"]`);
      if (el) el.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto' });
    } else {
      const viewer = document.getElementById('pdf-viewer');
      viewer.innerHTML = '';
      Reader.pageElements = {};
      Reader.renderedPages.clear();
      await Reader.renderPage(pageNum);
      document.getElementById('pdf-container').scrollTop = 0;
    }

    Reader.updateUI();
    DB.Books.updateProgress(Reader.bookId, pageNum);
  },

  updateUI() {
    document.getElementById('reader-progress').textContent =
      `Page ${Reader.currentPage} of ${Reader.totalPages}`;
    const slider = document.getElementById('page-slider');
    slider.max = Reader.totalPages;
    slider.value = Reader.currentPage;
  },

  setupIntersectionObserver() {
    if (Reader.scrollMode !== 'continuous') return;
    const observer = new IntersectionObserver(entries => {
      entries.forEach(e => {
        if (e.isIntersecting) {
          const p = parseInt(e.target.dataset.page);
          if (!isNaN(p)) {
            Reader.currentPage = p;
            Reader.updateUI();
            DB.Books.updateProgress(Reader.bookId, p);
          }
        }
      });
    }, { threshold: 0.5 });

    document.querySelectorAll('[data-page]').forEach(el => observer.observe(el));
  },

  async rerender() {
    if (!Reader.pdfDoc) return;
    Reader.renderedPages.clear();
    const viewer = document.getElementById('pdf-viewer');
    viewer.innerHTML = '';
    Reader.pageElements = {};
    if (Reader.scrollMode === 'continuous') {
      await Reader.renderAllPages();
    } else {
      await Reader.renderPage(Reader.currentPage);
    }
  }
};

// ===== SELECTION TOOLTIP =====
let _selectionInfo = null;

function showAnnotationTooltip(rect, sel, pageWrapper) {
  const tooltip = document.getElementById('annotation-tooltip');
  tooltip.classList.remove('hidden');
  const cx = rect.left + rect.width / 2;
  const ty = rect.top - 50;
  tooltip.style.left = Math.max(8, cx - tooltip.offsetWidth / 2) + 'px';
  tooltip.style.top = Math.max(8, ty) + 'px';

  _selectionInfo = {
    text: sel.toString(),
    pageWrapper,
    range: sel.getRangeAt(0).cloneRange()
  };
}

function hideAnnotationTooltip() {
  document.getElementById('annotation-tooltip').classList.add('hidden');
  _selectionInfo = null;
}

function getSelectionRects(range, pageWrapper) {
  const rects = [];
  const clientRects = range.getClientRects();
  const wrapRect = pageWrapper.getBoundingClientRect();
  for (const r of clientRects) {
    if (r.width < 1) continue;
    rects.push({
      left: r.left - wrapRect.left,
      top: r.top - wrapRect.top,
      width: r.width,
      height: r.height
    });
  }
  return rects;
}

document.getElementById('annotation-tooltip').addEventListener('click', async e => {
  const btn = e.target.closest('button');
  if (!btn || !_selectionInfo) return;
  const action = btn.dataset.action;
  const { range, pageWrapper } = _selectionInfo;

  const pageNum = parseInt(pageWrapper.dataset.page);
  const page = await Reader.pdfDoc.getPage(pageNum);
  const viewport = page.getViewport({ scale: Reader.getScale() });
  const rects = getSelectionRects(range, pageWrapper);

  if (action.startsWith('highlight-')) {
    const colors = { yellow: '#FFE066', green: '#66DDAA', blue: '#66AAFF' };
    const color = colors[action.split('-')[1]];
    await Reader.addAnnotation('highlight', color, pageNum, rects, viewport);
    showToast('Highlighted');
  } else if (action === 'underline') {
    // Use bottom of each rect for underline
    const ulRects = rects.map(r => ({ ...r, top: r.top + r.height - 2, height: 2 }));
    await Reader.addAnnotation('underline', null, pageNum, ulRects, viewport);
    showToast('Underlined');
  } else if (action === 'note') {
    document.getElementById('note-popup').classList.remove('hidden');
    document.getElementById('note-text').value = '';
    document.getElementById('note-text').focus();
    App._pendingNoteData = { pageNum, rects, viewport };
  } else if (action === 'copy') {
    navigator.clipboard.writeText(_selectionInfo.text).then(() => showToast('Copied!'));
  }

  window.getSelection().removeAllRanges();
  hideAnnotationTooltip();
});

document.getElementById('save-note-btn').addEventListener('click', async () => {
  const text = document.getElementById('note-text').value.trim();
  if (!text || !App._pendingNoteData) return;
  const { pageNum, rects, viewport } = App._pendingNoteData;
  const noteRects = rects.length ? [{ ...rects[0], width: 20, height: 20 }] : [];
  await Reader.addAnnotation('note', null, pageNum, noteRects, viewport, text);
  document.getElementById('note-popup').classList.add('hidden');
  App._pendingNoteData = null;
  showToast('Note saved');
});

document.getElementById('cancel-note-btn').addEventListener('click', () => {
  document.getElementById('note-popup').classList.add('hidden');
  App._pendingNoteData = null;
});

document.addEventListener('mousedown', e => {
  if (!e.target.closest('#annotation-tooltip') && !e.target.closest('.pdf-text-layer')) {
    hideAnnotationTooltip();
  }
});

// ===== TOAST =====
let _toastTimer = null;
function showToast(msg) {
  const t = document.getElementById('toast');
  t.textContent = msg;
  t.classList.remove('hidden');
  clearTimeout(_toastTimer);
  _toastTimer = setTimeout(() => t.classList.add('hidden'), 2200);
}
window.showToast = showToast;

window.Reader = Reader;
