/* ==========================================================================
   VN Excel & CSV Cleaner + Merger (100% client-side, zero backend)
   Supports Free (300 rows), Pro (10,000 rows/mo), Max (Unlimited/mo) via
   offline checksummed license keys + VietQR checkout modal.
   ========================================================================== */

(function (root) {
  'use strict';

  const PLANS = {
    FREE: { code: 'FREE', name: 'Free', price: 0, limit: 300 },
    PRO: { code: 'PRO', name: 'Pro', price: 49000, limit: 10000 },
    MAX: { code: 'MAX', name: 'Max', price: 79000, limit: Infinity }
  };

  const PAYMENT = {
    bankCode: 'VCB',
    bankName: 'Vietcombank',
    accountNo: '9984953028',
    accountName: 'LUONG NHAT HOANG',
    zaloUrl: 'https://zalo.me/0984953028'
  };

  // shortcut: client-side salted checksum & localStorage monthly quota for static hosting; move to a backend API if quota/key bypass becomes an issue
  const LICENSE_SALT = 'HL-VNX-2026-K9';
  const STORAGE_KEY = 'vn_excel_cleaner_license_v1';
  const USAGE_STORAGE_KEY = 'vn_excel_cleaner_usage_v1';

  function getRemainingQuota(plan, usedRows) {
    if (!plan || plan.code === 'FREE') return PLANS.FREE.limit;
    if (plan.code === 'MAX') return Infinity;
    return Math.max(0, plan.limit - Math.max(0, Number(usedRows) || 0));
  }

  const PHONE_HEADER_RE = /(s[đd]t|[đd]i[ệe]n\s*tho[ạa]i|phone|tel|mobile|hotline|zalo)/i;
  const DATE_HEADER_RE = /(ng[àa]y|date|dob|sinh|created|updated|th[ờo]i\s*gian)/i;
  const MONEY_HEADER_RE = /(ti[ềe]n|gi[áa]|doanh\s*thu|revenue|amount|total|t[ổo]ng|price|cost|chi\s*ph[íi]|l[ươu][ơo]ng|c[ôo]ng\s*n[ợo]|ph[íi])/i;
  const NAME_HEADER_RE = /(t[êe]n|kh[áa]ch|name|client|customer|h[ọo]\s*v[àa]\s*t[êe]n|[đd][ịi]a\s*ch[ỉi]|address)/i;

  function fnv1aHex4(str) {
    let h = 0x811c9dc5;
    for (let i = 0; i < str.length; i++) {
      h ^= str.charCodeAt(i);
      h = Math.imul(h, 0x01000193) >>> 0;
    }
    return ((h >>> 16) ^ (h & 0xffff)).toString(16).toUpperCase().padStart(4, '0');
  }

  function parseYYMMDD(yymmdd) {
    if (!/^\d{6}$/.test(yymmdd)) return null;
    const y = 2000 + Number(yymmdd.slice(0, 2));
    const m = Number(yymmdd.slice(2, 4));
    const d = Number(yymmdd.slice(4, 6));
    if (m < 1 || m > 12 || d < 1 || d > 31) return null;
    const dt = new Date(y, m - 1, d, 23, 59, 59, 999);
    if (dt.getFullYear() !== y || dt.getMonth() !== m - 1 || dt.getDate() !== d) return null;
    return { date: dt, label: `${pad2(d)}/${pad2(m)}/${y}` };
  }

  function validateLicenseKey(rawKey, nowDate) {
    const key = String(rawKey || '').trim().toUpperCase();
    const match = key.match(/^(PRO|MAX)-(\d{6})-([A-Z0-9]{4})-([A-Z0-9]{4})$/);
    if (!match) {
      return { valid: false, reason: 'Định dạng mã không hợp lệ (ví dụ: PRO-270114-A7K2-9F3C).' };
    }
    const [, tier, yymmdd, id, checksum] = match;
    const expected = fnv1aHex4(`${tier}-${yymmdd}-${id}:${LICENSE_SALT}`);
    if (checksum !== expected) {
      return { valid: false, reason: 'Mã kích hoạt không đúng. Vui lòng kiểm tra lại từng ký tự.' };
    }
    const exp = parseYYMMDD(yymmdd);
    if (!exp) {
      return { valid: false, reason: 'Ngày hết hạn trong mã không hợp lệ.' };
    }
    const now = nowDate instanceof Date ? nowDate : new Date();
    if (now.getTime() > exp.date.getTime()) {
      return { valid: false, expired: true, reason: `Mã gói ${tier} đã hết hạn ngày ${exp.label}. Vui lòng gia hạn bằng VietQR.` };
    }
    return {
      valid: true,
      key,
      tier,
      plan: PLANS[tier],
      expiresLabel: exp.label
    };
  }

  function buildVietQrUrl(planCode, orderCode) {
    const plan = PLANS[planCode] || PLANS.MAX;
    const memo = `${plan.code} EXCEL ${orderCode}`;
    const qs = new URLSearchParams({
      amount: String(plan.price),
      addInfo: memo,
      accountName: PAYMENT.accountName
    });
    return {
      url: `https://img.vietqr.io/image/${PAYMENT.bankCode}-${PAYMENT.accountNo}-compact2.png?${qs.toString()}`,
      memo,
      amount: plan.price
    };
  }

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
    let m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})(?:[ T].*)?$/);
    if (m) return formatDMY(Number(m[3]), Number(m[2]), Number(m[1])) || val;

    if (isDateCol || /^\d{1,2}[-/.]\d{1,2}[-/.]\d{2,4}$/.test(s)) {
      m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})$/);
      if (m) {
        const a = Number(m[1]);
        const b = Number(m[2]);
        const y = Number(m[3]);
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

    if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(cleaned)) {
      cleaned = cleaned.replace(/\./g, '').replace(',', '.');
    } else if (/^-?\d{1,3}(,\d{3})+(\.\d+)?$/.test(cleaned)) {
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
          key = kv ? `col:${kv}` : null;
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
    PLANS,
    PAYMENT,
    FREE_ROW_LIMIT: PLANS.FREE.limit,
    fnv1aHex4,
    validateLicenseKey,
    getRemainingQuota,
    buildVietQrUrl,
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

    // Plan & Upgrade Modal elements
    const planBadge = document.getElementById('plan-badge');
    const modal = document.getElementById('upgrade-modal');
    const modalCloseBtn = document.getElementById('modal-close');
    const qrImg = document.getElementById('vietqr-img');
    const qrAmountEl = document.getElementById('qr-amount');
    const qrMemoEl = document.getElementById('qr-memo');
    const copyStkBtn = document.getElementById('btn-copy-stk');
    const copyMemoBtn = document.getElementById('btn-copy-memo');
    const licenseInput = document.getElementById('license-input');
    const activateBtn = document.getElementById('btn-activate');
    const licenseMsg = document.getElementById('license-msg');
    const planBtns = document.querySelectorAll('[data-select-plan]');
    const openUpgradeBtns = document.querySelectorAll('[data-open-upgrade]');

    const ruleIds = ['opt-trim', 'opt-empty', 'opt-phone', 'opt-date', 'opt-money', 'opt-title', 'opt-dedupe'];

    let loadedDatasets = [];
    let currentHeaders = [];
    let currentCleanedRows = [];
    let activePlan = PLANS.FREE;
    let activeKey = null;
    let activeExpiry = null;
    let selectedCheckoutPlan = 'MAX';
    const sessionOrderCode = Math.random().toString(36).slice(2, 8).toUpperCase();

    function getUsedRows(key) {
      if (!key) return 0;
      try {
        const map = JSON.parse(localStorage.getItem(USAGE_STORAGE_KEY) || '{}');
        return Math.max(0, Number(map[key]) || 0);
      } catch (_) {
        return 0;
      }
    }

    function addUsedRows(key, count) {
      if (!key || !count) return;
      try {
        const map = JSON.parse(localStorage.getItem(USAGE_STORAGE_KEY) || '{}');
        map[key] = Math.max(0, Number(map[key]) || 0) + count;
        localStorage.setItem(USAGE_STORAGE_KEY, JSON.stringify(map));
      } catch (_) {}
    }

    function loadSavedLicense() {
      try {
        const saved = localStorage.getItem(STORAGE_KEY);
        if (!saved) return;
        const check = validateLicenseKey(saved);
        if (check.valid) {
          activePlan = check.plan;
          activeKey = check.key;
          activeExpiry = check.expiresLabel;
        } else {
          localStorage.removeItem(STORAGE_KEY);
        }
      } catch (_) {
        // Ignore storage errors in private mode
      }
    }

    function renderPlanBadge() {
      if (activePlan.code === 'FREE') {
        planBadge.textContent = 'Gói Free · Tối đa 300 dòng';
        planBadge.className = 'plan-pill';
      } else if (activePlan.code === 'PRO') {
        const rem = getRemainingQuota(activePlan, getUsedRows(activeKey));
        planBadge.textContent = rem > 0
          ? `PRO · Còn ${rem.toLocaleString('vi-VN')}/10.000 dòng · HSD ${activeExpiry}`
          : `PRO · Hết 10.000 dòng tháng này · HSD ${activeExpiry}`;
        planBadge.className = 'plan-pill is-paid';
      } else {
        planBadge.textContent = `MAX · Không giới hạn · HSD ${activeExpiry}`;
        planBadge.className = 'plan-pill is-paid';
      }
    }

    function renderCheckoutPlan(planCode) {
      selectedCheckoutPlan = planCode === 'PRO' ? 'PRO' : 'MAX';
      planBtns.forEach((btn) => {
        btn.classList.toggle('is-selected', btn.dataset.selectPlan === selectedCheckoutPlan);
      });
      const qr = buildVietQrUrl(selectedCheckoutPlan, sessionOrderCode);
      qrImg.src = qr.url;
      qrImg.alt = `Mã VietQR thanh toán gói ${selectedCheckoutPlan} ${qr.amount.toLocaleString('vi-VN')}đ`;
      qrAmountEl.textContent = `${qr.amount.toLocaleString('vi-VN')}đ / tháng`;
      qrMemoEl.textContent = qr.memo;
      licenseInput.placeholder = `VD: ${selectedCheckoutPlan}-270114-A7K2-9F3C`;
    }

    function openUpgradeModal(defaultPlan) {
      if (defaultPlan) renderCheckoutPlan(defaultPlan);
      else renderCheckoutPlan(selectedCheckoutPlan);
      licenseMsg.textContent = '';
      licenseMsg.className = 'license-msg';
      modal.hidden = false;
    }

    function closeUpgradeModal() {
      modal.hidden = true;
    }

    function flashCopy(btn, text) {
      if (!navigator.clipboard) return;
      navigator.clipboard.writeText(text).then(() => {
        const old = btn.textContent;
        btn.textContent = 'Đã copy';
        setTimeout(() => { btn.textContent = old; }, 1500);
      });
    }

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

    function updateLimitBanner() {
      const rem = getRemainingQuota(activePlan, getUsedRows(activeKey));
      const overLimit = currentCleanedRows.length > rem || rem === 0;
      limitBanner.hidden = !overLimit;
      if (overLimit) {
        if (activePlan.code === 'FREE') {
          limitText.textContent = `File có ${currentCleanedRows.length.toLocaleString('vi-VN')} dòng sạch — gói Free xuất tối đa 300 dòng. Nâng cấp Pro (49k/tháng · tổng 10.000 dòng) hoặc Max (79k/tháng · Không giới hạn).`;
        } else if (rem === 0) {
          limitText.textContent = `Bạn đã dùng hết 10.000 dòng của gói Pro trong tháng này. Nâng cấp Max (79k/tháng · Không giới hạn dòng) để tiếp tục xuất file.`;
        } else {
          limitText.textContent = `File có ${currentCleanedRows.length.toLocaleString('vi-VN')} dòng sạch — gói Pro còn ${rem.toLocaleString('vi-VN')}/10.000 dòng trong tháng này. Nâng cấp Max (79k/tháng · Không giới hạn) để xuất toàn bộ.`;
        }
      }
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

      updateLimitBanner();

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

    function getExportRows() {
      const rem = getRemainingQuota(activePlan, getUsedRows(activeKey));
      if (rem === 0) {
        showError('Bạn đã dùng hết 10.000 dòng của gói Pro trong tháng này. Nâng cấp gói Max để xuất không giới hạn.');
        openUpgradeModal('MAX');
        return null;
      }
      const rows = Number.isFinite(rem) ? currentCleanedRows.slice(0, rem) : currentCleanedRows;
      if (activePlan.code === 'PRO' && rows.length > 0) {
        addUsedRows(activeKey, rows.length);
        renderPlanBadge();
        updateLimitBanner();
      }
      return rows;
    }

    function exportXlsx() {
      if (!currentCleanedRows.length || typeof XLSX === 'undefined') return;
      const rows = getExportRows();
      if (!rows) return;
      const ws = XLSX.utils.json_to_sheet(rows, { header: currentHeaders });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Cleaned_Data');
      XLSX.writeFile(wb, 'du_lieu_sach.xlsx');
    }

    function exportCsv() {
      if (!currentCleanedRows.length) return;
      const rows = getExportRows();
      if (!rows) return;
      const csvCell = (v) => {
        const s = String(v ?? '');
        return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const lines = [
        currentHeaders.map(csvCell).join(','),
        ...rows.map((r) => currentHeaders.map((h) => csvCell(r[h])).join(','))
      ];
      const blob = new Blob(['\uFEFF' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8;' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'du_lieu_sach.csv';
      a.click();
      URL.revokeObjectURL(url);
    }

    // Wire events
    loadSavedLicense();
    renderPlanBadge();

    fileInput.addEventListener('change', (e) => handleFiles(e.target.files));
    dropzone.addEventListener('dragover', (e) => { e.preventDefault(); dropzone.classList.add('is-dragover'); });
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

    openUpgradeBtns.forEach((btn) => {
      btn.addEventListener('click', () => openUpgradeModal(btn.dataset.openUpgrade || 'MAX'));
    });
    planBtns.forEach((btn) => {
      btn.addEventListener('click', () => renderCheckoutPlan(btn.dataset.selectPlan));
    });
    modalCloseBtn.addEventListener('click', closeUpgradeModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeUpgradeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeUpgradeModal(); });

    copyStkBtn.addEventListener('click', () => flashCopy(copyStkBtn, PAYMENT.accountNo));
    copyMemoBtn.addEventListener('click', () => flashCopy(copyMemoBtn, qrMemoEl.textContent));

    activateBtn.addEventListener('click', () => {
      const check = validateLicenseKey(licenseInput.value);
      if (!check.valid) {
        licenseMsg.textContent = check.reason;
        licenseMsg.className = 'license-msg is-err';
        return;
      }
      activePlan = check.plan;
      activeKey = check.key;
      activeExpiry = check.expiresLabel;
      try { localStorage.setItem(STORAGE_KEY, check.key); } catch (_) {}
      renderPlanBadge();
      updateLimitBanner();
      licenseMsg.textContent = `Kích hoạt thành công gói ${check.tier} (HSD: ${check.expiresLabel})!`;
      licenseMsg.className = 'license-msg is-ok';
      licenseInput.value = '';
    });
  });
})(typeof window !== 'undefined' ? window : globalThis);
