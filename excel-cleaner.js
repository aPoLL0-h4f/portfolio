/* ==========================================================================
   VN Excel & CSV Cleaner + Merger (100% client-side, zero backend)
   Pure cleaning functions exported at bottom for Node assert self-checks.
   ========================================================================== */

(function (root) {
  'use strict';

  // shortcut: free web version caps export at 300 rows; set to Infinity when packaging the paid offline single-file build
  const FREE_ROW_LIMIT = 300;

  const PHONE_HEADER_RE = /(s[đd]t|[đd]i[ệe]n\s*tho[ạa]i|phone|tel|mobile|hotline|zalo)/i;
  const DATE_HEADER_RE = /(ng[àa]y|date|dob|sinh|created|updated|th[ờo]i\s*gian)/i;
  const MONEY_HEADER_RE = /(ti[ềe]n|gi[áa]|doanh\s*thu|revenue|amount|total|t[ổo]ng|price|cost|chi\s*ph[íi]|l[ươu][ơo]ng|c[ôo]ng\s*n[ợo]|ph[íi])/i;
  const NAME_HEADER_RE = /(t[êe]n|kh[áa]ch|name|client|customer|h[ọo]\s*v[àa]\s*t[êe]n|[đd][ịi]a\s*ch[ỉi]|address)/i;

  function cleanWhitespace(val) {
    if (val === null || val === undefined) return '';
    if (typeof val !== 'string') return val;
    return val
      .replace(/[\u200B-\u200D\uFEFF]/g, '')
      .replace(/\u00A0/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function normalizeVnPhone(val, header) {
    if (val === null || val === undefined || val === '') return val;
    const isPhoneCol = PHONE_HEADER_RE.test(header || '');
    const raw = String(val).trim();
    if (!isPhoneCol && !/^(\+?84|0)[35789][\d.\-\s()]{7,}$/.test(raw)) return val;

    let digits = raw.replace(/[^\d+]/g, '');
    if (digits.startsWith('+84')) digits = '0' + digits.slice(3);
    else if (digits.startsWith('84') && digits.length === 11) digits = '0' + digits.slice(2);
    else if (isPhoneCol && /^[35789]\d{8}$/.test(digits)) digits = '0' + digits;

    return /^0[35789]\d{8}$/.test(digits) ? digits : val;
  }

  function pad2(n) {
    return n < 10 ? '0' + n : String(n);
  }

  function formatDMY(d, m, y) {
    if (y < 100) y += y >= 70 ? 1900 : 2000;
    if (m < 1 || m > 12 || d < 1 || d > 31 || y < 1900 || y > 2100) return null;
    return `${pad2(d)}/${pad2(m)}/${y}`;
  }

  function excelSerialToDMY(serial) {
    if (typeof serial !== 'number' || serial < 25569 || serial > 60000) return null;
    const utcDays = Math.floor(serial - 25569);
    const dt = new Date(utcDays * 86400 * 1000);
    return formatDMY(dt.getUTCDate(), dt.getUTCMonth() + 1, dt.getUTCFullYear());
  }

  function normalizeDate(val, header) {
    if (val === null || val === undefined || val === '') return val;
    const isDateCol = DATE_HEADER_RE.test(header || '');

    if (typeof val === 'number' && isDateCol) {
      return excelSerialToDMY(val) || val;
    }
    if (val instanceof Date && !isNaN(val.getTime())) {
      return formatDMY(val.getDate(), val.getMonth() + 1, val.getFullYear()) || val;
    }

    const s = String(val).trim();
    // YYYY-MM-DD or YYYY/MM/DD (optionally with time)
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
    if (m) return formatDMY(Number(m[3]), Number(m[2]), Number(m[1])) || val;

    // DD/MM/YYYY, DD-MM-YYYY, DD.MM.YYYY, DD/MM/YY
    if (isDateCol || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(s)) {
      m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      if (m) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        const y = Number(m[3]);
        // If second part > 12 and first <= 12, it was US MM/DD/YYYY
        if (b > 12 && a <= 12) return formatDMY(b, a, y) || val;
        return formatDMY(a, b, y) || val;
      }
    }
    return val;
  }

  function normalizeCurrency(val, header) {
    if (val === null || val === undefined || val === '' || typeof val === 'number') return val;
    const s = String(val).trim();
    const hasCurrencyTag = /(?:vn[đd]|[đ₫]|usd|\$)/i.test(s);
    if (!hasCurrencyTag && !MONEY_HEADER_RE.test(header || '')) return val;

    let cleaned = s.replace(/(?:vn[đd]|[đ₫]|usd|\$|\s)/gi, '');
    if (!/^-?[\d.,]+$/.test(cleaned)) return val;

    // VN thousands: 1.250.000 or 1.250.000,50
    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
      // US thousands: 1,250,000 or 1,250,000.50
      cleaned = cleaned.replace(/,/g, '');
    } else if (/^-?\d+,\d{1,2}$/.test(cleaned)) {
      cleaned = cleaned.replace(',', '.');
    }

    const num = Number(cleaned);
    return Number.isFinite(num) ? num : val;
  }

  function toVnTitleCase(val, header) {
    if (typeof val !== 'string' || !val || !NAME_HEADER_RE.test(header || '')) return val;
    return val
      .toLocaleLowerCase('vi-VN')
      .split(' ')
      .map((w) => (w ? w[0].toLocaleUpperCase('vi-VN') + w.slice(1) : ''))
      .join(' ');
  }

  function isRowEmpty(row, headers) {
    return headers.every((h) => {
      const v = row[h];
      return v === null || v === undefined || String(v).trim() === '';
    });
  }

  function cleanDataset(rows, headers, options) {
    const opts = Object.assign(
      {
        trimSpaces: true,
        dropEmptyRows: true,
        normalizePhones: true,
        normalizeDates: true,
        normalizeMoney: true,
        titleCaseNames: false,
        dedupe: true,
        dedupeKey: '__ALL__'
      },
      options || {}
    );

    const stats = {
      originalRows: rows.length,
      emptyDropped: 0,
      duplicatesRemoved: 0,
      cellsModified: 0,
      finalRows: 0
    };

    const cleaned = [];
    const seen = new Set();

    for (const rawRow of rows) {
      const nextRow = {};
      for (const h of headers) {
        const orig = rawRow[h] === undefined ? '' : rawRow[h];
        let v = orig;

        if (opts.trimSpaces) v = cleanWhitespace(v);
        if (opts.normalizePhones) v = normalizeVnPhone(v, h);
        if (opts.normalizeDates) v = normalizeDate(v, h);
        if (opts.normalizeMoney) v = normalizeCurrency(v, h);
        if (opts.titleCaseNames) v = toVnTitleCase(v, h);

        if (v !== orig) stats.cellsModified += 1;
        nextRow[h] = v;
      }

      if (opts.dropEmptyRows && isRowEmpty(nextRow, headers)) {
        stats.emptyDropped += 1;
        continue;
      }

      if (opts.dedupe) {
        let key;
        if (opts.dedupeKey && opts.dedupeKey !== '__ALL__' && headers.includes(opts.dedupeKey)) {
          const kv = String(nextRow[opts.dedupeKey] ?? '').trim().toLowerCase();
          key = kv ? `col:${kv}` : null; // keep rows with blank dedupe key
        } else {
          key = JSON.stringify(headers.map((h) => String(nextRow[h] ?? '').toLowerCase()));
        }

        if (key !== null) {
          if (seen.has(key)) {
            stats.duplicatesRemoved += 1;
            continue;
          }
          seen.add(key);
        }
      }

      cleaned.push(nextRow);
    }

    stats.finalRows = cleaned.length;
    return { rows: cleaned, stats };
  }

  function mergeDatasets(datasets) {
    const headers = [];
    const headerSet = new Set();
    const multi = datasets.length > 1;

    for (const ds of datasets) {
      for (const h of ds.headers) {
        if (!headerSet.has(h)) {
          headerSet.add(h);
          headers.push(h);
        }
      }
    }
    if (multi && !headerSet.has('_Nguon_File')) {
      headers.push('_Nguon_File');
    }

    const rows = [];
    for (const ds of datasets) {
      for (const r of ds.rows) {
        const out = {};
        for (const h of headers) {
          out[h] = h === '_Nguon_File' ? ds.fileName : (r[h] ?? '');
        }
        rows.push(out);
      }
    }
    return { headers, rows };
  }

  function escapeHtml(str) {
    return String(str ?? '')
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;');
  }

  function getSampleDataset() {
    const headers = ['Họ và Tên', 'SĐT', 'Ngày đặt', 'Doanh thu', 'Trạng thái'];
    const rows = [
      { 'Họ và Tên': '  nguyễn   văn an ', 'SĐT': '+84 912.345.678', 'Ngày đặt': '2026-12-01', 'Doanh thu': '1.250.000 đ', 'Trạng thái': '  Đã thanh toán ' },
      { 'Họ và Tên': 'NGUYỄN VĂN AN', 'SĐT': '84912345678', 'Ngày đặt': '01-12-2026', 'Doanh thu': '1,250,000 VNĐ', 'Trạng thái': 'Đã thanh toán' },
      { 'Họ và Tên': '  trần thị   bích', 'SĐT': '0987-654-321', 'Ngày đặt': '5/12/26', 'Doanh thu': '850.000đ', 'Trạng thái': 'Đang giao' },
      { 'Họ và Tên': '', 'SĐT': '', 'Ngày đặt': '', 'Doanh thu': '', 'Trạng thái': '' },
      { 'Họ và Tên': 'lê   hoàng nam', 'SĐT': '905 111 222', 'Ngày đặt': 46365, 'Doanh thu': '2.400.000 VND', 'Trạng thái': 'Đã thanh toán' },
      { 'Họ và Tên': 'phạm minh   tú ', 'SĐT': '0388.999.111', 'Ngày đặt': '12/14/2026', 'Doanh thu': '490,000 đ', 'Trạng thái': 'Chờ xác nhận' }
    ];
    return [{ fileName: 'mau_don_hang_loi.xlsx', headers, rows }];
  }

  const exported = {
    FREE_ROW_LIMIT,
    cleanWhitespace,
    normalizeVnPhone,
    normalizeDate,
    normalizeCurrency,
    toVnTitleCase,
    cleanDataset,
    mergeDatasets
  };

  if (typeof module !== 'undefined' && module.exports) {
    module.exports = exported;
    return;
  }

  root.VnExcelCleaner = exported;

  // Browser UI controller
  document.addEventListener('DOMContentLoaded', () => {
    const fileInput = document.getElementById('file-input');
    const dropzone = document.getElementById('dropzone');
    const sampleBtn = document.getElementById('btn-sample');
    const clearBtn = document.getElementById('btn-clear');
    const fileListEl = document.getElementById('file-list');
    const dedupeKeyEl = document.getElementById('dedupe-key');
    const previewHead = document.getElementById('preview-head');
    const previewBody = document.getElementById('preview-body');
    const workspaceEl = document.getElementById('tool-workspace');
    const limitBanner = document.getElementById('limit-banner');
    const limitText = document.getElementById('limit-text');
    const exportXlsxBtn = document.getElementById('btn-export-xlsx');
    const exportCsvBtn = document.getElementById('btn-export-csv');
    const errorEl = document.getElementById('tool-error');

    const statOrig = document.getElementById('stat-orig');
    const statClean = document.getElementById('stat-clean');
    const statDup = document.getElementById('stat-dup');
    const statCells = document.getElementById('stat-cells');

    const ruleIds = [
      'opt-trim',
      'opt-empty',
      'opt-phone',
      'opt-date',
      'opt-money',
      'opt-title',
      'opt-dedupe'
    ];

    let loadedDatasets = [];
    let currentHeaders = [];
    let currentCleanedRows = [];

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.hidden = !msg;
    }

    function readOptions() {
      return {
        trimSpaces: document.getElementById('opt-trim').checked,
        dropEmptyRows: document.getElementById('opt-empty').checked,
        normalizePhones: document.getElementById('opt-phone').checked,
        normalizeDates: document.getElementById('opt-date').checked,
        normalizeMoney: document.getElementById('opt-money').checked,
        titleCaseNames: document.getElementById('opt-title').checked,
        dedupe: document.getElementById('opt-dedupe').checked,
        dedupeKey: dedupeKeyEl.value
      };
    }

    function populateDedupeKeys(headers) {
      const prev = dedupeKeyEl.value;
      dedupeKeyEl.innerHTML = '<option value="__ALL__">Toàn bộ dòng giống nhau</option>';
      for (const h of headers) {
        const opt = document.createElement('option');
        opt.value = h;
        opt.textContent = `Theo cột: ${h}`;
        dedupeKeyEl.appendChild(opt);
      }
      if ([...dedupeKeyEl.options].some((o) => o.value === prev)) {
        dedupeKeyEl.value = prev;
      }
    }

    function renderFileChips() {
      fileListEl.innerHTML = loadedDatasets
        .map((d) => `<span class="file-chip">${escapeHtml(d.fileName)} (${d.rows.length} dòng)</span>`)
        .join('');
    }

    function runCleaning() {
      if (!loadedDatasets.length) {
        workspaceEl.hidden = true;
        return;
      }
      workspaceEl.hidden = false;
      const merged = mergeDatasets(loadedDatasets);
      currentHeaders = merged.headers;
      populateDedupeKeys(currentHeaders);

      const result = cleanDataset(merged.rows, currentHeaders, readOptions());
      currentCleanedRows = result.rows;

      statOrig.textContent = result.stats.originalRows.toLocaleString('vi-VN');
      statClean.textContent = result.stats.finalRows.toLocaleString('vi-VN');
      statDup.textContent = (result.stats.duplicatesRemoved + result.stats.emptyDropped).toLocaleString('vi-VN');
      statCells.textContent = result.stats.cellsModified.toLocaleString('vi-VN');

      const overLimit = currentCleanedRows.length > FREE_ROW_LIMIT;
      limitBanner.hidden = !overLimit;
      if (overLimit) {
        limitText.textContent = `File có ${currentCleanedRows.length.toLocaleString('vi-VN')} dòng sạch. Bản web miễn phí xuất tối đa ${FREE_ROW_LIMIT} dòng đầu.`;
      }

      // Render top 30 rows preview
      previewHead.innerHTML = `<tr><th>#</th>${currentHeaders.map((h) => `<th>${escapeHtml(h)}</th>`).join('')}</tr>`;
      const slice = currentCleanedRows.slice(0, 30);
      previewBody.innerHTML = slice
        .map(
          (row, idx) =>
            `<tr><td class="row-idx">${idx + 1}</td>${currentHeaders
              .map((h) => `<td>${escapeHtml(row[h])}</td>`)
              .join('')}</tr>`
        )
        .join('');
    }

    async function handleFiles(fileList) {
      showError('');
      if (typeof XLSX === 'undefined') {
        showError('Không tải được thư viện đọc Excel (SheetJS). Kiểm tra kết nối mạng rồi tải lại trang.');
        return;
      }
      const files = Array.from(fileList || []);
      if (!files.length) return;

      const parsed = [];
      for (const file of files) {
        try {
          const buf = await file.arrayBuffer();
          const wb = XLSX.read(buf, { type: 'array' });
          const firstSheet = wb.Sheets[wb.SheetNames[0]];
          const rows = XLSX.utils.sheet_to_json(firstSheet, { defval: '' });
          if (!rows.length) continue;
          const headers = Object.keys(rows[0]);
          parsed.push({ fileName: file.name, headers, rows });
        } catch (err) {
          showError(`Không đọc được file "${file.name}": ${err.message}`);
          return;
        }
      }

      if (!parsed.length) {
        showError('Không tìm thấy dữ liệu bảng trong file đã chọn.');
        return;
      }

      loadedDatasets = parsed;
      renderFileChips();
      runCleaning();
    }

    function exportXlsx() {
      if (!currentCleanedRows.length || typeof XLSX === 'undefined') return;
      const exportRows = currentCleanedRows.slice(0, FREE_ROW_LIMIT);
      const ws = XLSX.utils.json_to_sheet(exportRows, { header: currentHeaders });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Cleaned_Data');
      XLSX.writeFile(wb, 'du_lieu_sach.xlsx');
    }

    function exportCsv() {
      if (!currentCleanedRows.length) return;
      const exportRows = currentCleanedRows.slice(0, FREE_ROW_LIMIT);
      const csvCell = (v) => {
        const s = String(v ?? '');
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = [
        currentHeaders.map(csvCell).join(','),
        ...exportRows.map((r) => currentHeaders.map((h) => csvCell(r[h])).join(','))
      ];
      // UTF-8 BOM so Excel opens Vietnamese accents cleanly
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'du_lieu_sach.csv';
      a.click();
      URL.revokeObjectURL(url);
    }

    fileInput.addEventListener('change', (e) => handleFiles(e.target.files));
    dropzone.addEventListener('dragover', (e) => {
      e.preventDefault();
      dropzone.classList.add('is-dragover');
    });
    dropzone.addEventListener('dragleave', () => dropzone.classList.remove('is-dragover'));
    dropzone.addEventListener('drop', (e) => {
      e.preventDefault();
      dropzone.classList.remove('is-dragover');
      handleFiles(e.dataTransfer.files);
    });

    sampleBtn.addEventListener('click', () => {
      showError('');
      loadedDatasets = getSampleDataset();
      renderFileChips();
      runCleaning();
    });

    clearBtn.addEventListener('click', () => {
      loadedDatasets = [];
      currentHeaders = [];
      currentCleanedRows = [];
      fileInput.value = '';
      fileListEl.innerHTML = '';
      workspaceEl.hidden = true;
      showError('');
    });

    ruleIds.forEach((id) => document.getElementById(id).addEventListener('change', runCleaning));
    dedupeKeyEl.addEventListener('change', runCleaning);
    exportXlsxBtn.addEventListener('click', exportXlsx);
    exportCsvBtn.addEventListener('click', exportCsv);
  });
})(typeof window !== 'undefined' ? window : globalThis);
