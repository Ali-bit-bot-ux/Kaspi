(() => {
  'use strict';

  const MM_TO_PT = 72 / 25.4;
  const A4_WIDTH_MM = 210;
  const A4_HEIGHT_MM = 297;
  const PREVIEW_FULL_LIMIT = 80;
  const PDFJS_WORKER_URL =
    'https://cdn.jsdelivr.net/npm/pdfjs-dist@3.11.174/build/pdf.worker.min.js';

  const THERMAL_PRESETS = {
    '70x120': { w: 70, h: 120 },
    '75x120': { w: 75, h: 120 },
    '100x150': { w: 100, h: 150 },
    '58x40': { w: 58, h: 40 },
  };

  const state = {
    sourceFiles: [], // { id, path, name, data: Uint8Array, pageCount, cropMeta: null | Array }
    skippedCount: 0,
    warningMessage: '',
    format: 'thermal', // 'thermal' | 'a4_4' | 'a4_9'
    thermalPreset: '70x120',
    customWidthMm: 70,
    customHeightMm: 120,
    cropMode: 'auto', // 'auto' | 'first' | 'none'
    marginMm: 2,
    autoRotate: true,
    cutLines: true,
    skipEmpty: true,

    workerReady: false,
    buildToken: 0,
    previewPdfBytes: null,
    fullPdfBytes: null,
    fullPdfConfigKey: '',
    previewPdfProxy: null,
    currentPage: 1,
    totalPreviewPages: 0,
    estimatedTotalPages: 0,
    estimatedTotalLabels: 0,
    isPartialPreview: false,
    activePrintUrl: null,
  };

  // DOM references
  const dom = {
    dropzone: document.getElementById('dropzone'),
    fileInput: document.getElementById('fileInput'),
    browseBtn: document.getElementById('browseBtn'),
    samplePrompt: document.getElementById('samplePrompt'),
    loadSampleBtn: document.getElementById('loadSampleBtn'),
    filesPanel: document.getElementById('filesPanel'),
    filesCountBadge: document.getElementById('filesCountBadge'),
    pagesCountText: document.getElementById('pagesCountText'),
    addMoreBtn: document.getElementById('addMoreBtn'),
    toggleListBtn: document.getElementById('toggleListBtn'),
    clearFilesBtn: document.getElementById('clearFilesBtn'),
    filesWarning: document.getElementById('filesWarning'),
    filesList: document.getElementById('filesList'),

    formatCards: Array.from(document.querySelectorAll('.format-card')),
    thermalSizeRow: document.getElementById('thermalSizeRow'),
    thermalPreset: document.getElementById('thermalPreset'),
    customSizeRow: document.getElementById('customSizeRow'),
    customWidthMm: document.getElementById('customWidthMm'),
    customHeightMm: document.getElementById('customHeightMm'),

    cropMode: document.getElementById('cropMode'),
    marginButtons: Array.from(document.querySelectorAll('#marginSegmented .seg-btn')),
    autoRotateToggle: document.getElementById('autoRotateToggle'),
    cutLinesRow: document.getElementById('cutLinesRow'),
    cutLinesToggle: document.getElementById('cutLinesToggle'),
    skipEmptyToggle: document.getElementById('skipEmptyToggle'),

    outputSummaryPill: document.getElementById('outputSummaryPill'),
    outputDimLabel: document.getElementById('outputDimLabel'),
    prevPageBtn: document.getElementById('prevPageBtn'),
    nextPageBtn: document.getElementById('nextPageBtn'),
    pagerText: document.getElementById('pagerText'),

    previewStage: document.getElementById('previewStage'),
    previewEmpty: document.getElementById('previewEmpty'),
    canvasWrap: document.getElementById('canvasWrap'),
    previewCanvas: document.getElementById('previewCanvas'),
    progressOverlay: document.getElementById('progressOverlay'),
    progressTitle: document.getElementById('progressTitle'),
    progressBarFill: document.getElementById('progressBarFill'),
    progressSub: document.getElementById('progressSub'),
    previewNotice: document.getElementById('previewNotice'),

    downloadBtn: document.getElementById('downloadBtn'),
    printBtn: document.getElementById('printBtn'),
  };

  /* -------------------------------------------------------------------------- */
  /* Initialization                                                             */
  /* -------------------------------------------------------------------------- */

  async function init() {
    await initPdfJsWorker();
    bindEvents();
    syncFormatUI();
    updateDimensionLabel();
  }

  async function initPdfJsWorker() {
    if (!window.pdfjsLib) return;
    try {
      const response = await fetch(PDFJS_WORKER_URL);
      if (response.ok) {
        const blob = await response.blob();
        window.pdfjsLib.GlobalWorkerOptions.workerSrc = URL.createObjectURL(blob);
        state.workerReady = true;
      }
    } catch (_) {
      state.workerReady = false;
    }
  }

  function bindEvents() {
    // Dropzone & file input
    dom.dropzone.addEventListener('click', (e) => {
      if (e.target === dom.browseBtn) return;
      dom.fileInput.click();
    });

    dom.dropzone.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        dom.fileInput.click();
      }
    });

    dom.browseBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      dom.fileInput.click();
    });

    dom.addMoreBtn.addEventListener('click', () => dom.fileInput.click());

    dom.fileInput.addEventListener('change', async (e) => {
      const files = Array.from(e.target.files || []);
      dom.fileInput.value = '';
      if (files.length > 0) {
        await handleIncomingFiles(files);
      }
    });

    // Drag & Drop
    ['dragenter', 'dragover'].forEach((evt) => {
      dom.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        dom.dropzone.classList.add('is-dragover');
      });
    });

    ['dragleave', 'drop'].forEach((evt) => {
      dom.dropzone.addEventListener(evt, (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (evt === 'dragleave' && dom.dropzone.contains(e.relatedTarget)) return;
        dom.dropzone.classList.remove('is-dragover');
      });
    });

    dom.dropzone.addEventListener('drop', async (e) => {
      const files = Array.from(e.dataTransfer?.files || []);
      if (files.length > 0) {
        await handleIncomingFiles(files);
      }
    });

    // Sample ZIP button
    dom.loadSampleBtn.addEventListener('click', handleLoadSample);

    // File list toggles
    dom.toggleListBtn.addEventListener('click', () => {
      const isHidden = dom.filesList.classList.toggle('hidden');
      dom.toggleListBtn.setAttribute('aria-expanded', String(!isHidden));
      dom.toggleListBtn.textContent = isHidden ? 'Список' : 'Скрыть';
    });

    dom.clearFilesBtn.addEventListener('click', clearAllFiles);

    // Format cards
    dom.formatCards.forEach((card) => {
      card.addEventListener('click', () => {
        const format = card.dataset.format;
        if (format === state.format) return;
        state.format = format;
        syncFormatUI();
        scheduleRebuild();
      });
    });

    // Thermal label preset & custom size
    dom.thermalPreset.addEventListener('change', () => {
      state.thermalPreset = dom.thermalPreset.value;
      syncFormatUI();
      scheduleRebuild();
    });

    let customTimer = null;
    const onCustomSizeInput = () => {
      clearTimeout(customTimer);
      customTimer = setTimeout(() => {
        const w = clampNumber(parseFloat(dom.customWidthMm.value), 20, 300, 70);
        const h = clampNumber(parseFloat(dom.customHeightMm.value), 20, 400, 120);
        state.customWidthMm = w;
        state.customHeightMm = h;
        updateDimensionLabel();
        scheduleRebuild();
      }, 220);
    };
    dom.customWidthMm.addEventListener('input', onCustomSizeInput);
    dom.customHeightMm.addEventListener('input', onCustomSizeInput);

    // Fine tuning controls
    dom.cropMode.addEventListener('change', () => {
      state.cropMode = dom.cropMode.value;
      scheduleRebuild();
    });

    dom.marginButtons.forEach((btn) => {
      btn.addEventListener('click', () => {
        const margin = Number(btn.dataset.margin);
        if (margin === state.marginMm) return;
        state.marginMm = margin;
        dom.marginButtons.forEach((b) => b.classList.toggle('active', b === btn));
        scheduleRebuild();
      });
    });

    dom.autoRotateToggle.addEventListener('change', () => {
      state.autoRotate = dom.autoRotateToggle.checked;
      scheduleRebuild();
    });

    dom.cutLinesToggle.addEventListener('change', () => {
      state.cutLines = dom.cutLinesToggle.checked;
      scheduleRebuild();
    });

    dom.skipEmptyToggle.addEventListener('change', () => {
      state.skipEmpty = dom.skipEmptyToggle.checked;
      scheduleRebuild();
    });

    // Pager
    dom.prevPageBtn.addEventListener('click', () => goToPage(state.currentPage - 1));
    dom.nextPageBtn.addEventListener('click', () => goToPage(state.currentPage + 1));

    // Download & Print
    dom.downloadBtn.addEventListener('click', handleDownload);
    dom.printBtn.addEventListener('click', handlePrint);
  }

  function syncFormatUI() {
    dom.formatCards.forEach((card) => {
      const active = card.dataset.format === state.format;
      card.classList.toggle('active', active);
      card.setAttribute('aria-checked', String(active));
    });

    const isThermal = state.format === 'thermal';
    dom.thermalSizeRow.classList.toggle('hidden', !isThermal);
    dom.customSizeRow.classList.toggle('hidden', !isThermal || state.thermalPreset !== 'custom');
    dom.cutLinesRow.classList.toggle('hidden', isThermal);
    updateDimensionLabel();
  }

  function getOutputConfig() {
    if (state.format === 'thermal') {
      let widthMm = 70;
      let heightMm = 120;
      if (state.thermalPreset === 'custom') {
        widthMm = clampNumber(state.customWidthMm, 20, 300, 70);
        heightMm = clampNumber(state.customHeightMm, 20, 400, 120);
      } else if (THERMAL_PRESETS[state.thermalPreset]) {
        widthMm = THERMAL_PRESETS[state.thermalPreset].w;
        heightMm = THERMAL_PRESETS[state.thermalPreset].h;
      }
      return {
        mode: 'thermal',
        cols: 1,
        rows: 1,
        pageWidthMm: widthMm,
        pageHeightMm: heightMm,
        outerMarginMm: state.marginMm,
        gapMm: 0,
        cutLines: false,
      };
    }

    const cols = state.format === 'a4_4' ? 2 : 3;
    const rows = state.format === 'a4_4' ? 2 : 3;
    const outerMarginMm = state.marginMm === 0 ? 0 : Math.max(4, state.marginMm);
    const gapMm = state.marginMm;

    return {
      mode: state.format,
      cols,
      rows,
      pageWidthMm: A4_WIDTH_MM,
      pageHeightMm: A4_HEIGHT_MM,
      outerMarginMm,
      gapMm,
      cutLines: state.cutLines,
    };
  }

  function getConfigKey() {
    const cfg = getOutputConfig();
    return [
      cfg.mode,
      cfg.pageWidthMm,
      cfg.pageHeightMm,
      state.cropMode,
      state.marginMm,
      state.autoRotate ? 1 : 0,
      cfg.cutLines ? 1 : 0,
      state.skipEmpty ? 1 : 0,
      state.sourceFiles.map((f) => f.id).join(','),
    ].join('|');
  }

  function updateDimensionLabel() {
    const cfg = getOutputConfig();
    if (cfg.mode === 'thermal') {
      dom.outputDimLabel.textContent = `${cfg.pageWidthMm} × ${cfg.pageHeightMm} мм`;
    } else {
      dom.outputDimLabel.textContent = `A4 • ${A4_WIDTH_MM} × ${A4_HEIGHT_MM} мм`;
    }
  }

  /* -------------------------------------------------------------------------- */
  /* File Ingestion (ZIP + PDF)                                                 */
  /* -------------------------------------------------------------------------- */

  async function handleIncomingFiles(files) {
    showProgress('Читаем загруженные файлы…', 5);
    const extracted = [];
    let skipped = 0;

    try {
      for (let i = 0; i < files.length; i++) {
        const file = files[i];
        const lower = file.name.toLowerCase();
        const pct = Math.round(((i + 1) / files.length) * 35);
        updateProgress('Распаковываем файлы…', pct);

        if (lower.endsWith('.zip')) {
          const buf = new Uint8Array(await file.arrayBuffer());
          const result = await extractZipRecursive(buf, file.name);
          extracted.push(...result.pdfs);
          skipped += result.skipped;
        } else if (lower.endsWith('.pdf')) {
          const buf = new Uint8Array(await file.arrayBuffer());
          extracted.push({ path: file.name, name: file.name, data: buf });
        } else {
          skipped++;
        }
      }

      // Natural sort newly added items
      extracted.sort((a, b) =>
        a.path.localeCompare(b.path, 'ru', { numeric: true, sensitivity: 'base' })
      );

      // Parse page counts using pdf-lib
      const validFiles = [];
      for (let i = 0; i < extracted.length; i++) {
        const item = extracted[i];
        if (i % 10 === 0) {
          const pct = 35 + Math.round(((i + 1) / Math.max(1, extracted.length)) * 35);
          updateProgress(`Проверяем PDF (${i + 1} / ${extracted.length})…`, pct);
          await yieldToMain();
        }
        try {
          const pdfDoc = await window.PDFLib.PDFDocument.load(item.data, {
            ignoreEncryption: true,
          });
          const pageCount = pdfDoc.getPageCount();
          if (pageCount > 0) {
            validFiles.push({
              id: `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`,
              path: item.path,
              name: item.name,
              data: item.data,
              pageCount,
              cropMeta: null,
            });
          } else {
            skipped++;
          }
        } catch (_) {
          skipped++;
        }
      }

      if (validFiles.length === 0 && state.sourceFiles.length === 0) {
        hideProgress();
        state.warningMessage = 'Не удалось найти корректные PDF-накладные в выбранных файлах.';
        renderFilesPanel();
        return;
      }

      state.sourceFiles.push(...validFiles);
      state.skippedCount = skipped;
      state.warningMessage =
        skipped > 0
          ? `Пропущено файлов (не PDF или повреждены): ${skipped}`
          : '';

      state.fullPdfBytes = null;
      state.fullPdfConfigKey = '';

      renderFilesPanel();
      await rebuildOutput();
    } catch (err) {
      console.error(err);
      hideProgress();
      state.warningMessage = 'Ошибка при чтении файлов. Проверьте, что архив не повреждён.';
      renderFilesPanel();
    }
  }

  async function extractZipRecursive(uint8Bytes, prefixPath) {
    const pdfs = [];
    let skipped = 0;

    let zip;
    try {
      zip = await window.JSZip.loadAsync(uint8Bytes);
    } catch (_) {
      return { pdfs: [], skipped: 1 };
    }

    const entries = Object.values(zip.files).filter((entry) => !entry.dir);
    for (const entry of entries) {
      const normName = entry.name.replace(/\\/g, '/');
      const baseName = normName.split('/').pop() || normName;

      // Ignore macOS / system hidden files
      if (
        normName.startsWith('__MACOSX/') ||
        baseName.startsWith('._') ||
        baseName.startsWith('.')
      ) {
        continue;
      }

      const lower = baseName.toLowerCase();
      if (lower.endsWith('.pdf')) {
        const data = await entry.async('uint8array');
        pdfs.push({
          path: `${prefixPath}/${normName}`,
          name: baseName,
          data,
        });
      } else if (lower.endsWith('.zip')) {
        const nestedBytes = await entry.async('uint8array');
        const nested = await extractZipRecursive(nestedBytes, `${prefixPath}/${normName}`);
        pdfs.push(...nested.pdfs);
        skipped += nested.skipped;
      }
    }

    return { pdfs, skipped };
  }

  function clearAllFiles() {
    state.sourceFiles = [];
    state.skippedCount = 0;
    state.warningMessage = '';
    state.fullPdfBytes = null;
    state.fullPdfConfigKey = '';
    state.previewPdfBytes = null;
    state.currentPage = 1;
    state.totalPreviewPages = 0;
    state.estimatedTotalPages = 0;
    state.estimatedTotalLabels = 0;
    state.isPartialPreview = false;

    if (state.previewPdfProxy) {
      state.previewPdfProxy.destroy().catch(() => {});
      state.previewPdfProxy = null;
    }

    renderFilesPanel();
    renderEmptyPreview();
  }

  function removeSingleFile(fileId) {
    state.sourceFiles = state.sourceFiles.filter((f) => f.id !== fileId);
    state.fullPdfBytes = null;
    state.fullPdfConfigKey = '';
    if (state.sourceFiles.length === 0) {
      clearAllFiles();
      return;
    }
    renderFilesPanel();
    scheduleRebuild();
  }

  function renderFilesPanel() {
    const hasFiles = state.sourceFiles.length > 0;
    dom.filesPanel.classList.toggle('hidden', !hasFiles && !state.warningMessage);
    dom.samplePrompt.classList.toggle('hidden', hasFiles);

    if (!hasFiles) {
      dom.filesCountBadge.textContent = '0 файлов';
      dom.pagesCountText.textContent = '0 страниц';
      dom.filesList.innerHTML = '';
      dom.filesList.classList.add('hidden');
    } else {
      const totalPages = getTotalSourcePages();
      dom.filesCountBadge.textContent = pluralize(state.sourceFiles.length, 'файл', 'файла', 'файлов');
      dom.pagesCountText.textContent = pluralize(totalPages, 'страница', 'страницы', 'страниц');

      dom.filesList.innerHTML = '';
      const fragment = document.createDocumentFragment();
      for (const file of state.sourceFiles) {
        const li = document.createElement('li');
        const nameSpan = document.createElement('span');
        nameSpan.className = 'file-item-name';
        nameSpan.textContent = file.name;
        nameSpan.title = file.path;

        const metaSpan = document.createElement('span');
        metaSpan.className = 'file-item-meta';
        metaSpan.textContent = `${file.pageCount} стр.`;

        const removeBtn = document.createElement('button');
        removeBtn.type = 'button';
        removeBtn.className = 'file-remove-btn';
        removeBtn.title = 'Убрать файл';
        removeBtn.textContent = '×';
        removeBtn.addEventListener('click', () => removeSingleFile(file.id));

        metaSpan.appendChild(removeBtn);
        li.appendChild(nameSpan);
        li.appendChild(metaSpan);
        fragment.appendChild(li);
      }
      dom.filesList.appendChild(fragment);
    }

    if (state.warningMessage) {
      dom.filesWarning.textContent = state.warningMessage;
      dom.filesWarning.classList.remove('hidden');
    } else {
      dom.filesWarning.classList.add('hidden');
    }
  }

  function getTotalSourcePages() {
    return state.sourceFiles.reduce((sum, f) => sum + f.pageCount, 0);
  }

  /* -------------------------------------------------------------------------- */
  /* Smart Crop Analysis (via pdf.js)                                           */
  /* -------------------------------------------------------------------------- */

  async function ensurePageCropMeta(file, pageIndex, cachedPdfJsDocs) {
    if (!window.pdfjsLib) return null;
    if (!file.cropMeta) {
      file.cropMeta = new Array(file.pageCount).fill(null);
    }
    if (file.cropMeta[pageIndex]) {
      return file.cropMeta[pageIndex];
    }

    let pdfJsDoc = cachedPdfJsDocs.get(file.id);
    if (!pdfJsDoc) {
      const loadingTask = window.pdfjsLib.getDocument({
        data: file.data.slice(),
        disableWorker: !state.workerReady,
        verbosity: 0,
      });
      pdfJsDoc = await loadingTask.promise;
      cachedPdfJsDocs.set(file.id, pdfJsDoc);
    }

    const analysisCanvas = document.createElement('canvas');
    const ctx = analysisCanvas.getContext('2d', { willReadFrequently: true });

    const page = await pdfJsDoc.getPage(pageIndex + 1);
    const viewport = page.getViewport({ scale: 0.45 });
    const cw = Math.max(1, Math.round(viewport.width));
    const ch = Math.max(1, Math.round(viewport.height));

    analysisCanvas.width = cw;
    analysisCanvas.height = ch;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, cw, ch);

    await page.render({ canvasContext: ctx, viewport }).promise;
    const imgData = ctx.getImageData(0, 0, cw, ch).data;
    page.cleanup();

    const bounds = findContentBounds(imgData, cw, ch);
    if (!bounds) {
      file.cropMeta[pageIndex] = { isEmpty: true };
    } else {
      const padX = Math.max(2, Math.round(cw * 0.015));
      const padY = Math.max(2, Math.round(ch * 0.015));
      const minX = Math.max(0, bounds.minX - padX);
      const minY = Math.max(0, bounds.minY - padY);
      const maxX = Math.min(cw, bounds.maxX + 1 + padX);
      const maxY = Math.min(ch, bounds.maxY + 1 + padY);

      file.cropMeta[pageIndex] = {
        isEmpty: false,
        vLeft: minX / cw,
        vRight: maxX / cw,
        vTop: minY / ch,
        vBottom: maxY / ch,
      };
    }

    return file.cropMeta[pageIndex];
  }

  function findContentBounds(data, width, height) {
    let minX = width;
    let minY = height;
    let maxX = -1;
    let maxY = -1;
    const threshold = 247;

    for (let y = 0; y < height; y++) {
      const rowOffset = y * width * 4;
      for (let x = 0; x < width; x++) {
        const idx = rowOffset + x * 4;
        const a = data[idx + 3];
        if (a < 10) continue;
        if (
          data[idx] < threshold ||
          data[idx + 1] < threshold ||
          data[idx + 2] < threshold
        ) {
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
      }
    }

    if (maxX < 0 || maxY < 0) return null;
    return { minX, minY, maxX, maxY };
  }

  /**
   * Maps visual normalized bounds [vLeft..vRight, vTop..vBottom] (top-down)
   * into pdf-lib page boundingBox { left, bottom, right, top } (bottom-up, unrotated user space).
   */
  function visualBoxToPdfBoundingBox(cropBox, pageRot, vBox) {
    const cx = cropBox.x;
    const cy = cropBox.y;
    const w = cropBox.width;
    const h = cropBox.height;

    const rot = ((pageRot % 360) + 360) % 360;
    const { vLeft, vRight, vTop, vBottom } = vBox;

    if (rot === 90) {
      return {
        left: cx + vTop * w,
        right: cx + vBottom * w,
        bottom: cy + vLeft * h,
        top: cy + vRight * h,
      };
    }
    if (rot === 180) {
      return {
        left: cx + (1 - vRight) * w,
        right: cx + (1 - vLeft) * w,
        bottom: cy + vTop * h,
        top: cy + vBottom * h,
      };
    }
    if (rot === 270) {
      return {
        left: cx + (1 - vBottom) * w,
        right: cx + (1 - vTop) * w,
        bottom: cy + (1 - vRight) * h,
        top: cy + (1 - vLeft) * h,
      };
    }
    // rot === 0
    return {
      left: cx + vLeft * w,
      right: cx + vRight * w,
      bottom: cy + (1 - vBottom) * h,
      top: cy + (1 - vTop) * h,
    };
  }

  /* -------------------------------------------------------------------------- */
  /* PDF Composition Engine (pdf-lib)                                           */
  /* -------------------------------------------------------------------------- */

  let rebuildTimer = null;
  function scheduleRebuild() {
    clearTimeout(rebuildTimer);
    rebuildTimer = setTimeout(() => {
      if (state.sourceFiles.length > 0) {
        rebuildOutput();
      }
    }, 80);
  }

  async function rebuildOutput() {
    const token = ++state.buildToken;
    if (state.sourceFiles.length === 0) {
      renderEmptyPreview();
      return;
    }

    const totalPages = getTotalSourcePages();
    const cfg = getOutputConfig();
    const perSheet = cfg.cols * cfg.rows;
    const isLarge = totalPages > PREVIEW_FULL_LIMIT;
    const previewPageLimit = isLarge ? Math.max(18, perSheet * 2) : totalPages;

    const loaderDelayTimer = setTimeout(() => {
      if (token === state.buildToken) {
        showProgress('Готовим макет для просмотра…', 15);
      }
    }, 160);

    try {
      const result = await buildCompositePdf({
        pageLimit: previewPageLimit,
        token,
        onProgress: (pct, text) => {
          if (token === state.buildToken && !dom.progressOverlay.classList.contains('hidden')) {
            updateProgress(text, pct);
          }
        },
      });

      clearTimeout(loaderDelayTimer);
      if (token !== state.buildToken || !result) return;

      state.previewPdfBytes = result.bytes;
      state.isPartialPreview = isLarge;
      state.estimatedTotalLabels = isLarge ? totalPages : result.placedLabels;
      state.estimatedTotalPages = isLarge
        ? Math.max(1, Math.ceil(totalPages / perSheet))
        : result.outputPages;

      if (!isLarge) {
        state.fullPdfBytes = result.bytes;
        state.fullPdfConfigKey = getConfigKey();
      }

      await loadPreviewDocument(result.bytes, token);
      hideProgress();
    } catch (err) {
      clearTimeout(loaderDelayTimer);
      console.error(err);
      hideProgress();
      showPreviewNotice('Не удалось собрать PDF. Проверьте исходные файлы.');
    }
  }

  async function buildCompositePdf({ pageLimit = Infinity, token = null, onProgress = null }) {
    const { PDFDocument, degrees, rgb } = window.PDFLib;
    const outDoc = await PDFDocument.create();
    const cfg = getOutputConfig();

    const pageW = cfg.pageWidthMm * MM_TO_PT;
    const pageH = cfg.pageHeightMm * MM_TO_PT;
    const outerMargin = cfg.outerMarginMm * MM_TO_PT;
    const gap = cfg.gapMm * MM_TO_PT;

    const cellW = (pageW - 2 * outerMargin - (cfg.cols - 1) * gap) / cfg.cols;
    const cellH = (pageH - 2 * outerMargin - (cfg.rows - 1) * gap) / cfg.rows;
    const perSheet = cfg.cols * cfg.rows;

    // Collect pages up to pageLimit
    const itemsToProcess = [];
    for (const file of state.sourceFiles) {
      for (let p = 0; p < file.pageCount; p++) {
        itemsToProcess.push({ file, pageIndex: p });
        if (itemsToProcess.length >= pageLimit) break;
      }
      if (itemsToProcess.length >= pageLimit) break;
    }

    const loadedDocs = new Map();
    const cachedPdfJsDocs = new Map();
    let currentSheet = null;
    let slotIndex = 0;
    let placedLabels = 0;
    let outputPages = 0;

    try {
      // If 'first' crop mode, ensure first file's page 0 is analyzed once
      let sharedCropMeta = null;
      if (state.cropMode === 'first' && itemsToProcess.length > 0) {
        sharedCropMeta = await ensurePageCropMeta(
          itemsToProcess[0].file,
          itemsToProcess[0].pageIndex,
          cachedPdfJsDocs
        );
      }

      for (let i = 0; i < itemsToProcess.length; i++) {
        if (token !== null && token !== state.buildToken) return null;

        if (i % 8 === 0) {
          if (onProgress) {
            const pct = Math.round(((i + 1) / itemsToProcess.length) * 95);
            onProgress(pct, `Обрабатываем накладную ${i + 1} из ${itemsToProcess.length}…`);
          }
          await yieldToMain();
        }

        const { file, pageIndex } = itemsToProcess[i];

        let vMeta = null;
        if (state.cropMode === 'auto') {
          vMeta = await ensurePageCropMeta(file, pageIndex, cachedPdfJsDocs);
        } else if (state.cropMode === 'first') {
          vMeta = sharedCropMeta;
        }

        if (state.skipEmpty && vMeta && vMeta.isEmpty) {
          continue;
        }

        let srcDoc = loadedDocs.get(file.id);
        if (!srcDoc) {
          srcDoc = await PDFDocument.load(file.data, { ignoreEncryption: true });
          loadedDocs.set(file.id, srcDoc);
        }

        const srcPage = srcDoc.getPage(pageIndex);
        const cropBox = srcPage.getCropBox();
        const pageRot = ((srcPage.getRotation().angle % 360) + 360) % 360;

        let boundingBox;
        if (vMeta && !vMeta.isEmpty) {
          boundingBox = visualBoxToPdfBoundingBox(cropBox, pageRot, vMeta);
          // Guard against degenerate crop boxes
          if (
            boundingBox.right - boundingBox.left < 5 ||
            boundingBox.top - boundingBox.bottom < 5
          ) {
            boundingBox = undefined;
          }
        }

        const embeddedPage = await outDoc.embedPage(srcPage, boundingBox);
        const srcW = embeddedPage.width;
        const srcH = embeddedPage.height;
        if (srcW <= 0 || srcH <= 0) continue;

        // Determine visual orientation of unrotated embedded XObject after restoring pageRot
        // pageRot = 90 or 270 swaps width and height visually
        const baseDrawDeg = (360 - pageRot) % 360;
        const isSwappedByPageRot = pageRot === 90 || pageRot === 270;
        const visW = isSwappedByPageRot ? srcH : srcW;
        const visH = isSwappedByPageRot ? srcW : srcH;

        // Check whether extra 90° rotation fills the cell better
        let extraAutoDeg = 0;
        const scaleNormal = Math.min(cellW / visW, cellH / visH);
        const scaleRotated = Math.min(cellW / visH, cellH / visW);
        if (state.autoRotate && scaleRotated > scaleNormal * 1.04) {
          extraAutoDeg = 270; // 90 deg clockwise so top faces right
        }

        const finalScale = extraAutoDeg !== 0 ? scaleRotated : scaleNormal;
        const drawDeg = (baseDrawDeg + extraAutoDeg) % 360;

        const drawnW = srcW * finalScale;
        const drawnH = srcH * finalScale;
        const boxW = drawDeg === 90 || drawDeg === 270 ? drawnH : drawnW;
        const boxH = drawDeg === 90 || drawDeg === 270 ? drawnW : drawnH;

        // Create new output sheet when needed
        if (slotIndex % perSheet === 0) {
          currentSheet = outDoc.addPage([pageW, pageH]);
          outputPages++;
          if (cfg.cutLines && perSheet > 1) {
            drawCutLines(currentSheet, pageW, pageH, outerMargin, gap, cfg.cols, cfg.rows, cellW, cellH, rgb);
          }
        }

        const localIdx = slotIndex % perSheet;
        const col = localIdx % cfg.cols;
        const row = Math.floor(localIdx / cfg.cols);

        // Top-to-bottom row placement in PDF bottom-up coords
        const cellX = outerMargin + col * (cellW + gap);
        const cellY = pageH - outerMargin - (row + 1) * cellH - row * gap;

        const targetX = cellX + (cellW - boxW) / 2;
        const targetY = cellY + (cellH - boxH) / 2;

        let drawX = targetX;
        let drawY = targetY;
        if (drawDeg === 90) {
          drawX = targetX + drawnH;
          drawY = targetY;
        } else if (drawDeg === 180) {
          drawX = targetX + drawnW;
          drawY = targetY + drawnH;
        } else if (drawDeg === 270) {
          drawX = targetX;
          drawY = targetY + drawnW;
        }

        currentSheet.drawPage(embeddedPage, {
          x: drawX,
          y: drawY,
          width: drawnW,
          height: drawnH,
          rotate: degrees(drawDeg),
        });

        slotIndex++;
        placedLabels++;
      }
    } finally {
      for (const docProxy of cachedPdfJsDocs.values()) {
        await docProxy.destroy().catch(() => {});
      }
      cachedPdfJsDocs.clear();
    }

    // Fallback if every single page was empty
    if (outputPages === 0) {
      outDoc.addPage([pageW, pageH]);
      outputPages = 1;
    }

    if (onProgress) onProgress(98, 'Сохраняем PDF…');
    const bytes = await outDoc.save();
    return { bytes, placedLabels, outputPages };
  }

  function drawCutLines(page, pageW, pageH, outerMargin, gap, cols, rows, cellW, cellH, rgb) {
    const lineColor = rgb(0.74, 0.76, 0.8);
    const dashArray = [4, 4];
    const thickness = 0.6;

    // Vertical guides between columns
    for (let c = 1; c < cols; c++) {
      const x = outerMargin + c * cellW + (c - 0.5) * gap;
      page.drawLine({
        start: { x, y: 0 },
        end: { x, y: pageH },
        thickness,
        color: lineColor,
        dashArray,
      });
    }

    // Horizontal guides between rows
    for (let r = 1; r < rows; r++) {
      const y = pageH - outerMargin - r * cellH - (r - 0.5) * gap;
      page.drawLine({
        start: { x: 0, y },
        end: { x: pageW, y },
        thickness,
        color: lineColor,
        dashArray,
      });
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Live Preview Rendering                                                     */
  /* -------------------------------------------------------------------------- */

  async function loadPreviewDocument(pdfBytes, token) {
    if (!window.pdfjsLib) return;

    if (state.previewPdfProxy) {
      await state.previewPdfProxy.destroy().catch(() => {});
      state.previewPdfProxy = null;
    }

    const loadingTask = window.pdfjsLib.getDocument({
      data: pdfBytes.slice(),
      disableWorker: !state.workerReady,
      verbosity: 0,
    });

    const proxy = await loadingTask.promise;
    if (token !== state.buildToken) {
      await proxy.destroy().catch(() => {});
      return;
    }

    state.previewPdfProxy = proxy;
    state.totalPreviewPages = proxy.numPages;
    state.currentPage = Math.min(Math.max(1, state.currentPage), state.totalPreviewPages);

    dom.previewEmpty.classList.add('hidden');
    dom.canvasWrap.classList.remove('hidden');
    dom.downloadBtn.disabled = false;
    dom.printBtn.disabled = false;

    updatePreviewMeta();
    await renderCurrentPreviewPage();
  }

  async function renderCurrentPreviewPage() {
    if (!state.previewPdfProxy) return;

    const page = await state.previewPdfProxy.getPage(state.currentPage);
    const dpr = Math.min(window.devicePixelRatio || 1, 2);

    // Fit nicely inside preview container
    const baseVp = page.getViewport({ scale: 1 });
    const stageRect = dom.previewStage?.getBoundingClientRect();
    const maxCssW = Math.max(240, (stageRect?.width || 500) - 48);
    const maxCssH = 470;
    const fitScale = Math.min(maxCssW / baseVp.width, maxCssH / baseVp.height);
    const renderVp = page.getViewport({ scale: fitScale * dpr });

    const canvas = dom.previewCanvas;
    canvas.width = Math.round(renderVp.width);
    canvas.height = Math.round(renderVp.height);
    canvas.style.width = `${Math.round(renderVp.width / dpr)}px`;
    canvas.style.height = `${Math.round(renderVp.height / dpr)}px`;

    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);

    await page.render({ canvasContext: ctx, viewport: renderVp }).promise;
    page.cleanup();
    updatePagerUI();
  }

  function updatePreviewMeta() {
    const cfg = getOutputConfig();
    const labelsText = pluralize(
      state.estimatedTotalLabels,
      'накладная',
      'накладные',
      'накладных'
    );
    const sheetsWord =
      cfg.mode === 'thermal'
        ? pluralize(state.estimatedTotalPages, 'этикетка', 'этикетки', 'этикеток')
        : `${pluralize(state.estimatedTotalPages, 'лист', 'листа', 'листов')} А4`;

    const prefix = state.isPartialPreview ? '~' : '';
    dom.outputSummaryPill.textContent = `${labelsText} → ${prefix}${sheetsWord}`;
    dom.outputSummaryPill.classList.add('is-ready');

    if (state.isPartialPreview) {
      showPreviewNotice(
        `Для быстрого отклика в предпросмотре показаны первые ${state.totalPreviewPages} стр. При скачивании или печати соберутся все ${state.estimatedTotalLabels} накладных.`
      );
    } else {
      dom.previewNotice.classList.add('hidden');
    }
  }

  function updatePagerUI() {
    const total = state.isPartialPreview
      ? `${state.totalPreviewPages} (из ~${state.estimatedTotalPages})`
      : String(state.totalPreviewPages);

    dom.pagerText.textContent = `${state.currentPage} / ${total}`;
    dom.prevPageBtn.disabled = state.currentPage <= 1;
    dom.nextPageBtn.disabled = state.currentPage >= state.totalPreviewPages;
  }

  async function goToPage(pageNum) {
    if (!state.previewPdfProxy) return;
    const clamped = Math.max(1, Math.min(state.totalPreviewPages, pageNum));
    if (clamped === state.currentPage) return;
    state.currentPage = clamped;
    await renderCurrentPreviewPage();
  }

  function renderEmptyPreview() {
    dom.previewEmpty.classList.remove('hidden');
    dom.canvasWrap.classList.add('hidden');
    dom.previewNotice.classList.add('hidden');
    dom.outputSummaryPill.textContent = 'Ожидание файлов';
    dom.outputSummaryPill.classList.remove('is-ready');
    dom.pagerText.textContent = '— / —';
    dom.prevPageBtn.disabled = true;
    dom.nextPageBtn.disabled = true;
    dom.downloadBtn.disabled = true;
    dom.printBtn.disabled = true;
  }

  function showPreviewNotice(msg) {
    dom.previewNotice.textContent = msg;
    dom.previewNotice.classList.remove('hidden');
  }

  /* -------------------------------------------------------------------------- */
  /* Export: Download & Print                                                   */
  /* -------------------------------------------------------------------------- */

  async function ensureFullPdfBytes() {
    const key = getConfigKey();
    if (state.fullPdfBytes && state.fullPdfConfigKey === key) {
      return state.fullPdfBytes;
    }

    showProgress('Собираем полный PDF для печати…', 5);
    const result = await buildCompositePdf({
      pageLimit: Infinity,
      token: null,
      onProgress: (pct, text) => updateProgress(text, pct),
    });

    const wasPartial = state.isPartialPreview;
    state.fullPdfBytes = result.bytes;
    state.fullPdfConfigKey = key;
    state.estimatedTotalLabels = result.placedLabels;
    state.estimatedTotalPages = result.outputPages;
    state.isPartialPreview = false;
    if (wasPartial) {
      await loadPreviewDocument(state.fullPdfBytes, state.buildToken);
    } else {
      updatePreviewMeta();
    }
    hideProgress();
    return state.fullPdfBytes;
  }

  async function handleDownload() {
    if (state.sourceFiles.length === 0) return;
    dom.downloadBtn.disabled = true;
    try {
      const bytes = await ensureFullPdfBytes();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = getOutputFilename();
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
    } finally {
      dom.downloadBtn.disabled = false;
    }
  }

  async function handlePrint() {
    if (state.sourceFiles.length === 0) return;
    dom.printBtn.disabled = true;
    try {
      const bytes = await ensureFullPdfBytes();
      const blob = new Blob([bytes], { type: 'application/pdf' });
      if (state.activePrintUrl) {
        URL.revokeObjectURL(state.activePrintUrl);
      }
      const url = URL.createObjectURL(blob);
      state.activePrintUrl = url;

      const oldFrame = document.getElementById('pdfPrintFrame');
      if (oldFrame) oldFrame.remove();

      const iframe = document.createElement('iframe');
      iframe.id = 'pdfPrintFrame';
      iframe.style.position = 'fixed';
      iframe.style.right = '0';
      iframe.style.bottom = '0';
      iframe.style.width = '0';
      iframe.style.height = '0';
      iframe.style.border = '0';
      iframe.src = url;

      iframe.onload = () => {
        setTimeout(() => {
          try {
            iframe.contentWindow.focus();
            iframe.contentWindow.print();
          } catch (_) {
            window.open(url, '_blank');
          }
        }, 250);
      };

      document.body.appendChild(iframe);
    } finally {
      dom.printBtn.disabled = false;
    }
  }

  function getOutputFilename() {
    const cfg = getOutputConfig();
    const count = state.estimatedTotalLabels || getTotalSourcePages();
    if (cfg.mode === 'thermal') {
      return `nakladnye-${cfg.pageWidthMm}x${cfg.pageHeightMm}mm-${count}sht.pdf`;
    }
    if (cfg.mode === 'a4_4') {
      return `nakladnye-4-na-a4-${count}sht.pdf`;
    }
    return `nakladnye-9-na-a4-${count}sht.pdf`;
  }

  /* -------------------------------------------------------------------------- */
  /* Sample ZIP Generator (10 realistic mock Kaspi waybills on A4 with margins) */
  /* -------------------------------------------------------------------------- */

  async function handleLoadSample() {
    showProgress('Создаём тестовый ZIP с накладными…', 20);
    try {
      const { PDFDocument, StandardFonts, rgb } = window.PDFLib;
      const zip = new window.JSZip();
      const cities = ['ALMATY', 'ASTANA', 'SHYMKENT', 'KARAGANDA', 'ATYRAU'];
      const items = [
        'Smart Watch Series 9',
        'Wireless Earbuds Pro',
        'Coffee Maker Compact',
        'LED Desk Lamp USB-C',
        'Power Bank 20000mAh',
      ];

      for (let i = 1; i <= 10; i++) {
        updateProgress(`Создаём тестовую накладную ${i} из 10…`, 20 + i * 7);
        const doc = await PDFDocument.create();
        // Standard A4 sheet where label sits in the upper-left/top portion, like real marketplace exports
        const page = doc.addPage([595.28, 841.89]);
        const fontBold = await doc.embedFont(StandardFonts.HelveticaBold);
        const fontReg = await doc.embedFont(StandardFonts.Helvetica);

        // Draw label frame (approx 105x165mm positioned in top-left with margins, so auto-crop shines!)
        const lx = 40;
        const ly = 440;
        const lw = 250;
        const lh = 365;

        page.drawRectangle({
          x: lx,
          y: ly,
          width: lw,
          height: lh,
          borderColor: rgb(0.15, 0.15, 0.15),
          borderWidth: 1.5,
          color: rgb(1, 1, 1),
        });

        // Header bar
        page.drawRectangle({
          x: lx,
          y: ly + lh - 40,
          width: lw,
          height: 40,
          color: rgb(0.9, 0.22, 0.21),
        });
        page.drawText('KASPI DELIVERY', {
          x: lx + 14,
          y: ly + lh - 26,
          size: 14,
          font: fontBold,
          color: rgb(1, 1, 1),
        });
        page.drawText(`#${482910400 + i * 17}`, {
          x: lx + 150,
          y: ly + lh - 25,
          size: 11,
          font: fontBold,
          color: rgb(1, 1, 1),
        });

        // Order info
        const city = cities[(i - 1) % cities.length];
        const product = items[(i - 1) % items.length];

        page.drawText(`CITY: ${city}`, {
          x: lx + 14,
          y: ly + lh - 68,
          size: 14,
          font: fontBold,
          color: rgb(0.1, 0.1, 0.1),
        });
        page.drawText(`POSTAMAT / PVZ-${10 + i}`, {
          x: lx + 14,
          y: ly + lh - 88,
          size: 11,
          font: fontReg,
          color: rgb(0.25, 0.25, 0.25),
        });

        page.drawLine({
          start: { x: lx + 12, y: ly + lh - 102 },
          end: { x: lx + lw - 12, y: ly + lh - 102 },
          thickness: 1,
          color: rgb(0.8, 0.8, 0.8),
        });

        page.drawText(`ITEM: ${product}`, {
          x: lx + 14,
          y: ly + lh - 126,
          size: 10.5,
          font: fontBold,
          color: rgb(0.15, 0.15, 0.15),
        });
        page.drawText(`QTY: ${(i % 3) + 1} pcs   WEIGHT: ${(0.4 + i * 0.15).toFixed(2)} kg`, {
          x: lx + 14,
          y: ly + lh - 146,
          size: 9.5,
          font: fontReg,
          color: rgb(0.35, 0.35, 0.35),
        });
        page.drawText(`SELLER: DEMO STORE KZ`, {
          x: lx + 14,
          y: ly + lh - 166,
          size: 9.5,
          font: fontReg,
          color: rgb(0.35, 0.35, 0.35),
        });

        // Big box code
        page.drawRectangle({
          x: lx + 14,
          y: ly + 115,
          width: lw - 28,
          height: 55,
          borderColor: rgb(0.2, 0.2, 0.2),
          borderWidth: 1,
        });
        page.drawText(`KZ-0${i}-8824`, {
          x: lx + 48,
          y: ly + 135,
          size: 22,
          font: fontBold,
          color: rgb(0.08, 0.08, 0.08),
        });

        // Vector barcode
        let bx = lx + 20;
        const by = ly + 36;
        for (let b = 0; b < 38; b++) {
          const barW = ((b * 7 + i * 3) % 3) + 1;
          if (b % 2 === 0 && bx + barW < lx + lw - 20) {
            page.drawRectangle({
              x: bx,
              y: by,
              width: barW * 1.4,
              height: 56,
              color: rgb(0.05, 0.05, 0.05),
            });
          }
          bx += barW * 1.7 + 1.8;
        }
        page.drawText(`*4829104${String(i).padStart(2, '0')}*`, {
          x: lx + 74,
          y: ly + 18,
          size: 10,
          font: fontReg,
          color: rgb(0.15, 0.15, 0.15),
        });

        const pdfBytes = await doc.save();
        zip.file(`waybill-${String(i).padStart(2, '0')}.pdf`, pdfBytes);
      }

      const zipBlob = await zip.generateAsync({ type: 'blob' });
      const sampleFile = new File([zipBlob], 'kaspi-sample-10.zip', {
        type: 'application/zip',
      });

      state.sourceFiles = [];
      await handleIncomingFiles([sampleFile]);
    } catch (err) {
      console.error(err);
      hideProgress();
    }
  }

  /* -------------------------------------------------------------------------- */
  /* Utilities                                                                  */
  /* -------------------------------------------------------------------------- */

  function showProgress(title, pct) {
    dom.progressOverlay.classList.remove('hidden');
    updateProgress(title, pct);
  }

  function updateProgress(title, pct) {
    dom.progressTitle.textContent = title;
    const clamped = Math.max(0, Math.min(100, pct));
    dom.progressBarFill.style.width = `${clamped}%`;
    dom.progressSub.textContent = `${clamped}%`;
  }

  function hideProgress() {
    dom.progressOverlay.classList.add('hidden');
  }

  function clampNumber(val, min, max, fallback) {
    if (!Number.isFinite(val)) return fallback;
    return Math.min(max, Math.max(min, val));
  }

  function pluralize(n, one, few, many) {
    const mod100 = Math.abs(n) % 100;
    const mod10 = mod100 % 10;
    if (mod100 > 10 && mod100 < 20) return `${n} ${many}`;
    if (mod10 > 1 && mod10 < 5) return `${n} ${few}`;
    if (mod10 === 1) return `${n} ${one}`;
    return `${n} ${many}`;
  }

  function yieldToMain() {
    return new Promise((resolve) => setTimeout(resolve, 0));
  }

  document.addEventListener('DOMContentLoaded', init);
})();

