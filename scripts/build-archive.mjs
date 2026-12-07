import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const BRIEFINGS_DIR = path.join(ROOT, 'briefings');
const UPDATES_FILE = path.join(ROOT, 'updates', 'manual_updates.json');
const OUT_DIR = path.join(ROOT, 'docs', 'data');

function parseMarkdownTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];
  let cur = [];
  for (const line of lines) {
    if (/^\s*\|.*\|\s*$/.test(line)) {
      cur.push(line.trim());
    } else {
      if (cur.length >= 3) tables.push(cur);
      cur = [];
    }
  }
  if (cur.length >= 3) tables.push(cur);

  return tables.map(tLines => {
    const parseRow = r => r.replace(/^\||\|$/g, '').split('|').map(c => c.trim());
    const headers = parseRow(tLines[0]);
    const rows = tLines.slice(2).map(parseRow);
    return { headers, rows };
  });
}

function parseNum(str) {
  if (str === undefined || str === null) return null;
  const cleaned = String(str).replace(/,/g, '').replace(/[^0-9.\-+]/g, '');
  if (!cleaned) return null;
  const v = parseFloat(cleaned);
  return Number.isNaN(v) ? null : v;
}

function normalizeDateStr(raw, fallbackFilename = '') {
  if (raw) {
    const m = raw.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/) || raw.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    if (m) {
      return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }
  }
  const fm = fallbackFilename.match(/(\d{4}-\d{2}-\d{2})/);
  if (fm) return fm[1];
  return new Date().toISOString().slice(0, 10);
}

export function parseBriefingMarkdown(mdText, filename = '') {
  const lines = mdText.split(/\r?\n/);
  let docDate = '';
  const h1 = lines.find(l => /^#\s+/.test(l));
  if (h1) docDate = normalizeDateStr(h1, filename);

  // Extract brief market context from Section 1 if present
  let marketSummary = '';
  const sec1Idx = lines.findIndex(l => /^##\s+1\.\s*오늘의\s*핵심\s*판단/.test(l));
  if (sec1Idx !== -1) {
    for (let i = sec1Idx + 1; i < Math.min(lines.length, sec1Idx + 12); i++) {
      if (/^##\s+/.test(lines[i])) break;
      const km = lines[i].match(/\*\*핵심\s*메시지\s*[:：]\*\*\s*(.+)/);
      if (km) {
        marketSummary = km[1].trim();
        break;
      }
    }
  }

  let startIdx = lines.findIndex(l => /^##\s+.*단일\s*기업\s*분석/.test(l));
  if (startIdx === -1) {
    startIdx = lines.findIndex(l => /^#{1,2}\s+.*[가-힣A-Za-z0-9]+\s*\([0-9A-Z]{5,6}\)/.test(l));
  }
  if (startIdx === -1) {
    return null;
  }

  const headerLine = lines[startIdx];
  let companyName = '미상 기업';
  let ticker = '000000';
  const titleMatch = headerLine.match(/(?:단일\s*기업\s*분석\s*[:：]\s*)?([^(:：\n]+?)\s*\(([0-9A-Za-z]{4,10})\)/);
  if (titleMatch) {
    companyName = titleMatch[1].replace(/^#+\s*(\d+\.\s*)?/, '').trim();
    ticker = titleMatch[2].trim();
  } else {
    companyName = headerLine.replace(/^#+\s*(\d+\.\s*)?(오늘의\s*단일\s*기업\s*분석\s*[:：]?\s*)?/, '').trim();
  }

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  const sectionLines = lines.slice(startIdx, endIdx);
  const sectionMd = sectionLines.join('\n').trim();

  let date = docDate || normalizeDateStr('', filename);
  let catalyst = '';
  let dataBasis = '';

  for (const l of sectionLines.slice(1, 12)) {
    const dm = l.match(/\*\*기준일\s*[:：]\*\*\s*(.+)/);
    if (dm) date = normalizeDateStr(dm[1].trim(), filename);
    const cm = l.match(/\*\*선정\s*촉매\s*[:：]\*\*\s*(.+)/);
    if (cm) catalyst = cm[1].trim();
    const bm = l.match(/\*\*자료\s*기준\s*[:：]\*\*\s*(.+)/);
    if (bm) dataBasis = bm[1].trim();
  }

  const subsections = [];
  let curSub = null;
  for (let i = 1; i < sectionLines.length; i++) {
    const line = sectionLines[i];
    const subMatch = line.match(/^###\s+(?:\d+\.\d+\s+)?(.+)/);
    if (subMatch) {
      if (curSub) subsections.push(curSub);
      curSub = { title: subMatch[1].trim(), lines: [] };
    } else if (curSub) {
      curSub.lines.push(line);
    }
  }
  if (curSub) subsections.push(curSub);

  const overview = { paragraphs: [], essence: '', productMix: [] };
  const orderInfo = { rows: [], notes: [], summaryText: '' };
  const industry = { valueChain: [], drivers: '', constraints: '', paragraphs: [] };
  const financialsAnnual = { rows: [], note: '', balanceSheet: '' };
  const financialsQuarterly = { quarterTitle: '', quarterItems: [], cumTitle: '', cumItems: [], coreTakeaway: '' };
  const scenarios = { bull: '', base: '', bear: '' };
  const valuation = { refPrice: null, refPriceText: '', checkMetrics: [], notes: '' };
  const shareholders = { items: [], totalPct: null, text: '' };
  const risks = [];
  let verdict = '';

  for (const sub of subsections) {
    const body = sub.lines.join('\n').trim();
    const t = sub.title;

    if (/개요|포트폴리오/.test(t)) {
      for (const l of sub.lines) {
        const trimL = l.trim();
        if (!trimL) continue;
        const ess = trimL.match(/\*\*사업의\s*본질\s*[:：]\*\*\s*(.+)/);
        if (ess) {
          overview.essence = ess[1].trim();
        } else if (/^[-*]\s+/.test(trimL)) {
          const pm = trimL.replace(/^[-*]\s+/, '');
          const parts = pm.match(/^([^:：]+)[:：]\s*(.+)/);
          if (parts) {
            const name = parts[1].trim();
            const rest = parts[2].trim();
            const eokMatch = rest.match(/([0-9,.]+)\s*억/);
            const pctMatch = rest.match(/([0-9.]+)\s*%/);
            overview.productMix.push({
              name,
              desc: rest,
              amountEok: eokMatch ? parseNum(eokMatch[1]) : null,
              sharePct: pctMatch ? parseNum(pctMatch[1]) : null
            });
          }
        } else if (!/매출\s*제품\s*구성/.test(trimL)) {
          overview.paragraphs.push(trimL.replace(/\*\*/g, ''));
        }
      }
    } else if (/수주|계약|촉매/.test(t)) {
      const tbs = parseMarkdownTables(body);
      if (tbs.length > 0) {
        orderInfo.rows = tbs[0].rows.map(r => ({ key: r[0] || '', value: r[1] || '' }));
      }
      for (const l of sub.lines) {
        const trimL = l.trim();
        if (/^[-*]\s+/.test(trimL)) {
          orderInfo.notes.push(trimL.replace(/^[-*]\s+/, ''));
        } else if (trimL && !trimL.startsWith('|') && !/^\*\*해석\*\*/.test(trimL)) {
          orderInfo.summaryText += (orderInfo.summaryText ? ' ' : '') + trimL;
        }
      }
    } else if (/산업|경쟁/.test(t)) {
      for (const l of sub.lines) {
        const trimL = l.trim();
        if (!trimL) continue;
        if (trimL.includes('→')) {
          industry.valueChain = trimL.split('→').map(s => s.trim()).filter(Boolean);
        } else if (/\*\*성장\s*동인\s*[:：]\*\*/.test(trimL)) {
          industry.drivers = trimL.replace(/.*\*\*성장\s*동인\s*[:：]\*\*\s*/, '').trim();
        } else if (/\*\*제약\s*요인\s*[:：]\*\*/.test(trimL)) {
          industry.constraints = trimL.replace(/.*\*\*제약\s*요인\s*[:：]\*\*\s*/, '').trim();
        } else {
          industry.paragraphs.push(trimL);
        }
      }
    } else if (/재무\s*추이|5개년/.test(t)) {
      const tbs = parseMarkdownTables(body);
      if (tbs.length > 0) {
        financialsAnnual.rows = tbs[0].rows.map(r => ({
          year: r[0],
          revenue: parseNum(r[1]),
          opProfit: parseNum(r[2]),
          netIncome: parseNum(r[3]),
          opMargin: r[4] !== undefined ? parseNum(r[4]) : (parseNum(r[1]) ? +(parseNum(r[2]) / parseNum(r[1]) * 100).toFixed(1) : 0)
        }));
      }
      const cleanLines = body.replace(/```mermaid[\s\S]*?```/g, '').split(/\r?\n/);
      for (const l of cleanLines) {
        const trimL = l.trim();
        if (!trimL || trimL.startsWith('|') || trimL.startsWith('그래프는 ')) continue;
        if (/자산|부채비율/.test(trimL)) {
          financialsAnnual.balanceSheet = trimL;
        } else if (!/^연결\s*기준/.test(trimL)) {
          financialsAnnual.note += (financialsAnnual.note ? ' ' : '') + trimL;
        }
      }
    } else if (/분기\s*실적/.test(t)) {
      let mode = 'q';
      for (const l of sub.lines) {
        const trimL = l.trim();
        if (!trimL) continue;
        if (/누적/.test(trimL) && trimL.endsWith(':')) {
          mode = 'cum';
          financialsQuarterly.cumTitle = trimL.replace(/:$/, '');
        } else if (/분기/.test(trimL) && trimL.endsWith(':')) {
          mode = 'q';
          financialsQuarterly.quarterTitle = trimL.replace(/:$/, '');
        } else if (/^[-*]\s+/.test(trimL)) {
          const item = trimL.replace(/^[-*]\s+/, '');
          if (mode === 'q') financialsQuarterly.quarterItems.push(item);
          else financialsQuarterly.cumItems.push(item);
        } else if (/\*\*핵심\s*해석\s*[:：]\*\*/.test(trimL)) {
          financialsQuarterly.coreTakeaway = trimL.replace(/.*\*\*핵심\s*해석\s*[:：]\*\*\s*/, '').trim();
        }
      }
    } else if (/전망|시나리오/.test(t)) {
      for (const l of sub.lines) {
        const trimL = l.trim();
        if (/긍정\s*시나리오/.test(trimL)) scenarios.bull = trimL.replace(/^[-*]\s*\*\*긍정\s*시나리오\s*[:：]\*\*\s*/, '');
        else if (/기준\s*시나리오/.test(trimL)) scenarios.base = trimL.replace(/^[-*]\s*\*\*기준\s*시나리오\s*[:：]\*\*\s*/, '');
        else if (/부정\s*시나리오/.test(trimL)) scenarios.bear = trimL.replace(/^[-*]\s*\*\*부정\s*시나리오\s*[:：]\*\*\s*/, '');
      }
    } else if (/밸류에이션/.test(t)) {
      for (const l of sub.lines) {
        const trimL = l.trim();
        if (!trimL) continue;
        if (/^[-*]\s+/.test(trimL)) {
          valuation.checkMetrics.push(trimL.replace(/^[-*]\s+/, ''));
        } else {
          valuation.notes += (valuation.notes ? ' ' : '') + trimL;
          const pm = trimL.match(/([0-9]{1,3}(?:,[0-9]{3})+)\s*원/);
          if (pm && !valuation.refPrice) {
            valuation.refPrice = parseNum(pm[1]);
            valuation.refPriceText = pm[1] + '원';
          }
        }
      }
    } else if (/주주|지분/.test(t)) {
      shareholders.text = body.replace(/\r?\n/g, ' ');
      const regex = /([가-힣A-Za-z0-9]+(?:\s*등기임원)?)\s+([0-9.]+)%/g;
      let m;
      while ((m = regex.exec(shareholders.text)) !== null) {
        const label = m[1].trim();
        const pct = parseFloat(m[2]);
        if (/합계/.test(label) || /^(약|총|총계|지분율)$/.test(label)) {
          if (!shareholders.totalPct) shareholders.totalPct = pct;
        } else {
          shareholders.items.push({ name: label, pct });
        }
      }
      const totM = shareholders.text.match(/합계는?\s*약?\s*([0-9.]+)%/);
      if (totM) shareholders.totalPct = parseFloat(totM[1]);
    } else if (/리스크|체크포인트/.test(t)) {
      const tbs = parseMarkdownTables(body);
      if (tbs.length > 0) {
        tbs[0].rows.forEach((r, idx) => {
          risks.push({
            id: `risk_${date}_${idx}`,
            category: r[0] || '점검',
            content: r[1] || '',
            checked: false,
            note: ''
          });
        });
      }
      for (const l of sub.lines) {
        const vm = l.trim().match(/\*\*종합\s*판단\s*[:：]\*\*\s*(.+)/);
        if (vm) verdict = vm[1].trim();
      }
    }
  }

  const extraChecks = [];
  const sources = [];
  let globalSection = '';
  for (let i = endIdx; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^##\s+.*체크리스트/.test(l)) globalSection = 'check';
    else if (/^##\s+.*출처/.test(l)) globalSection = 'src';
    else if (/^##\s+/.test(l)) globalSection = '';

    if (globalSection === 'check' && /^-\s*\[[ xX]\]/.test(l)) {
      const txt = l.replace(/^-\s*\[[ xX]\]\s*/, '').trim();
      if (txt.includes(companyName) || txt.includes(ticker)) {
        extraChecks.push({
          id: `chk_${date}_${extraChecks.length}`,
          category: '핵심 체크',
          content: txt,
          checked: /^-\s*\[[xX]\]/.test(l),
          note: ''
        });
      }
    } else if (globalSection === 'src') {
      const lm = l.match(/\[([^\]]+)\]\((https?:\/\/[^)]+)\)/);
      if (lm && (lm[1].includes(companyName) || lm[1].includes(ticker) || lm[2].includes(ticker))) {
        sources.push({ title: lm[1], url: lm[2] });
      }
    }
  }

  return {
    companyName,
    ticker,
    snapshot: {
      date,
      sourceFile: filename,
      marketSummary,
      catalyst,
      dataBasis,
      overview,
      orderInfo,
      industry,
      financialsAnnual,
      financialsQuarterly,
      scenarios,
      valuation,
      shareholders,
      risks: [...extraChecks, ...risks],
      verdict,
      sources,
      rawMarkdown: sectionMd
    }
  };
}

function buildArchive() {
  fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Load manual updates / overrides (compatible with Method 1 DB export or manual_updates.json)
  let manualData = { companies: {} };
  if (fs.existsSync(UPDATES_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(UPDATES_FILE, 'utf8'));
      if (Array.isArray(raw.companies)) {
        // Method 1 format compatibility!
        for (const c of raw.companies) {
          manualData.companies[c.ticker || c.id] = c;
        }
      } else if (raw.companies && typeof raw.companies === 'object') {
        manualData = raw;
      }
    } catch (e) {
      console.warn('⚠️ manual_updates.json 파싱 경고:', e.message);
    }
  }

  const mdFiles = fs.readdirSync(BRIEFINGS_DIR)
    .filter(f => /\.(md|markdown)$/i.test(f))
    .sort();

  const companiesMap = new Map();

  for (const file of mdFiles) {
    const fullPath = path.join(BRIEFINGS_DIR, file);
    const mdText = fs.readFileSync(fullPath, 'utf8');
    const parsed = parseBriefingMarkdown(mdText, file);
    if (!parsed) {
      console.log(`ℹ️ [${file}] 단일 기업 분석 섹션 없음 — 건너뜀`);
      continue;
    }

    const { companyName, ticker, snapshot } = parsed;
    const key = ticker !== '000000' ? ticker : companyName;

    if (!companiesMap.has(key)) {
      companiesMap.set(key, {
        id: key,
        name: companyName,
        ticker,
        sector: '반도체 · IT 장비/인프라',
        stance: '관찰 중',
        currentPrice: snapshot.valuation?.refPrice || null,
        tags: [],
        snapshots: [],
        followUps: []
      });
    }

    const comp = companiesMap.get(key);
    const existIdx = comp.snapshots.findIndex(s => s.date === snapshot.date);
    if (existIdx >= 0) comp.snapshots[existIdx] = snapshot;
    else comp.snapshots.push(snapshot);

    if (snapshot.valuation?.refPrice) {
      comp.currentPrice = snapshot.valuation.refPrice;
    }
  }

  // Merge manual overrides (sector, stance, currentPrice, followUps, checklist status, extra financials)
  for (const [key, comp] of companiesMap.entries()) {
    comp.snapshots.sort((a, b) => b.date.localeCompare(a.date));
    const ov = manualData.companies?.[key];
    if (ov) {
      if (ov.sector) comp.sector = ov.sector;
      if (ov.stance) comp.stance = ov.stance;
      if (ov.currentPrice) comp.currentPrice = ov.currentPrice;
      if (Array.isArray(ov.tags) && ov.tags.length) comp.tags = ov.tags;
      if (Array.isArray(ov.followUps) && ov.followUps.length) {
        comp.followUps = ov.followUps;
      }
      if (Array.isArray(ov.snapshots)) {
        for (const ovSnap of ov.snapshots) {
          const targetSnap = comp.snapshots.find(s => s.date === ovSnap.date);
          if (targetSnap && Array.isArray(ovSnap.risks)) {
            targetSnap.risks = targetSnap.risks.map(r => {
              const matched = ovSnap.risks.find(or => or.content === r.content);
              return matched ? { ...r, checked: !!matched.checked, note: matched.note || '' } : r;
            });
          }
          if (targetSnap && ovSnap.financialsAnnual?.rows?.length > (targetSnap.financialsAnnual?.rows?.length || 0)) {
            targetSnap.financialsAnnual.rows = ovSnap.financialsAnnual.rows;
          }
        }
      }
    }

    if (comp.followUps.length === 0 && comp.snapshots[0]) {
      const latest = comp.snapshots[0];
      comp.followUps.push({
        id: `fu_auto_${latest.date}`,
        date: latest.date,
        type: '브리핑 아카이빙',
        price: latest.valuation?.refPrice || null,
        title: latest.catalyst || `${latest.date} 단일 기업 분석 등록`,
        content: latest.verdict || ''
      });
    }
  }

  const companies = Array.from(companiesMap.values()).sort((a, b) => {
    const da = a.snapshots[0]?.date || '';
    const db = b.snapshots[0]?.date || '';
    return db.localeCompare(da);
  });

  const archivePayload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    totalBriefings: mdFiles.length,
    totalCompanies: companies.length,
    companies
  };

  fs.writeFileSync(path.join(OUT_DIR, 'archive.json'), JSON.stringify(archivePayload, null, 2), 'utf8');
  fs.writeFileSync(
    path.join(OUT_DIR, 'archive.js'),
    `window.__COMPANY_ARCHIVE_DATA__ = ${JSON.stringify(archivePayload, null, 2)};\n`,
    'utf8'
  );
  fs.writeFileSync(path.join(ROOT, 'docs', '.nojekyll'), '', 'utf8');

  console.log(`✅ 빌드 완료: 브리핑 ${mdFiles.length}개 -> 기업 ${companies.length}종목 아카이브 생성 (${path.join(OUT_DIR, 'archive.json')})`);
}

buildArchive();
