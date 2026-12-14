/* ==========================================================================
   VN Excel & CSV Cleaner + Merger (100% client-side file processing)
   Auth, VietQR Auto-Unlock (SePay webhook), and Pro monthly quota via Supabase.
   ========================================================================== */

(function (root) {
  'use strict';

  const PLANS = {
    FREE: { code: 'FREE', name: 'Free', price: 0, limit: 300 },
    PRO: { code: 'PRO', name: 'Pro', price: 49000, limit: 10000 },
    MAX: { code: 'MAX', name: 'Max', price: 79000, limit: Infinity }
  };

  const PAYMENT = {
    bankCode: 'MB',
    bankName: 'MBBank',
    accountNo: '0984953028',
    accountName: 'LUONG NHAT HOANG',
    zaloUrl: 'https://zalo.me/0984953028'
  };

  const PENDING_PLAN_KEY = 'vn_excel_pending_upgrade_plan';
  const POLL_INTERVAL_MS = 3000;
  const MAX_POLL_TICKS = 300; // 15 minutes

  const PHONE_HEADER_RE = /(s[đd]t|[đd]i[ệe]n\s*tho[ạa]i|phone|tel|mobile|hotline|zalo)/i;
  const DATE_HEADER_RE = /(ng[àa]y|date|dob|sinh|created|updated|th[ờo]i\s*gian)/i;
  const MONEY_HEADER_RE = /(ti[ềe]n|gi[áa]|doanh\s*thu|revenue|amount|total|t[ổo]ng|price|cost|chi\s*ph[íi]|l[ươu][ơo]ng|c[ôo]ng\s*n[ợo]|ph[íi])/i;
  const NAME_HEADER_RE = /(t[êe]n|kh[áa]ch|name|client|customer|h[ọo]\s*v[àa]\s*t[êe]n|[đd][ịi]a\s*ch[ỉi]|address)/i;

  function getRemainingQuota(plan, usedRows, customQuota) {
    if (!plan || plan.code === 'FREE') return PLANS.FREE.limit;
    if (plan.code === 'MAX') return Infinity;
    const quota = Number.isFinite(customQuota) && customQuota > 0 ? customQuota : plan.limit;
    return Math.max(0, quota - Math.max(0, Number(usedRows) || 0));
  }

  function formatIsoDateVN(isoStr) {
    if (!isoStr) return '';
    const d = new Date(isoStr);
    if (isNaN(d.getTime())) return '';
    return `${pad2(d.getDate())}/${pad2(d.getMonth() + 1)}/${d.getFullYear()}`;
  }

  function buildVietQrUrl(planCode, orderCode, overrideAmount) {
    const plan = PLANS[planCode] || PLANS.MAX;
    const amount = Number.isFinite(overrideAmount) && overrideAmount > 0 ? overrideAmount : plan.price;
    const memo = String(orderCode || '').trim().toUpperCase();
    const qs = new URLSearchParams({
      amount: String(amount),
      addInfo: memo,
      accountName: PAYMENT.accountName
    });
    return {
      url: `https://img.vietqr.io/image/${PAYMENT.bankCode}-${PAYMENT.accountNo}-compact2.png?${qs.toString()}`,
      memo,
      amount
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
    getRemainingQuota,
    formatIsoDateVN,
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

    // Auth & Checkout Modal elements
    const planBadge = document.getElementById('plan-badge');
    const headerPlanBadge = document.getElementById('header-plan-badge');
    const navPricingLink = document.getElementById('nav-pricing-link');
    const headerUpgradeBtn = document.getElementById('btn-header-upgrade');
    const limitUpgradeBtn = document.getElementById('btn-limit-upgrade');
    const pricingSection = document.getElementById('pricing');
    const priceCardFree = document.getElementById('price-card-free');
    const priceCardPro = document.getElementById('price-card-pro');
    const btnUseFree = document.getElementById('btn-use-free');
    const btnBuyPro = document.getElementById('btn-buy-pro');
    const btnBuyMax = document.getElementById('btn-buy-max');
    const authUserPill = document.getElementById('auth-user-pill');
    const headerLoginBtn = document.getElementById('btn-header-login');
    const headerLogoutBtn = document.getElementById('btn-header-logout');
    const modal = document.getElementById('upgrade-modal');
    const modalTitle = document.getElementById('modal-title');
    const modalCloseBtn = document.getElementById('modal-close');

    const viewUnconfigured = document.getElementById('modal-view-unconfigured');
    const viewAuth = document.getElementById('modal-view-auth');
    const viewCheckout = document.getElementById('modal-view-checkout');
    const viewSuccess = document.getElementById('modal-view-success');
    const successPlanTitle = document.getElementById('success-plan-title');
    const successPlanDesc = document.getElementById('success-plan-desc');
    const successStartBtn = document.getElementById('btn-success-start');
    const planSwitchEl = viewCheckout.querySelector('.plan-switch');
    const planProOptBtn = viewCheckout.querySelector('[data-select-plan="PRO"]');

    const googleLoginBtn = document.getElementById('btn-google-login');
    const authEmailInput = document.getElementById('auth-email');
    const authPasswordInput = document.getElementById('auth-password');
    const emailLoginBtn = document.getElementById('btn-email-login');
    const emailSignupBtn = document.getElementById('btn-email-signup');
    const authMsgEl = document.getElementById('auth-msg');

    const checkoutUserEmail = document.getElementById('checkout-user-email');
    const qrImg = document.getElementById('vietqr-img');
    const qrAmountEl = document.getElementById('qr-amount');
    const qrMemoEl = document.getElementById('qr-memo');
    const copyStkBtn = document.getElementById('btn-copy-stk');
    const copyMemoBtn = document.getElementById('btn-copy-memo');
    const checkNowBtn = document.getElementById('btn-check-payment');
    const payStatusBox = document.getElementById('payment-status-box');
    const planBtns = document.querySelectorAll('[data-select-plan]');
    const openUpgradeBtns = document.querySelectorAll('[data-open-upgrade]');

    const ruleIds = ['opt-trim', 'opt-empty', 'opt-phone', 'opt-date', 'opt-money', 'opt-title', 'opt-dedupe'];

    // Initialize Supabase if configured
    const cfg = root.VN_EXCEL_SUPABASE_CONFIG || {};
    const supabaseClient =
      cfg.url && cfg.anonKey && root.supabase && typeof root.supabase.createClient === 'function'
        ? root.supabase.createClient(cfg.url, cfg.anonKey)
        : null;

    let loadedDatasets = [];
    let currentHeaders = [];
    let currentCleanedRows = [];

    let currentUser = null;
    let activePlan = PLANS.FREE;
    let activeExpiryLabel = '';
    let proUsedRows = 0;
    let proQuota = PLANS.PRO.limit;

    let selectedCheckoutPlan = 'MAX';
    let activeOrderCode = null;
    let pollTimer = null;
    let pollTicks = 0;
    let successCloseTimer = null;
    let exportBusy = false;

    function showError(msg) {
      errorEl.textContent = msg;
      errorEl.hidden = !msg;
    }

    function setAuthMessage(msg, type) {
      authMsgEl.textContent = msg || '';
      authMsgEl.className = `status-msg ${type ? 'is-' + type : ''}`.trim();
    }

    function setPaymentStatus(msg, type) {
      payStatusBox.textContent = msg || '';
      payStatusBox.className = `pay-status ${type ? 'is-' + type : ''}`.trim();
    }

    function stopPolling() {
      if (pollTimer) {
        clearInterval(pollTimer);
        pollTimer = null;
      }
      pollTicks = 0;
    }

    function renderHeaderAuth() {
      if (!supabaseClient) {
        authUserPill.hidden = true;
        headerLoginBtn.hidden = true;
        headerLogoutBtn.hidden = true;
        return;
      }
      if (currentUser) {
        authUserPill.textContent = currentUser.email || 'Đã đăng nhập';
        authUserPill.hidden = false;
        headerLoginBtn.hidden = true;
        headerLogoutBtn.hidden = false;
      } else {
        authUserPill.hidden = true;
        headerLoginBtn.hidden = false;
        headerLogoutBtn.hidden = true;
      }
    }

    function renderPlanBadge() {
      const code = activePlan.code;

      if (code === 'FREE') {
        planBadge.textContent = 'Gói Free · Tối đa 300 dòng';
        planBadge.className = 'plan-pill';
        headerPlanBadge.hidden = true;
        headerPlanBadge.className = 'header-plan-badge';
      } else if (code === 'PRO') {
        const rem = getRemainingQuota(activePlan, proUsedRows, proQuota);
        planBadge.textContent = rem > 0
          ? `★ PRO · Còn ${rem.toLocaleString('vi-VN')}/${proQuota.toLocaleString('vi-VN')} dòng · HSD ${activeExpiryLabel}`
          : `★ PRO · Hết ${proQuota.toLocaleString('vi-VN')} dòng tháng này · HSD ${activeExpiryLabel}`;
        planBadge.className = 'plan-pill is-pro';
        headerPlanBadge.textContent = '★ PRO';
        headerPlanBadge.className = 'header-plan-badge is-pro';
        headerPlanBadge.hidden = false;
      } else {
        planBadge.textContent = `✦ MAX · Không giới hạn · HSD ${activeExpiryLabel}`;
        planBadge.className = 'plan-pill is-paid';
        headerPlanBadge.textContent = '✦ MAX';
        headerPlanBadge.className = 'header-plan-badge is-max';
        headerPlanBadge.hidden = false;
      }

      // Plan-aware Header CTA, Nav link & Pricing section
      const isMax = code === 'MAX';
      const isPro = code === 'PRO';

      if (pricingSection) pricingSection.hidden = isMax;
      if (navPricingLink) navPricingLink.hidden = isMax;
      if (headerUpgradeBtn) {
        headerUpgradeBtn.hidden = isMax;
        headerUpgradeBtn.textContent = isPro ? 'Nâng cấp Max' : 'Nâng cấp Pro / Max';
      }
      if (limitUpgradeBtn) {
        limitUpgradeBtn.hidden = isMax;
        limitUpgradeBtn.textContent = isPro ? 'Nâng cấp Max ngay' : 'Mở khóa Pro / Max ngay';
      }

      if (priceCardFree) priceCardFree.classList.toggle('is-dimmed', isPro);
      if (btnUseFree) btnUseFree.textContent = isPro ? 'Đã nâng cấp cao hơn' : 'Dùng miễn phí ngay';

      if (priceCardPro) priceCardPro.classList.toggle('is-current', isPro);
      if (btnBuyPro) {
        btnBuyPro.disabled = isPro;
        btnBuyPro.textContent = isPro ? '✓ Đang sử dụng' : 'Mua gói Pro';
      }
      if (btnBuyMax) {
        btnBuyMax.textContent = isPro ? 'Nâng cấp gói Max' : 'Mua gói Max';
      }

      if (planProOptBtn && planSwitchEl) {
        planProOptBtn.hidden = isPro;
        planSwitchEl.classList.toggle('is-single', isPro);
      }
    }

    async function refreshSubscription() {
      if (!supabaseClient || !currentUser) {
        activePlan = PLANS.FREE;
        activeExpiryLabel = '';
        proUsedRows = 0;
        proQuota = PLANS.PRO.limit;
        renderPlanBadge();
        updateLimitBanner();
        return;
      }
      const { data, error } = await supabaseClient.rpc('get_my_subscription');
      if (error || !data) {
        activePlan = PLANS.FREE;
      } else if (data.active && PLANS[data.plan]) {
        activePlan = PLANS[data.plan];
        activeExpiryLabel = formatIsoDateVN(data.expires_at);
        proUsedRows = Number(data.pro_used_rows) || 0;
        proQuota = Number(data.pro_quota) || PLANS.PRO.limit;
      } else {
        activePlan = PLANS.FREE;
        activeExpiryLabel = '';
        proUsedRows = 0;
      }
      renderPlanBadge();
      updateLimitBanner();
    }

    function showModalView(viewName) {
      viewUnconfigured.hidden = viewName !== 'unconfigured';
      viewAuth.hidden = viewName !== 'auth';
      viewCheckout.hidden = viewName !== 'checkout';
      viewSuccess.hidden = viewName !== 'success';
    }

    async function createOrderAndShowQr(planCode) {
      selectedCheckoutPlan = planCode === 'PRO' ? 'PRO' : 'MAX';
      planBtns.forEach((btn) => {
        btn.classList.toggle('is-selected', btn.dataset.selectPlan === selectedCheckoutPlan);
      });
      stopPolling();
      setPaymentStatus('Đang tạo mã đơn hàng & mã VietQR...', 'wait');
      qrMemoEl.textContent = '...';
      qrAmountEl.textContent = `${PLANS[selectedCheckoutPlan].price.toLocaleString('vi-VN')}đ / tháng`;

      const { data, error } = await supabaseClient.rpc('create_payment_order', { p_plan: selectedCheckoutPlan });
      if (error || !data || !data.order_code) {
        setPaymentStatus('Không tạo được đơn thanh toán. Vui lòng thử lại hoặc nhắn Zalo hỗ trợ.', 'err');
        return;
      }

      activeOrderCode = data.order_code;
      const qr = buildVietQrUrl(data.plan, data.order_code, data.expected_amount);
      qrImg.src = qr.url;
      qrImg.alt = `Mã VietQR thanh toán gói ${data.plan} ${qr.amount.toLocaleString('vi-VN')}đ`;
      qrAmountEl.textContent = `${qr.amount.toLocaleString('vi-VN')}đ / tháng`;
      qrMemoEl.textContent = qr.memo;

      setPaymentStatus('Đang chờ chuyển khoản — hệ thống tự mở khóa sau 5–15 giây khi tiền vào.', 'wait');
      startPolling();
    }

    async function checkOrderStatusOnce() {
      if (!supabaseClient || !currentUser || !activeOrderCode) return;
      const { data, error } = await supabaseClient
        .from('payment_orders')
        .select('status, plan, paid_amount, expected_amount')
        .eq('order_code', activeOrderCode)
        .maybeSingle();

      if (error || !data) return;

      if (data.status === 'paid') {
        stopPolling();
        await refreshSubscription();
        modalTitle.textContent = 'Thanh toán thành công';
        successPlanTitle.textContent = `Đã mở khóa gói ${data.plan}!`;
        successPlanDesc.textContent = data.plan === 'MAX'
          ? `Tài khoản của bạn đã kích hoạt gói MAX (Không giới hạn dòng · HSD ${activeExpiryLabel}).`
          : `Tài khoản của bạn đã kích hoạt gói PRO (10.000 dòng/tháng · HSD ${activeExpiryLabel}).`;
        showModalView('success');
        if (successCloseTimer) clearTimeout(successCloseTimer);
        successCloseTimer = setTimeout(() => {
          closeUpgradeModal();
        }, 2500);
      } else if (data.status === 'underpaid') {
        stopPolling();
        const paidStr = (data.paid_amount || 0).toLocaleString('vi-VN');
        const expStr = (data.expected_amount || 0).toLocaleString('vi-VN');
        setPaymentStatus(`Đã nhận ${paidStr}đ (cần ${expStr}đ). Vui lòng nhắn Zalo 0984953028 kèm mã ${activeOrderCode} để được hỗ trợ ngay.`, 'err');
      }
    }

    function startPolling() {
      stopPolling();
      pollTimer = setInterval(() => {
        pollTicks += 1;
        if (pollTicks > MAX_POLL_TICKS) {
          stopPolling();
          setPaymentStatus('Hết thời gian tự kiểm tra. Nếu bạn vừa chuyển khoản, bấm "Kiểm tra ngay".', 'wait');
          return;
        }
        checkOrderStatusOnce();
      }, POLL_INTERVAL_MS);
    }

    function openUpgradeModal(defaultPlan, authOnly) {
      if (defaultPlan) selectedCheckoutPlan = defaultPlan === 'PRO' ? 'PRO' : 'MAX';
      setAuthMessage('', '');
      modal.hidden = false;

      if (!supabaseClient) {
        modalTitle.textContent = 'Nâng cấp gói Pro / Max';
        showModalView('unconfigured');
        return;
      }

      if (!currentUser || authOnly) {
        modalTitle.textContent = 'Đăng nhập để thuê gói Pro / Max';
        showModalView('auth');
        return;
      }

      if (activePlan.code === 'MAX') {
        closeUpgradeModal();
        return;
      }

      if (activePlan.code === 'PRO') {
        selectedCheckoutPlan = 'MAX';
      }

      modalTitle.textContent = activePlan.code === 'PRO'
        ? 'Nâng cấp lên gói Max'
        : 'Thanh toán VietQR tự động';
      checkoutUserEmail.textContent = currentUser.email || '';
      showModalView('checkout');
      createOrderAndShowQr(selectedCheckoutPlan);
    }

    function closeUpgradeModal() {
      stopPolling();
      if (successCloseTimer) {
        clearTimeout(successCloseTimer);
        successCloseTimer = null;
      }
      modal.hidden = true;
    }

    function flashCopy(btn, text) {
      if (!navigator.clipboard || !text) return;
      navigator.clipboard.writeText(text).then(() => {
        const old = btn.textContent;
        btn.textContent = 'Đã copy';
        setTimeout(() => { btn.textContent = old; }, 1500);
      });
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
      const rem = getRemainingQuota(activePlan, proUsedRows, proQuota);
      const overLimit = currentCleanedRows.length > rem || rem === 0;
      limitBanner.hidden = !overLimit;
      if (overLimit) {
        if (activePlan.code === 'FREE') {
          limitText.textContent = `File có ${currentCleanedRows.length.toLocaleString('vi-VN')} dòng sạch — gói Free xuất tối đa 300 dòng. Đăng nhập & nâng cấp Pro (49k/tháng · tổng 10.000 dòng) hoặc Max (79k/tháng · Không giới hạn).`;
        } else if (rem === 0) {
          limitText.textContent = `Bạn đã dùng hết ${proQuota.toLocaleString('vi-VN')} dòng của gói Pro trong tháng này. Nâng cấp Max (79k/tháng · Không giới hạn dòng) để tiếp tục xuất file.`;
        } else {
          limitText.textContent = `File có ${currentCleanedRows.length.toLocaleString('vi-VN')} dòng sạch — gói Pro còn ${rem.toLocaleString('vi-VN')}/${proQuota.toLocaleString('vi-VN')} dòng tháng này. Nâng cấp Max để xuất toàn bộ.`;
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

    async function reserveExportRows() {
      if (exportBusy) return null;
      if (activePlan.code === 'FREE') {
        return currentCleanedRows.slice(0, PLANS.FREE.limit);
      }
      if (activePlan.code === 'MAX') {
        return currentCleanedRows;
      }
      // PRO plan: atomically deduct row count on Supabase (file never leaves browser)
      if (!supabaseClient || !currentUser) {
        return currentCleanedRows.slice(0, PLANS.FREE.limit);
      }
      exportBusy = true;
      try {
        const { data, error } = await supabaseClient.rpc('consume_pro_quota', {
          p_rows: currentCleanedRows.length
        });
        if (error || !data) {
          showError('Không kiểm tra được hạn mức gói Pro. Vui lòng thử lại.');
          return null;
        }
        proUsedRows = Number(data.used_rows) || proUsedRows;
        renderPlanBadge();
        updateLimitBanner();

        const allowed = Number(data.allowed_rows) || 0;
        if (allowed <= 0) {
          showError('Bạn đã dùng hết 10.000 dòng của gói Pro trong tháng này. Nâng cấp gói Max để xuất không giới hạn.');
          openUpgradeModal('MAX');
          return null;
        }
        return currentCleanedRows.slice(0, allowed);
      } finally {
        exportBusy = false;
      }
    }

    async function exportXlsx() {
      if (!currentCleanedRows.length || typeof XLSX === 'undefined') return;
      showError('');
      const rows = await reserveExportRows();
      if (!rows) return;
      const ws = XLSX.utils.json_to_sheet(rows, { header: currentHeaders });
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, ws, 'Cleaned_Data');
      XLSX.writeFile(wb, 'du_lieu_sach.xlsx');
    }

    async function exportCsv() {
      if (!currentCleanedRows.length) return;
      showError('');
      const rows = await reserveExportRows();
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

    // Auth actions
    async function handleGoogleLogin() {
      if (!supabaseClient) return;
      try { sessionStorage.setItem(PENDING_PLAN_KEY, selectedCheckoutPlan); } catch (_) {}
      setAuthMessage('Đang chuyển sang đăng nhập Google...', 'wait');
      const { error } = await supabaseClient.auth.signInWithOAuth({
        provider: 'google',
        options: { redirectTo: window.location.origin + window.location.pathname }
      });
      if (error) setAuthMessage(`Lỗi đăng nhập Google: ${error.message}`, 'err');
    }

    async function handleEmailAuth(mode) {
      if (!supabaseClient) return;
      const email = authEmailInput.value.trim();
      const password = authPasswordInput.value;
      if (!email || password.length < 6) {
        setAuthMessage('Vui lòng nhập email hợp lệ và mật khẩu từ 6 ký tự trở lên.', 'err');
        return;
      }
      setAuthMessage(mode === 'signup' ? 'Đang tạo tài khoản...' : 'Đang đăng nhập...', 'wait');
      const res = mode === 'signup'
        ? await supabaseClient.auth.signUp({ email, password })
        : await supabaseClient.auth.signInWithPassword({ email, password });

      if (res.error) {
        setAuthMessage(res.error.message, 'err');
        return;
      }
      if (mode === 'signup' && !res.data.session) {
        setAuthMessage('Đã tạo tài khoản! Vui lòng kiểm tra email để xác nhận rồi đăng nhập lại.', 'ok');
        return;
      }
      currentUser = res.data.user;
      renderHeaderAuth();
      await refreshSubscription();
      openUpgradeModal(selectedCheckoutPlan);
    }

    async function initAuth() {
      renderHeaderAuth();
      renderPlanBadge();
      if (!supabaseClient) return;

      const { data } = await supabaseClient.auth.getSession();
      currentUser = data?.session?.user || null;
      renderHeaderAuth();
      await refreshSubscription();

      // Resume checkout modal automatically right after Google OAuth redirect
      if (currentUser) {
        try {
          const pendingPlan = sessionStorage.getItem(PENDING_PLAN_KEY);
          if (pendingPlan) {
            sessionStorage.removeItem(PENDING_PLAN_KEY);
            openUpgradeModal(pendingPlan);
          }
        } catch (_) {}
      }

      supabaseClient.auth.onAuthStateChange(async (_event, session) => {
        currentUser = session?.user || null;
        renderHeaderAuth();
        await refreshSubscription();
      });
    }

    // Wire events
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
      btn.addEventListener('click', () => openUpgradeModal(btn.dataset.openUpgrade || 'MAX', false));
    });
    headerLoginBtn.addEventListener('click', () => openUpgradeModal('MAX', true));
    headerLogoutBtn.addEventListener('click', async () => {
      if (!supabaseClient) return;
      await supabaseClient.auth.signOut();
      currentUser = null;
      renderHeaderAuth();
      await refreshSubscription();
    });

    planBtns.forEach((btn) => {
      btn.addEventListener('click', () => createOrderAndShowQr(btn.dataset.selectPlan));
    });
    modalCloseBtn.addEventListener('click', closeUpgradeModal);
    if (successStartBtn) successStartBtn.addEventListener('click', closeUpgradeModal);
    modal.addEventListener('click', (e) => { if (e.target === modal) closeUpgradeModal(); });
    document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !modal.hidden) closeUpgradeModal(); });

    copyStkBtn.addEventListener('click', () => flashCopy(copyStkBtn, PAYMENT.accountNo));
    copyMemoBtn.addEventListener('click', () => flashCopy(copyMemoBtn, qrMemoEl.textContent));
    checkNowBtn.addEventListener('click', checkOrderStatusOnce);

    googleLoginBtn.addEventListener('click', handleGoogleLogin);
    emailLoginBtn.addEventListener('click', () => handleEmailAuth('login'));
    emailSignupBtn.addEventListener('click', () => handleEmailAuth('signup'));

    initAuth();
  });
})(typeof window !== 'undefined' ? window : globalThis);
