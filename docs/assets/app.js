const LOCAL_OVERLAY_KEY = 'GH_PAGES_COMPANY_OVERLAY_V1';

let archive = { companies: [] };
let overlay = { companies: {} }; // Browser-local edits on PC/Mobile before exporting to manual_updates.json
let selectedCompanyId = null;
let selectedSnapshotIdx = 0;
let activeTab = 'dashboard';
let activeFilter = 'ALL';
let chartAxisMode = 'dual';

function esc(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function fmtNum(n) {
  if (n === null || n === undefined || Number.isNaN(Number(n))) return '-';
  return Number(n).toLocaleString('ko-KR');
}

function loadLocalOverlay() {
  try {
    const raw = localStorage.getItem(LOCAL_OVERLAY_KEY);
    if (raw) overlay = JSON.parse(raw);
  } catch (_) {
    overlay = { companies: {} };
  }
}

function saveLocalOverlay() {
  localStorage.setItem(LOCAL_OVERLAY_KEY, JSON.stringify(overlay));
}

function applyOverlayToArchive() {
  for (const comp of archive.companies) {
    const ov = overlay.companies?.[comp.id];
    if (!ov) continue;
    if (ov.stance) comp.stance = ov.stance;
    if (ov.sector) comp.sector = ov.sector;
    if (ov.currentPrice) comp.currentPrice = ov.currentPrice;
    if (Array.isArray(ov.extraFollowUps) && ov.extraFollowUps.length) {
      const existingIds = new Set((comp.followUps || []).map(f => f.id));
      for (const f of ov.extraFollowUps) {
        if (!existingIds.has(f.id)) comp.followUps.unshift(f);
      }
    }
    if (ov.riskStates) {
      for (const snap of comp.snapshots) {
        for (const r of (snap.risks || [])) {
          const key = `${snap.date}::${r.content}`;
          if (ov.riskStates[key]) {
            r.checked = !!ov.riskStates[key].checked;
            r.note = ov.riskStates[key].note || '';
          }
        }
      }
    }
  }
}

function ensureOverlayEntry(compId) {
  if (!overlay.companies) overlay.companies = {};
  if (!overlay.companies[compId]) {
    overlay.companies[compId] = { riskStates: {}, extraFollowUps: [] };
  }
  return overlay.companies[compId];
}

async function initApp() {
  const savedTheme = localStorage.getItem('CA_GH_THEME');
  if (savedTheme === 'dark') {
    document.documentElement.setAttribute('data-theme', 'dark');
    document.getElementById('themeBtn').textContent = '☀️ 라이트';
  }

  const savedCollapsed = localStorage.getItem('CA_GH_SIDEBAR_COLLAPSED');
  if (savedCollapsed === '1' || (savedCollapsed === null && window.innerWidth <= 920)) {
    toggleSidebar(true);
  }

  loadLocalOverlay();

  try {
    const res = await fetch('./data/archive.json', { cache: 'no-store' });
    if (res.ok) {
      archive = await res.json();
    } else if (window.__COMPANY_ARCHIVE_DATA__) {
      archive = window.__COMPANY_ARCHIVE_DATA__;
    }
  } catch (_) {
    if (window.__COMPANY_ARCHIVE_DATA__) {
      archive = window.__COMPANY_ARCHIVE_DATA__;
    }
  }

  applyOverlayToArchive();

  const genDate = archive.generatedAt ? archive.generatedAt.slice(0, 10) : '-';
  document.getElementById('archiveMetaSub').textContent =
    `최근 빌드: ${genDate} · 누적 브리핑 ${archive.totalBriefings || 0}건`;
  document.getElementById('briefingCountLabel').textContent = `브리핑 ${archive.totalBriefings || 0}건`;

  // Deep link hash support: #039440
  const hashId = decodeURIComponent(location.hash.replace(/^#\/?/, '')).trim();
  if (hashId && archive.companies.some(c => c.id === hashId || c.ticker === hashId)) {
    const target = archive.companies.find(c => c.id === hashId || c.ticker === hashId);
    selectedCompanyId = target.id;
  } else {
    selectedCompanyId = archive.companies[0]?.id || null;
  }

  window.addEventListener('hashchange', () => {
    const hid = decodeURIComponent(location.hash.replace(/^#\/?/, '')).trim();
    const target = archive.companies.find(c => c.id === hid || c.ticker === hid);
    if (target && target.id !== selectedCompanyId) {
      selectedCompanyId = target.id;
      selectedSnapshotIdx = 0;
      renderAll();
    }
  });

  renderAll();
}

function toggleSidebar(forceCollapse) {
  const shell = document.getElementById('appShell');
  const btn = document.getElementById('sidebarToggleBtn');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (!shell) return;
  const nextCollapsed = typeof forceCollapse === 'boolean'
    ? forceCollapse
    : !shell.classList.contains('sidebar-collapsed');
  shell.classList.toggle('sidebar-collapsed', nextCollapsed);
  if (btn) {
    btn.textContent = nextCollapsed ? '☰ 종목 목록' : '◀ 메뉴 숨김';
  }
  if (backdrop) {
    backdrop.classList.toggle('show', !nextCollapsed && window.innerWidth <= 920);
  }
  localStorage.setItem('CA_GH_SIDEBAR_COLLAPSED', nextCollapsed ? '1' : '0');
}

window.addEventListener('keydown', e => {
  if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'b') {
    e.preventDefault();
    toggleSidebar();
  }
});

window.addEventListener('resize', () => {
  const shell = document.getElementById('appShell');
  const backdrop = document.getElementById('sidebarBackdrop');
  if (shell && backdrop) {
    backdrop.classList.toggle('show', !shell.classList.contains('sidebar-collapsed') && window.innerWidth <= 920);
  }
});

function stanceClass(stance) {
  switch (stance) {
    case '긍정적': return 'stance-bull';
    case '보류': return 'stance-hold';
    case '주의': return 'stance-alert';
    default: return 'stance-watch';
  }
}

function setFilter(f) {
  activeFilter = f;
  document.querySelectorAll('#stanceFilters .filter-chip').forEach(el => {
    el.classList.toggle('active', el.dataset.filter === f);
  });
  renderSidebar();
}

function getCurrentCompany() {
  return archive.companies.find(c => c.id === selectedCompanyId) || archive.companies[0] || null;
}

function selectCompany(id) {
  selectedCompanyId = id;
  selectedSnapshotIdx = 0;
  history.replaceState(null, '', `#${encodeURIComponent(id)}`);
  if (window.innerWidth <= 920) {
    toggleSidebar(true);
  }
  renderAll();
}

function renderSidebar() {
  const q = (document.getElementById('searchInput')?.value || '').trim().toLowerCase();
  const listEl = document.getElementById('companyList');
  document.getElementById('companyCount').textContent = archive.companies.length;

  const filtered = archive.companies.filter(c => {
    if (activeFilter !== 'ALL' && c.stance !== activeFilter) return false;
    if (!q) return true;
    const latest = c.snapshots[0] || {};
    const hay = `${c.name} ${c.ticker} ${c.sector} ${(c.tags || []).join(' ')} ${latest.catalyst || ''}`.toLowerCase();
    return hay.includes(q);
  });

  if (!filtered.length) {
    listEl.innerHTML = `<div style="text-align:center; padding:22px 8px; font-size:12.5px; color:var(--text-3);">일치하는 기업이 없습니다.</div>`;
    return;
  }

  listEl.innerHTML = filtered.map(c => {
    const latest = c.snapshots[0] || {};
    const risks = latest.risks || [];
    const doneCnt = risks.filter(r => r.checked).length;
    const isActive = c.id === selectedCompanyId;
    return `
      <div class="company-item ${isActive ? 'active' : ''}" onclick="selectCompany('${esc(c.id)}')">
        <div class="ci-top">
          <div>
            <span class="ci-name">${esc(c.name)}</span>
            <span class="ci-code">${esc(c.ticker)}</span>
          </div>
          <span class="stance-pill ${stanceClass(c.stance)}">${esc(c.stance)}</span>
        </div>
        <div class="ci-catalyst">${esc(latest.catalyst || c.sector || '')}</div>
        <div class="ci-meta">
          <span>📅 ${esc(latest.date || '-')} · ${c.snapshots.length}회 분석</span>
          <span>점검 ${doneCnt}/${risks.length}</span>
        </div>
      </div>
    `;
  }).join('');
}

function renderGenericTable(tbl, highlightSignalCols = false) {
  if (!tbl || !tbl.headers?.length) return '';
  return `
    <div style="overflow-x:auto;">
      <table class="data-table">
        <thead>
          <tr>
            ${tbl.headers.map(h => `<th>${esc(h)}</th>`).join('')}
          </tr>
        </thead>
        <tbody>
          ${(tbl.rows || []).map(row => `
            <tr>
              ${row.map((cell, ci) => {
                let style = ci === 0 ? 'font-weight:700;' : '';
                if (highlightSignalCols && ci === 1) style += 'color:var(--emerald); font-weight:600;';
                if (highlightSignalCols && ci === 2) style += 'color:var(--rose); font-weight:600;';
                return `<td style="${style}">${esc(cell)}</td>`;
              }).join('')}
            </tr>
          `).join('')}
        </tbody>
      </table>
    </div>
  `;
}

function renderMain() {
  const container = document.getElementById('mainContent');
  const comp = getCurrentCompany();
  if (!comp) {
    container.innerHTML = `<div class="card"><p class="prose-p">briefings/ 폴더에 모닝 브리핑 .md 파일을 넣고 <code>npm run build</code>를 실행해 주세요.</p></div>`;
    return;
  }

  const snap = comp.snapshots[selectedSnapshotIdx] || comp.snapshots[0];
  const isUsd = (snap.valuation?.currency || comp.currency) === 'USD';
  const finUnitShort = /달러|USD/i.test(snap.financialsAnnual?.unit || '') ? '십억$' : '억';
  const fmtPrice = p => p ? (isUsd ? '$' + Number(p).toLocaleString('en-US', { maximumFractionDigits: 2 }) : fmtNum(p) + '원') : '미기재';
  const refPrice = snap.valuation?.refPrice || null;
  const curPrice = comp.currentPrice || refPrice || null;
  let returnPctStr = '-';
  let returnColor = 'var(--text)';
  if (refPrice && curPrice) {
    const diff = ((curPrice - refPrice) / refPrice) * 100;
    returnPctStr = (diff >= 0 ? '+' : '') + diff.toFixed(2) + '%';
    returnColor = diff > 0 ? 'var(--emerald)' : (diff < 0 ? 'var(--rose)' : 'var(--text)');
  }

  const annRows = snap.financialsAnnual?.rows || [];
  const latestFin = annRows.length ? annRows[annRows.length - 1] : null;
  const risks = snap.risks || [];
  const checkedCount = risks.filter(r => r.checked).length;

  const orderAmtRow = (snap.orderInfo?.rows || []).find(r => /금액/.test(r.key));
  const orderRatioRow = (snap.orderInfo?.rows || []).find(r => /매출\s*대비/.test(r.key));
  const kpiOrderMain = orderRatioRow
    ? '매출 ' + orderRatioRow.value
    : (snap.orderInfo?.approxRatio ? '매출 ' + snap.orderInfo.approxRatio : (snap.operations?.backlog || '-'));
  const kpiOrderSub = orderAmtRow
    ? orderAmtRow.value
    : (snap.orderInfo?.approxAmount ? '약 ' + snap.orderInfo.approxAmount : (snap.operations?.backlog ? '수주잔고 기준' : '공시/수주'));

  const bsRows = snap.financialsAnnual?.balanceSheetTable?.rows || [];
  const latestBs = bsRows.length ? bsRows[bsRows.length - 1] : null;
  const kpi4Label = snap.shareholders?.totalPct ? '최대주주 측 지분' : (latestBs ? `${latestBs[0]} 부채비율` : '최대주주 지분');
  const kpi4Val = snap.shareholders?.totalPct
    ? snap.shareholders.totalPct + '%'
    : (latestBs ? latestBs[latestBs.length - 1] : '-');
  const kpi4Sub = snap.shareholders?.items?.[0]
    ? `${snap.shareholders.items[0].name} ${snap.shareholders.items[0].pct}%`
    : (latestBs ? `자본 ${latestBs[3] || '-'}억` : '지분/재무');

  const dateCounts = {};
  for (const s of comp.snapshots) dateCounts[s.date] = (dateCounts[s.date] || 0) + 1;

  container.innerHTML = `
    <section class="hero-card">
      <div class="hero-top">
        <div style="flex:1; min-width:260px;">
          <div class="hero-title-row">
            <h1 class="hero-name">${esc(comp.name)}</h1>
            <span class="hero-ticker">${esc(comp.ticker)}</span>
            <span class="badge">${esc(comp.sector || '기업 분석')}</span>
            <select onchange="updateStance(this.value)" style="width:118px; font-size:12px; padding:4px 8px; font-weight:700;">
              ${['관찰 중', '긍정적', '보류', '주의'].map(st => `<option value="${st}" ${comp.stance === st ? 'selected' : ''}>${st}</option>`).join('')}
            </select>
          </div>
          ${snap.catalyst ? `<div class="hero-catalyst"><strong>⚡ 선정 촉매:</strong> ${esc(snap.catalyst)}</div>` : ''}
          ${snap.marketSummary ? `<div class="market-context-banner"><strong>🌐 당일 핵심 요약 (${esc(snap.date)}):</strong> ${esc(snap.marketSummary)}</div>` : ''}
          <div class="hero-meta-bar">
            <span>📅 <strong>기준일:</strong> ${esc(snap.date)}</span>
            ${snap.dataBasis ? `<span>📚 <strong>자료 기준:</strong> ${esc(snap.dataBasis)}</span>` : ''}
            ${snap.sourceFile ? `<span>📄 <strong>원본:</strong> ${esc(snap.sourceFile)}</span>` : ''}
          </div>
        </div>

        <div style="background:var(--surface-3); border:1px solid var(--border); border-radius:11px; padding:12px 14px; min-width:240px;">
          <div style="font-size:11.5px; color:var(--text-3); font-weight:700; margin-bottom:5px;">💹 기준일 대비 수익률 계산</div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; align-items:center;">
            <div>
              <div style="font-size:11px; color:var(--text-3);">문서 기준가</div>
              <div style="font-size:14.5px; font-weight:800;">${fmtPrice(refPrice)}</div>
            </div>
            <div>
              <div style="font-size:11px; color:var(--text-3);">현재가 입력 (${isUsd ? '$' : '원'})</div>
              <input type="number" step="${isUsd ? '0.01' : '1'}" value="${curPrice || ''}" onchange="updatePrice(this.value)" style="padding:4px 7px; font-weight:700; font-size:13px;" />
            </div>
          </div>
          <div style="display:flex; justify-content:space-between; margin-top:8px; padding-top:6px; border-top:1px dashed var(--border); font-size:12px;">
            <span>등락률</span>
            <strong style="color:${returnColor}; font-size:14px;">${returnPctStr}</strong>
          </div>
        </div>
      </div>
    </section>

    <section class="kpi-grid">
      <div class="kpi-card">
        <div class="kpi-label">${latestFin ? `${esc(latestFin.year)} 매출액` : '연간 매출'}</div>
        <div class="kpi-val">${latestFin ? fmtNum(latestFin.revenue) + finUnitShort : '-'}</div>
        <div class="kpi-sub">${latestFin ? `영업이익 ${fmtNum(latestFin.opProfit)}${finUnitShort}` : '-'}</div>
      </div>
      <div class="kpi-card emerald">
        <div class="kpi-label">${latestFin ? `${esc(latestFin.year)} 영업이익률` : '영업이익률'}</div>
        <div class="kpi-val">${latestFin && latestFin.opMargin !== null ? latestFin.opMargin + '%' : '-'}</div>
        <div class="kpi-sub">${snap.financialsAnnual?.avgMargin ? `5년 평균 ${esc(snap.financialsAnnual.avgMargin)}` : `순이익 ${latestFin ? fmtNum(latestFin.netIncome) + finUnitShort : '-'}`}</div>
      </div>
      <div class="kpi-card amber">
        <div class="kpi-label">신규 수주 / 잔고</div>
        <div class="kpi-val">${esc(kpiOrderMain)}</div>
        <div class="kpi-sub">${esc(kpiOrderSub)}</div>
      </div>
      <div class="kpi-card violet">
        <div class="kpi-label">${esc(kpi4Label)}</div>
        <div class="kpi-val">${esc(kpi4Val)}</div>
        <div class="kpi-sub">${esc(kpi4Sub)}</div>
      </div>
      <div class="kpi-card rose">
        <div class="kpi-label">리스크 체크리스트</div>
        <div class="kpi-val">${checkedCount} / ${risks.length}</div>
        <div class="kpi-sub">${risks.length ? Math.round((checkedCount / risks.length) * 100) + '% 완료' : '-'}</div>
      </div>
      <div class="kpi-card">
        <div class="kpi-label">타임라인 로그</div>
        <div class="kpi-val">${(comp.followUps || []).length}건</div>
        <div class="kpi-sub">스냅샷 ${comp.snapshots.length}건</div>
      </div>
    </section>

    <div class="toolbar-bar">
      <div class="nav-tabs">
        <button class="nav-tab ${activeTab === 'dashboard' ? 'active' : ''}" onclick="switchTab('dashboard')">📌 종합 분석</button>
        <button class="nav-tab ${activeTab === 'financials' ? 'active' : ''}" onclick="switchTab('financials')">📊 재무·수주</button>
        <button class="nav-tab ${activeTab === 'checklist' ? 'active' : ''}" onclick="switchTab('checklist')">✅ 체크리스트 (${checkedCount}/${risks.length})</button>
        <button class="nav-tab ${activeTab === 'timeline' ? 'active' : ''}" onclick="switchTab('timeline')">🕒 업데이트 노트 (${(comp.followUps || []).length})</button>
        <button class="nav-tab ${activeTab === 'raw' ? 'active' : ''}" onclick="switchTab('raw')">📄 원문</button>
      </div>
      <div style="display:flex; align-items:center; gap:6px;">
        <span style="font-size:12px; color:var(--text-3);">브리핑 버전:</span>
        <select onchange="changeSnapshot(this.value)" style="width:auto; max-width:260px; font-size:12px; padding:4px 8px; font-weight:700;">
          ${comp.snapshots.map((s, idx) => {
            const label = dateCounts[s.date] > 1 && s.sourceLabel ? `${s.date} (${s.sourceLabel})` : s.date;
            return `<option value="${idx}" ${idx === selectedSnapshotIdx ? 'selected' : ''}>${esc(label)}</option>`;
          }).join('')}
        </select>
      </div>
    </div>

    <div>${renderTab(comp, snap)}</div>
  `;

  if (activeTab === 'dashboard' || activeTab === 'financials') {
    renderAnnualChart(snap);
  }
}

function switchTab(t) {
  activeTab = t;
  renderMain();
}

function changeSnapshot(idx) {
  selectedSnapshotIdx = Number(idx);
  renderMain();
}

function renderTab(comp, snap) {
  const palette = ['#2563eb', '#059669', '#d97706', '#7c3aed', '#e11d48'];

  if (activeTab === 'dashboard') {
    const pm = snap.overview?.productMix || [];
    const keyBullets = snap.overview?.keyBullets || [];
    const productTable = snap.overview?.productTable || null;
    const opsItems = snap.operations?.items || [];
    const invPts = snap.investmentPoints?.points || [];
    const invAssump = snap.investmentPoints?.assumptions || [];
    const vc = snap.industry?.valueChain || [];
    const indParas = snap.industry?.paragraphs || [];
    const sh = snap.shareholders?.items || [];
    const hasScenarios = !!(snap.scenarios?.bull || snap.scenarios?.base || snap.scenarios?.bear);

    return `
      ${snap.verdict ? `
        <div class="verdict-box" style="margin-bottom:16px;">
          <div class="verdict-title">🧭 종합 판단</div>
          <div>${esc(snap.verdict)}</div>
        </div>
      ` : ''}

      ${snap.summaryTable ? `
        <div class="card" style="margin-bottom:16px;">
          <div class="card-header">
            <div class="card-title">📋 기업 요약 및 투자 개요</div>
            <span class="badge">Executive Summary</span>
          </div>
          ${renderGenericTable(snap.summaryTable)}
        </div>
      ` : ''}

      <div class="grid-2" style="margin-bottom:16px;">
        <div class="card">
          <div class="card-header">
            <div class="card-title">🏢 사업 모델 & 산업·경쟁 구도</div>
          </div>
          ${(snap.overview?.paragraphs || []).map(p => `<p class="prose-p">${esc(p)}</p>`).join('')}
          ${keyBullets.length ? `
            <ul class="prose-list" style="margin:8px 0 10px;">
              ${keyBullets.map(b => `<li><strong>${esc(b.key)}:</strong> ${esc(b.value)}</li>`).join('')}
            </ul>
          ` : ''}
          ${snap.overview?.essence ? `<div style="background:var(--surface-2); border-left:3px solid var(--primary); padding:8px 11px; border-radius:6px; font-size:12.8px; margin:9px 0;"><strong>핵심 본질·차별화:</strong> ${esc(snap.overview.essence)}</div>` : ''}
          ${vc.length ? `
            <div style="margin-top:10px;">
              <div style="font-size:12px; font-weight:800; color:var(--text-2); margin-bottom:4px;">🔗 밸류체인 흐름</div>
              <div class="vc-flow">
                ${vc.map((s, i) => `<span class="vc-step ${/CCSS|설비|발주|PECVD|장비/.test(s) ? 'highlight' : ''}">${esc(s)}</span>${i < vc.length - 1 ? '<span>→</span>' : ''}`).join('')}
              </div>
            </div>
          ` : ''}
          ${indParas.map(p => `<p class="prose-p" style="margin-top:6px;">${esc(p)}</p>`).join('')}
          ${(snap.industry?.drivers || snap.industry?.constraints) ? `
            <div class="grid-equal" style="margin-top:10px; gap:10px;">
              <div style="background:var(--emerald-soft); border:1px solid var(--emerald-border); padding:9px 11px; border-radius:8px; font-size:12.4px;">
                <strong style="color:var(--emerald);">🚀 성장 동인:</strong><br/>${esc(snap.industry.drivers || '-')}
              </div>
              <div style="background:var(--amber-soft); border:1px solid var(--amber-border); padding:9px 11px; border-radius:8px; font-size:12.4px;">
                <strong style="color:var(--amber);">⚠️ 제약 요인:</strong><br/>${esc(snap.industry.constraints || '-')}
              </div>
            </div>
          ` : ''}
        </div>

        <div class="card" style="display:flex; flex-direction:column; gap:14px;">
          ${pm.length ? `
            <div>
              <div class="card-header" style="margin-bottom:8px;">
                <div class="card-title">🧩 매출 제품 구성</div>
              </div>
              <div class="share-bar">
                ${pm.map((it, i) => `<div class="share-seg" style="width:${it.sharePct || (100 / pm.length)}%; background:${palette[i % palette.length]};"></div>`).join('')}
              </div>
              ${pm.map((it, i) => `
                <div style="display:flex; justify-content:space-between; font-size:12.6px; margin-top:4px;">
                  <span><strong style="color:${palette[i % palette.length]};">●</strong> <strong>${esc(it.name)}</strong></span>
                  <span>${it.amountEok ? fmtNum(it.amountEok) + '억원' : ''} ${it.sharePct ? `(${it.sharePct}%)` : ''}</span>
                </div>
              `).join('')}
            </div>
          ` : ''}

          ${(snap.orderInfo?.rows?.length) ? `
            <div style="${pm.length ? 'border-top:1px solid var(--border); padding-top:10px;' : ''}">
              <div style="font-size:13.2px; font-weight:800; margin-bottom:6px;">📑 신규 수주·촉매 요약</div>
              <table class="data-table">
                <tbody>
                  ${snap.orderInfo.rows.map(r => `<tr><th>${esc(r.key)}</th><td class="num"><strong>${esc(r.value)}</strong></td></tr>`).join('')}
                </tbody>
              </table>
              ${(snap.orderInfo.notes?.length) ? `<p class="prose-p" style="margin-top:8px; font-size:12.2px;">💡 ${esc(snap.orderInfo.notes[0])}</p>` : ''}
            </div>
          ` : `
            <div>
              <div class="card-header" style="margin-bottom:8px;">
                <div class="card-title">⚡ 핵심 촉매 & 공시·투자 포인트</div>
              </div>
              ${snap.catalyst ? `<p class="prose-p"><strong>신규 촉매:</strong> ${esc(snap.catalyst)}</p>` : ''}
              ${(snap.orderInfo?.notes?.length) ? `<ul class="prose-list" style="margin-bottom:8px;">${snap.orderInfo.notes.map(nt => `<li>${esc(nt)}</li>`).join('')}</ul>` : ''}
              ${invPts.length ? `<ul class="prose-list">${invPts.map(pt => `<li>${esc(pt)}</li>`).join('')}</ul>` : ''}
            </div>
          `}

          ${opsItems.length ? `
            <div style="border-top:1px solid var(--border); padding-top:10px;">
              <div style="font-size:13.2px; font-weight:800; margin-bottom:6px;">🏭 생산·공급망·수주잔고</div>
              <ul class="prose-list">
                ${opsItems.map(op => `<li><strong>${esc(op.key)}:</strong> ${esc(op.value)}</li>`).join('')}
              </ul>
            </div>
          ` : ''}
        </div>
      </div>

      ${productTable ? `
        <div class="card" style="margin-bottom:16px;">
          <div class="card-header">
            <div class="card-title">🛠️ 주요 제품·서비스 포트폴리오 및 수익 모델</div>
          </div>
          ${renderGenericTable(productTable)}
        </div>
      ` : ''}

      <div class="card" style="margin-bottom:16px;">
        <div class="card-header">
          <div class="card-title">📈 연결 실적 추이 <span class="badge">이중축 차트</span></div>
          <button class="btn-sm" onclick="toggleChartAxis()">${chartAxisMode === 'dual' ? '단일 축으로 전환' : '이중축(이익 확대) 전환'}</button>
        </div>
        <div class="chart-wrap" id="annualChartContainer"></div>
        ${snap.financialsAnnual?.note ? `<p class="prose-p" style="margin-top:8px; margin-bottom:0;">💡 ${esc(snap.financialsAnnual.note)}</p>` : ''}
      </div>

      ${(invPts.length && snap.orderInfo?.rows?.length) || invAssump.length ? `
        <div class="card" style="margin-bottom:16px;">
          <div class="card-header"><div class="card-title">🎯 핵심 투자 포인트 및 전제 가정</div></div>
          <div class="${invAssump.length ? 'grid-equal' : ''}">
            ${invPts.length ? `
              <div>
                <div style="font-size:13px; font-weight:800; color:var(--emerald); margin-bottom:6px;">✅ 긍정 요인 / 투자 포인트</div>
                <ul class="prose-list">${invPts.map(p => `<li>${esc(p)}</li>`).join('')}</ul>
              </div>
            ` : ''}
            ${invAssump.length ? `
              <div>
                <div style="font-size:13px; font-weight:800; color:var(--primary); margin-bottom:6px;">📌 핵심 가정 (지속 점검 조건)</div>
                <ul class="prose-list">${invAssump.map(a => `<li>${esc(a)}</li>`).join('')}</ul>
              </div>
            ` : ''}
          </div>
        </div>
      ` : ''}

      ${hasScenarios ? `
        <div class="card" style="margin-bottom:16px;">
          <div class="card-header"><div class="card-title">🔭 전망 시나리오 및 주요 상·하방 변수</div></div>
          <div class="grid-3">
            <div class="scenario-card bull"><div class="sc-title">🟢 긍정 시나리오 / 상승 변수</div><div class="sc-body">${esc(snap.scenarios?.bull || '-')}</div></div>
            <div class="scenario-card base"><div class="sc-title">🔵 기준 시나리오 / 전망 원칙</div><div class="sc-body">${esc(snap.scenarios?.base || '-')}</div></div>
            <div class="scenario-card bear"><div class="sc-title">🔴 부정 시나리오 / 하락 변수</div><div class="sc-body">${esc(snap.scenarios?.bear || '-')}</div></div>
          </div>
        </div>
      ` : ''}

      ${snap.observationTable ? `
        <div class="card" style="margin-bottom:16px;">
          <div class="card-header">
            <div class="card-title">🚦 핵심 관찰 지표 (긍정 vs 경계 신호)</div>
          </div>
          ${renderGenericTable(snap.observationTable, true)}
        </div>
      ` : ''}

      ${(snap.extraSubsections || []).map(ex => `
        <div class="card" style="margin-bottom:16px;">
          <div class="card-header"><div class="card-title">📌 ${esc(ex.title)}</div></div>
          ${(ex.lines || []).map(l => `<p class="prose-p">${esc(l)}</p>`).join('')}
          ${(ex.tables || []).map(tb => renderGenericTable(tb)).join('')}
        </div>
      `).join('')}

      <div class="grid-equal">
        <div class="card">
          <div class="card-header"><div class="card-title">⚖️ 밸류에이션 체크포인트</div></div>
          ${snap.valuation?.notes ? `<p class="prose-p">${esc(snap.valuation.notes)}</p>` : ''}
          ${(snap.valuation?.checkMetrics?.length) ? `<ul class="prose-list">${snap.valuation.checkMetrics.map(m => `<li>${esc(m)}</li>`).join('')}</ul>` : ''}
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">👥 주주 구성 & 원문 출처</div></div>
          ${sh.length ? `
            <div class="share-bar">${sh.map((s, i) => `<div class="share-seg" style="width:${s.pct}%; background:${palette[i % palette.length]};"></div>`).join('')}</div>
            <div style="display:flex; flex-wrap:wrap; gap:8px; font-size:12px; margin-bottom:10px;">
              ${sh.map((s, i) => `<span><strong style="color:${palette[i % palette.length]};">●</strong> ${esc(s.name)} <strong>${s.pct}%</strong></span>`).join('')}
              ${snap.shareholders?.totalPct ? `<span>(특수관계인 합계 ${snap.shareholders.totalPct}%)</span>` : ''}
            </div>
          ` : ''}
          ${snap.shareholders?.text ? `<p class="prose-p">${esc(snap.shareholders.text)}</p>` : ''}
          ${(snap.sources?.length) ? `
            <div style="border-top:1px solid var(--border); padding-top:8px; margin-top:8px;">
              <div style="font-size:12px; font-weight:800; margin-bottom:5px; color:var(--text-2);">🔗 참고 공시·출처 링크</div>
              <ul class="prose-list">
                ${snap.sources.map(s => `<li><a href="${esc(s.url)}" target="_blank" rel="noopener" style="color:var(--primary); text-decoration:none; font-weight:600;">${esc(s.title)} ↗</a></li>`).join('')}
              </ul>
            </div>
          ` : ''}
        </div>
      </div>
    `;
  }

  if (activeTab === 'financials') {
    const ann = snap.financialsAnnual?.rows || [];
    const finUnitLabel = snap.financialsAnnual?.unit || '억원';
    const bsTbl = snap.financialsAnnual?.balanceSheetTable || null;
    const q = snap.financialsQuarterly || {};
    return `
      <div class="card" style="margin-bottom:16px;">
        <div class="card-header">
          <div class="card-title">📊 연결 손익 추이 (단위: ${esc(finUnitLabel)})</div>
          <button class="btn-sm" onclick="toggleChartAxis()">${chartAxisMode === 'dual' ? '단일 축 전환' : '이중축 전환'}</button>
        </div>
        <div class="chart-wrap" id="annualChartContainer" style="margin-bottom:14px;"></div>
        <div style="overflow-x:auto;">
          <table class="data-table">
            <thead>
              <tr><th>회계연도</th><th class="num">매출액</th><th class="num">영업이익</th><th class="num">순이익</th><th class="num">영업이익률</th></tr>
            </thead>
            <tbody>
              ${ann.map(r => `
                <tr>
                  <td><strong>${esc(r.year)}</strong> ${r.isYtd ? '<span class="badge" style="font-size:10px;">누적</span>' : ''}</td>
                  <td class="num">${fmtNum(r.revenue)}</td>
                  <td class="num" style="color:${(r.opProfit ?? 0) < 0 ? 'var(--rose)' : 'inherit'};"><strong>${fmtNum(r.opProfit)}</strong></td>
                  <td class="num" style="color:${(r.netIncome ?? 0) < 0 ? 'var(--rose)' : 'inherit'};">${fmtNum(r.netIncome)}</td>
                  <td class="num">${r.opMargin ?? '-'}%</td>
                </tr>
              `).join('')}
            </tbody>
          </table>
        </div>
        ${snap.financialsAnnual?.avgMargin ? `<p class="prose-p" style="margin-top:8px;">📌 <strong>5개년 단순 평균 영업이익률:</strong> ${esc(snap.financialsAnnual.avgMargin)}</p>` : ''}
        ${snap.financialsAnnual?.balanceSheet ? `<p class="prose-p" style="margin-top:8px; margin-bottom:0;">🏦 ${esc(snap.financialsAnnual.balanceSheet)}</p>` : ''}
      </div>

      ${bsTbl ? `
        <div class="card" style="margin-bottom:16px;">
          <div class="card-header"><div class="card-title">🏦 5개년 재무 안정성 추이 (자산·부채·자본)</div></div>
          ${renderGenericTable(bsTbl)}
        </div>
      ` : ''}

      <div class="grid-equal">
        <div class="card">
          <div class="card-header"><div class="card-title">📅 최근 분기·누적 실적 상세</div></div>
          ${q.table ? `<div style="margin-bottom:12px;">${renderGenericTable(q.table)}</div>` : ''}
          ${q.quarterTitle ? `<div style="font-weight:800; font-size:13px; margin-bottom:5px; color:var(--primary);">${esc(q.quarterTitle)}</div>` : ''}
          ${(q.quarterItems?.length) ? `<ul class="prose-list" style="margin-bottom:10px;">${q.quarterItems.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
          ${q.cumTitle ? `<div style="font-weight:800; font-size:13px; margin-bottom:5px;">${esc(q.cumTitle)}</div>` : ''}
          ${(q.cumItems?.length) ? `<ul class="prose-list" style="margin-bottom:10px;">${q.cumItems.map(i => `<li>${esc(i)}</li>`).join('')}</ul>` : ''}
          ${(q.paragraphs || []).filter(p => p !== q.coreTakeaway).map(p => `<p class="prose-p">${esc(p)}</p>`).join('')}
          ${q.coreTakeaway ? `<div style="background:var(--amber-soft); border:1px solid var(--amber-border); padding:9px 11px; border-radius:8px; font-size:12.6px;"><strong>핵심 해석:</strong> ${esc(q.coreTakeaway)}</div>` : ''}
        </div>
        <div class="card">
          <div class="card-header"><div class="card-title">📑 신규 수주·계약 및 운영 현황</div></div>
          ${(snap.orderInfo?.rows?.length) ? `
            <table class="data-table" style="margin-bottom:10px;">
              <tbody>${snap.orderInfo.rows.map(r => `<tr><th>${esc(r.key)}</th><td class="num"><strong>${esc(r.value)}</strong></td></tr>`).join('')}</tbody>
            </table>
          ` : (snap.catalyst ? `<p class="prose-p"><strong>촉매 요약:</strong> ${esc(snap.catalyst)}</p>` : '')}
          ${(snap.orderInfo?.notes?.length) ? `<ul class="prose-list" style="margin-bottom:10px;">${snap.orderInfo.notes.map(n => `<li>${esc(n)}</li>`).join('')}</ul>` : ''}
          ${(snap.operations?.items?.length) ? `
            <div style="font-size:12.5px; font-weight:800; margin:8px 0 5px;">생산능력 및 수주잔고</div>
            <ul class="prose-list">${snap.operations.items.map(op => `<li><strong>${esc(op.key)}:</strong> ${esc(op.value)}</li>`).join('')}</ul>
          ` : ''}
        </div>
      </div>
    `;
  }

  if (activeTab === 'checklist') {
    const risks = snap.risks || [];
    return `
      <div class="card">
        <div class="card-header">
          <div class="card-title">✅ 리스크 및 후속 분기 체크리스트</div>
          <button class="btn-sm" onclick="exportManualUpdatesJson()">⬇️ manual_updates.json 저장</button>
        </div>
        <p class="prose-p">체크 상태와 메모는 현재 기기(PC/스마트폰) 브라우저에 즉시 저장됩니다. 모든 기기에 영구 반영하려면 상단 <strong>[⬇️ 업데이트 JSON]</strong>을 받아 저장소의 <code>updates/manual_updates.json</code>에 덮어쓰고 Git Push 하세요.</p>
        <div class="check-list">
          ${risks.map((r, idx) => `
            <div class="check-item ${r.checked ? 'done' : ''}">
              <div class="check-row">
                <input type="checkbox" ${r.checked ? 'checked' : ''} onchange="toggleRisk(${idx}, this.checked)" />
                <span class="check-cat">${esc(r.category)}</span>
                <span class="check-text">${esc(r.content)}</span>
              </div>
              <div style="padding-left:24px;">
                <input type="text" placeholder="확인 메모 기록..." value="${esc(r.note || '')}" onchange="saveRiskNote(${idx}, this.value)" style="font-size:12px; padding:5px 8px;" />
              </div>
            </div>
          `).join('')}
        </div>
      </div>
    `;
  }

  if (activeTab === 'timeline') {
    const list = comp.followUps || [];
    const today = new Date().toISOString().slice(0, 10);
    return `
      <div class="grid-2">
        <div class="card">
          <div class="card-header"><div class="card-title">🕒 종목 누적 타임라인</div></div>
          <div class="timeline">
            ${list.map(it => `
              <div class="tl-item">
                <div class="tl-head">
                  <div><span class="tl-date">📅 ${esc(it.date)}</span> <span class="tl-type">${esc(it.type)}</span></div>
                  ${it.price ? `<span style="font-size:11.5px; color:var(--text-3);">${fmtNum(it.price)}원</span>` : ''}
                </div>
                <div class="tl-title">${esc(it.title)}</div>
                <div class="tl-body">${esc(it.content)}</div>
              </div>
            `).join('')}
          </div>
        </div>
        <div class="card" style="align-self:start;">
          <div class="card-header"><div class="card-title">✍️ 빠른 후속 노트 추가</div></div>
          <div style="display:grid; grid-template-columns:1fr 1fr; gap:8px; margin-bottom:8px;">
            <input type="date" id="fuDate" value="${today}" />
            <select id="fuType">
              <option value="후속 공시">후속 공시</option>
              <option value="분기 실적">분기 실적</option>
              <option value="주가/밸류 메모">주가/밸류 메모</option>
            </select>
          </div>
          <input type="text" id="fuTitle" placeholder="업데이트 제목" style="margin-bottom:8px;" />
          <textarea id="fuContent" rows="4" placeholder="상세 분석 또는 실적 확인 메모..." style="margin-bottom:10px;"></textarea>
          <button class="btn-primary" style="width:100%; justify-content:center;" onclick="addLocalFollowUp()">+ 노트 추가</button>
        </div>
      </div>
    `;
  }

  return `
    <div class="card">
      <div class="card-header"><div class="card-title">📄 원문 마크다운 (${esc(snap.date)})</div></div>
      <div class="raw-md-box">${esc(snap.rawMarkdown || '')}</div>
    </div>
  `;
}

function toggleChartAxis() {
  chartAxisMode = chartAxisMode === 'dual' ? 'single' : 'dual';
  renderMain();
}

function renderAnnualChart(snap) {
  const wrap = document.getElementById('annualChartContainer');
  if (!wrap) return;
  const rows = snap.financialsAnnual?.rows || [];
  if (!rows.length) {
    wrap.innerHTML = `<div style="padding:20px; text-align:center; color:var(--text-3);">재무 데이터가 없습니다.</div>`;
    return;
  }

  const W = 820, H = 275;
  const pad = { top: 24, right: 58, bottom: 36, left: 58 };
  const plotW = W - pad.left - pad.right;
  const plotH = H - pad.top - pad.bottom;

  const maxRev = Math.max(...rows.map(r => r.revenue || 0), 100) * 1.15;
  const profits = rows.flatMap(r => [r.opProfit || 0, r.netIncome || 0]);
  const minP = Math.min(0, ...profits);
  const maxP = Math.max(...profits, 10);
  const rMax = chartAxisMode === 'dual' ? maxP * 1.25 : maxRev;
  const rMin = chartAxisMode === 'dual' ? (minP < 0 ? minP * 1.2 : 0) : Math.min(0, minP);

  const yL = v => pad.top + plotH - (v / (maxRev || 1)) * plotH;
  const yR = v => pad.top + plotH - ((v - rMin) / ((rMax - rMin) || 1)) * plotH;
  const stepX = plotW / rows.length;
  const barW = Math.min(50, stepX * 0.42);

  let grid = '';
  for (let i = 0; i <= 4; i++) {
    const ratio = i / 4;
    const y = pad.top + plotH - ratio * plotH;
    grid += `
      <line x1="${pad.left}" y1="${y}" x2="${W - pad.right}" y2="${y}" stroke="var(--border)" stroke-dasharray="3,3" />
      <text x="${pad.left - 7}" y="${y + 4}" text-anchor="end" font-size="10.5" fill="var(--text-3)">${Math.round(maxRev * ratio).toLocaleString()}</text>
      <text x="${W - pad.right + 7}" y="${y + 4}" text-anchor="start" font-size="10.5" fill="#059669">${Math.round(rMin + (rMax - rMin) * ratio).toLocaleString()}</text>
    `;
  }

  const zeroProfitLine = rMin < 0
    ? `<line x1="${pad.left}" y1="${yR(0)}" x2="${W - pad.right}" y2="${yR(0)}" stroke="#059669" stroke-opacity="0.45" stroke-dasharray="2,2" />`
    : '';
  const hasYtd = rows.some(r => r.isYtd);

  let bars = '', dots = '';
  const opPts = [], niPts = [];
  rows.forEach((r, idx) => {
    const cx = pad.left + stepX * idx + stepX / 2;
    const ry = yL(r.revenue || 0);
    const rh = Math.max(2, pad.top + plotH - ry);
    const oy = yR(r.opProfit || 0);
    const ny = yR(r.netIncome || 0);
    const barColor = r.isYtd ? '#6366f1' : '#3b82f6';
    opPts.push(`${cx},${oy}`);
    niPts.push(`${cx},${ny}`);
    bars += `
      <g class="chart-col" data-idx="${idx}" style="cursor:pointer;">
        <rect x="${cx - stepX / 2}" y="${pad.top}" width="${stepX}" height="${plotH}" fill="transparent" />
        <rect x="${cx - barW / 2}" y="${ry}" width="${barW}" height="${rh}" rx="5" fill="${barColor}" fill-opacity="${r.isYtd ? '0.68' : '0.82'}" />
        <text x="${cx}" y="${ry - 6}" text-anchor="middle" font-size="10.5" font-weight="700" fill="var(--text-2)">${fmtNum(r.revenue)}</text>
        <text x="${cx}" y="${H - 11}" text-anchor="middle" font-size="11.5" font-weight="700" fill="var(--text)">${esc(r.year)}</text>
      </g>
    `;
    dots += `
      <circle cx="${cx}" cy="${oy}" r="4.8" fill="${(r.opProfit ?? 0) < 0 ? '#e11d48' : '#059669'}" stroke="#fff" stroke-width="2" pointer-events="none" />
      <circle cx="${cx}" cy="${ny}" r="4.2" fill="#d97706" stroke="#fff" stroke-width="2" pointer-events="none" />
    `;
  });

  const unitLabel = /달러|USD/i.test(snap.financialsAnnual?.unit || '') ? '십억$' : '억';

  wrap.innerHTML = `
    <div class="chart-legend">
      <span class="legend-item"><span class="legend-swatch" style="background:#3b82f6;"></span>매출액 (좌측, ${unitLabel})</span>
      ${hasYtd ? `<span class="legend-item"><span class="legend-swatch" style="background:#6366f1;"></span>누적 매출 (YTD)</span>` : ''}
      <span class="legend-item"><span class="legend-swatch" style="background:#059669;"></span>영업이익 (${chartAxisMode === 'dual' ? '우측 보조축' : '동일 축'}, ${unitLabel})</span>
      <span class="legend-item"><span class="legend-swatch" style="background:#d97706;"></span>당기순이익 (${chartAxisMode === 'dual' ? '우측 보조축' : '동일 축'}, ${unitLabel})</span>
    </div>
    <div class="chart-tooltip" id="finTooltip"></div>
    <svg viewBox="0 0 ${W} ${H}" style="width:100%; height:auto; display:block;">
      ${grid}
      ${zeroProfitLine}
      ${bars}
      <polyline fill="none" stroke="#059669" stroke-width="2.6" points="${opPts.join(' ')}" pointer-events="none" />
      <polyline fill="none" stroke="#d97706" stroke-width="2.2" stroke-dasharray="5,3" points="${niPts.join(' ')}" pointer-events="none" />
      ${dots}
    </svg>
  `;

  const tip = document.getElementById('finTooltip');
  wrap.querySelectorAll('.chart-col').forEach(col => {
    const show = e => {
      const r = rows[Number(col.dataset.idx)];
      const rect = wrap.getBoundingClientRect();
      const clientX = e.touches ? e.touches[0].clientX : e.clientX;
      const clientY = e.touches ? e.touches[0].clientY : e.clientY;
      const yTitle = /^\d{4}$/.test(r.year) ? `${r.year}년` : r.year;
      tip.style.display = 'block';
      tip.innerHTML = `<strong>${esc(yTitle)}</strong><br/>매출: ${fmtNum(r.revenue)}${unitLabel}<br/>영업이익: ${fmtNum(r.opProfit)}${unitLabel} (${r.opMargin ?? '-'}%)<br/>순이익: ${fmtNum(r.netIncome)}${unitLabel}`;
      tip.style.left = Math.min(rect.width - 175, Math.max(6, clientX - rect.left + 10)) + 'px';
      tip.style.top = Math.max(6, clientY - rect.top - 68) + 'px';
    };
    col.addEventListener('mousemove', show);
    col.addEventListener('touchstart', show, { passive: true });
    col.addEventListener('mouseleave', () => { tip.style.display = 'none'; });
  });
}

function updateStance(val) {
  const comp = getCurrentCompany();
  if (!comp) return;
  comp.stance = val;
  ensureOverlayEntry(comp.id).stance = val;
  saveLocalOverlay();
  renderSidebar();
  showToast('상태가 브라우저에 저장되었습니다.');
}

function updatePrice(val) {
  const comp = getCurrentCompany();
  if (!comp) return;
  comp.currentPrice = val ? Number(val) : null;
  ensureOverlayEntry(comp.id).currentPrice = comp.currentPrice;
  saveLocalOverlay();
  renderMain();
}

function toggleRisk(idx, checked) {
  const comp = getCurrentCompany();
  const snap = comp?.snapshots[selectedSnapshotIdx];
  if (!snap || !snap.risks[idx]) return;
  snap.risks[idx].checked = checked;
  const ov = ensureOverlayEntry(comp.id);
  const key = `${snap.date}::${snap.risks[idx].content}`;
  ov.riskStates[key] = { checked, note: snap.risks[idx].note || '' };
  saveLocalOverlay();
  renderAll();
}

function saveRiskNote(idx, note) {
  const comp = getCurrentCompany();
  const snap = comp?.snapshots[selectedSnapshotIdx];
  if (!snap || !snap.risks[idx]) return;
  snap.risks[idx].note = note;
  const ov = ensureOverlayEntry(comp.id);
  const key = `${snap.date}::${snap.risks[idx].content}`;
  ov.riskStates[key] = { checked: !!snap.risks[idx].checked, note };
  saveLocalOverlay();
  showToast('메모가 저장되었습니다.');
}

function addLocalFollowUp() {
  const comp = getCurrentCompany();
  if (!comp) return;
  const date = document.getElementById('fuDate').value || new Date().toISOString().slice(0, 10);
  const type = document.getElementById('fuType').value;
  const title = document.getElementById('fuTitle').value.trim();
  const content = document.getElementById('fuContent').value.trim();
  if (!title || !content) {
    showToast('제목과 내용을 입력해 주세요.');
    return;
  }
  const entry = { id: 'fu_' + Date.now(), date, type, price: comp.currentPrice || null, title, content };
  comp.followUps.unshift(entry);
  ensureOverlayEntry(comp.id).extraFollowUps.unshift(entry);
  saveLocalOverlay();
  renderAll();
  showToast('타임라인에 노트가 추가되었습니다.');
}

function exportManualUpdatesJson() {
  const out = { companies: {} };
  for (const c of archive.companies) {
    out.companies[c.id] = {
      sector: c.sector,
      stance: c.stance,
      currentPrice: c.currentPrice,
      tags: c.tags || [],
      followUps: c.followUps || [],
      snapshots: c.snapshots.map(s => ({
        date: s.date,
        risks: s.risks
      }))
    };
  }
  const blob = new Blob([JSON.stringify(out, null, 2)], { type: 'application/json;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'manual_updates.json';
  a.click();
  URL.revokeObjectURL(url);
  showToast('updates/manual_updates.json 파일을 내보냈습니다.');
}

function shareCurrentLink() {
  const comp = getCurrentCompany();
  if (comp) history.replaceState(null, '', `#${encodeURIComponent(comp.id)}`);
  navigator.clipboard?.writeText(location.href);
  showToast('🔗 현재 종목 링크가 복사되었습니다.');
}

function toggleTheme() {
  const html = document.documentElement;
  const next = html.getAttribute('data-theme') === 'dark' ? 'light' : 'dark';
  html.setAttribute('data-theme', next);
  document.getElementById('themeBtn').textContent = next === 'dark' ? '☀️ 라이트' : '🌙 다크';
  localStorage.setItem('CA_GH_THEME', next);
}

let toastTimer = null;
function showToast(msg) {
  const el = document.getElementById('toast');
  el.textContent = msg;
  el.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.classList.remove('show'), 3000);
}

function renderAll() {
  renderSidebar();
  renderMain();
}

initApp();
