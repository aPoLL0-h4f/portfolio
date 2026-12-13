(() => {
  'use strict';

  /* ---------- Interactive Before / After Spreadsheet Demo ---------- */
  const rawRows = [
    { client: '  acme corp ', date: '12/04/26', phone: '0912.345 678', rev: '$1,250 USD', status: 'paid', bad: [true, true, true, true, true] },
    { client: 'ACME CORP', date: '2026.04.12', phone: '+84 912345678', rev: '1250', status: 'PAID (DUP)', bad: [true, true, false, true, true] },
    { client: 'nova retail', date: 'Apr 15 2026', phone: '84-905-882-119', rev: 'USD 3,400', status: 'Pending ', bad: [true, true, true, true, false] },
    { client: 'BluePeak LLC', date: '18-04-2026', phone: '(098) 765-4321', rev: '$890.00', status: 'paid', bad: [false, true, true, false, true] }
  ];

  const cleanRows = [
    { client: 'Acme Corp', date: '2026-04-12', phone: '+84 912 345 678', rev: '$1,250.00', status: 'Paid' },
    { client: 'Nova Retail', date: '2026-04-15', phone: '+84 905 882 119', rev: '$3,400.00', status: 'Pending' },
    { client: 'BluePeak LLC', date: '2026-04-18', phone: '+84 987 654 321', rev: '$890.00', status: 'Paid' },
    { client: 'TOTAL (Paid)', date: '—', phone: '2 orders', rev: '$2,140.00', status: 'Verified', isSummary: true }
  ];

  const tbody = document.getElementById('demo-tbody');
  const badge = document.getElementById('demo-badge');
  const formula = document.getElementById('demo-formula');
  const tabRaw = document.getElementById('tab-raw');
  const tabClean = document.getElementById('tab-clean');

  function renderDemo(mode) {
    if (!tbody) return;
    tbody.innerHTML = '';

    if (mode === 'raw') {
      tabRaw.setAttribute('aria-selected', 'true');
      tabClean.setAttribute('aria-selected', 'false');
      badge.className = 'demo-badge is-raw';
      badge.textContent = '1 duplicate · 4 mixed date formats · text currencies';
      formula.textContent = '#VALUE! (formulas fail on text)';

      rawRows.forEach((r) => {
        const tr = document.createElement('tr');
        const vals = [r.client, r.date, r.phone, r.rev, r.status];
        vals.forEach((val, idx) => {
          const td = document.createElement('td');
          td.textContent = val;
          if (r.bad[idx]) td.className = idx === 4 && val.includes('DUP') ? 'cell-bad' : 'cell-warn';
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
    } else {
      tabRaw.setAttribute('aria-selected', 'false');
      tabClean.setAttribute('aria-selected', 'true');
      badge.className = 'demo-badge is-clean';
      badge.textContent = '0 duplicates · ISO dates · Live SUMIF';
      formula.textContent = '=SUMIF(E2:E4,"Paid",D2:D4)';

      cleanRows.forEach((r) => {
        const tr = document.createElement('tr');
        if (r.isSummary) {
          tr.style.background = 'rgba(22, 163, 74, 0.08)';
          tr.style.fontWeight = '600';
        }
        [r.client, r.date, r.phone, r.rev, r.status].forEach((val, idx) => {
          const td = document.createElement('td');
          td.textContent = val;
          if (idx === 4 && (val === 'Paid' || val === 'Verified')) td.className = 'cell-good';
          if (r.isSummary && idx === 3) td.className = 'cell-good';
          tr.appendChild(td);
        });
        tbody.appendChild(tr);
      });
    }
  }

  if (tabRaw && tabClean) {
    tabRaw.addEventListener('click', () => renderDemo('raw'));
    tabClean.addEventListener('click', () => renderDemo('clean'));
    renderDemo('clean');
  }

  /* ---------- Mobile Nav Toggle ---------- */
  const menuToggle = document.getElementById('menu-toggle');
  const primaryNav = document.getElementById('primary-nav');

  if (menuToggle && primaryNav) {
    menuToggle.addEventListener('click', () => {
      const open = primaryNav.classList.toggle('is-open');
      menuToggle.setAttribute('aria-expanded', String(open));
    });

    primaryNav.querySelectorAll('a').forEach((link) => {
      link.addEventListener('click', () => {
        primaryNav.classList.remove('is-open');
        menuToggle.setAttribute('aria-expanded', 'false');
      });
    });
  }

  /* ---------- Lightbox Modal ---------- */
  const lightbox = document.getElementById('lightbox');
  const lightboxImg = document.getElementById('lightbox-img');
  const lightboxCaption = document.getElementById('lightbox-caption');
  const lightboxClose = document.getElementById('lightbox-close');
  let lastTrigger = null;

  function openLightbox(src, caption, trigger) {
    if (!lightbox || !lightboxImg || !lightboxCaption) return;
    lastTrigger = trigger;
    lightboxImg.src = src;
    lightboxImg.alt = caption;
    lightboxCaption.textContent = caption;
    lightbox.classList.add('is-open');
    lightbox.setAttribute('aria-hidden', 'false');
    lightboxClose.focus();
  }

  function closeLightbox() {
    if (!lightbox) return;
    lightbox.classList.remove('is-open');
    lightbox.setAttribute('aria-hidden', 'true');
    if (lastTrigger) lastTrigger.focus();
  }

  document.querySelectorAll('[data-lightbox-src]').forEach((btn) => {
    btn.addEventListener('click', () => {
      openLightbox(
        btn.getAttribute('data-lightbox-src'),
        btn.getAttribute('data-lightbox-caption') || 'Portfolio preview',
        btn
      );
    });
  });

  if (lightboxClose && lightbox) {
    lightboxClose.addEventListener('click', closeLightbox);
    lightbox.addEventListener('click', (e) => {
      if (e.target === lightbox) closeLightbox();
    });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && lightbox.classList.contains('is-open')) {
        closeLightbox();
      }
    });
  }

  /* ---------- Copy Email Button ---------- */
  const copyBtn = document.getElementById('copy-email-btn');
  const copyStatus = document.getElementById('copy-status');

  if (copyBtn && copyStatus) {
    copyBtn.addEventListener('click', async () => {
      const email = copyBtn.getAttribute('data-email') || 'hoanglou1204@gmail.com';
      try {
        await navigator.clipboard.writeText(email);
        copyStatus.textContent = `Copied ${email} to clipboard.`;
      } catch {
        copyStatus.textContent = `Email: ${email}`;
      }
    });
  }

  /* ---------- Subtle Scroll Reveal (Respects Reduced Motion) ---------- */
  const reveals = document.querySelectorAll('.reveal');
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  if (reducedMotion || !('IntersectionObserver' in window)) {
    reveals.forEach((el) => el.classList.add('is-visible'));
  } else {
    const observer = new IntersectionObserver(
      (entries) => {
        entries.forEach((entry) => {
          if (entry.isIntersecting) {
            entry.target.classList.add('is-visible');
            observer.unobserve(entry.target);
          }
        });
      },
      { threshold: 0.12 }
    );
    reveals.forEach((el) => observer.observe(el));
  }
})();
