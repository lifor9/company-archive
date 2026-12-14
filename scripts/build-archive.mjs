import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const ROOT = path.resolve(__dirname, '..');
const BRIEFINGS_DIR = path.join(ROOT, 'briefings');
const UPDATES_FILE = path.join(ROOT, 'updates', 'manual_updates.json');
const OUT_DIR = path.join(ROOT, 'docs', 'data');

function cleanMd(str) {
  return String(str ?? '')
    .replace(/\\~/g, '~')
    .replace(/\\$/gm, '')
    .replace(/\*\*/g, '')
    .replace(/`/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

// Pre-normalize Pandoc hard-wrapped markdown, multi-line links, and inline collapsed bullets
function preprocessPandocMarkdown(mdText) {
  let txt = mdText.replace(/\r\n/g, '\n');
  // Join multi-line markdown links: [text\nmore](url)
  txt = txt.replace(/\[([^\]]*?)\n([^\]]*?)\]\((https?:\/\/[^)\s]+)\)/g, (_, a, b, url) => `[${a.trim()} ${b.trim()}](${url})`);
  // Strip trailing backslash line breaks
  txt = txt.replace(/\\\n/g, '  \n');
  // Expand Pandoc collapsed inline bullets like "**긍정 시나리오** - 항목1 - 항목2"
  txt = txt.replace(/^(\*\*[^*\n]+\*\*)\s+-\s+/gm, '$1\n- ');

  const rawLines = txt.split('\n');
  const out = [];
  let inCode = false;
  let inPandocTable = false;

  for (let i = 0; i < rawLines.length; i++) {
    const line = rawLines[i];
    const nextLine = rawLines[i + 1] || '';

    if (/^\s*```/.test(line)) {
      inCode = !inCode;
      out.push(line);
      continue;
    }
    if (inCode) {
      out.push(line);
      continue;
    }

    // Detect Pandoc simple table header + dashed line
    if (!inPandocTable && line.trim() && /^\s*-{3,}(?:\s+-{3,})+\s*$/.test(nextLine)) {
      inPandocTable = true;
      out.push(line);
      continue;
    }
    if (inPandocTable) {
      if (!line.trim()) {
        inPandocTable = false;
      }
      out.push(line);
      continue;
    }

    // Join soft-wrapped continuation lines inside paragraphs / list items
    const trimmed = line.trim();
    if (!trimmed) {
      out.push('');
      continue;
    }

    const isBlockStart =
      /^#{1,6}\s/.test(trimmed) ||
      /^\|/.test(trimmed) ||
      /^>/.test(trimmed) ||
      /^-{3,}$/.test(trimmed) ||
      /^(?:[-*]|\d+[.)])\s+/.test(trimmed) ||
      /^\*\*[^*]+\s*[:：]\*\*/.test(trimmed) ||
      /^\*\*[^*]+\*\*[:：]?$/.test(trimmed);

    const prev = out.length > 0 ? out[out.length - 1] : '';
    const prevTrim = prev.trim();
    const prevEndsHard = !prevTrim || /  $/.test(prev) || /^#{1,6}\s|^\|.*\|$|^-{3,}$/.test(prevTrim);

    if (!isBlockStart && !prevEndsHard) {
      out[out.length - 1] = prev.replace(/\s+$/, '') + ' ' + trimmed;
    } else {
      // Expand inline " - " sub-bullets inside a collapsed paragraph after "**제목**"
      out.push(line);
    }
  }

  // Split remaining collapsed inline bullets "- item1. - item2."
  const finalLines = [];
  for (const l of out) {
    if (/^\s*-\s+/.test(l) && /\.\s+-\s+/.test(l)) {
      const parts = l.split(/(?<=[.다요음함])\s+-\s+/);
      finalLines.push(parts[0]);
      for (let k = 1; k < parts.length; k++) finalLines.push('- ' + parts[k]);
    } else {
      finalLines.push(l);
    }
  }
  return finalLines.join('\n');
}

function parseMarkdownTables(text) {
  const lines = text.split(/\r?\n/);
  const tables = [];

  // 1. Standard GFM Pipe Tables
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

  const parsed = tables.map(tLines => {
    const parseRow = r => r.replace(/^\||\|$/g, '').split('|').map(c => cleanMd(c));
    const headers = parseRow(tLines[0]);
    const rows = tLines
      .slice(2)
      .filter(r => !/^\s*\|[\s\-:|]+\|\s*$/.test(r))
      .map(parseRow);
    return { headers, rows };
  });

  // 2. Pandoc Simple Space-Aligned Tables fallback
  for (let i = 0; i < lines.length - 2; i++) {
    if (lines[i].trim() && /^\s*-{3,}(?:\s+-{3,})+\s*$/.test(lines[i + 1])) {
      const headers = lines[i].trim().split(/\s{2,}/).map(cleanMd);
      const rows = [];
      let j = i + 2;
      while (j < lines.length && lines[j].trim() && !/^-{3,}$/.test(lines[j].trim())) {
        const cols = lines[j].trim().split(/\s{2,}/).map(cleanMd);
        if (cols.length >= 2) rows.push(cols);
        j++;
      }
      if (headers.length >= 2 && rows.length >= 1) {
        parsed.push({ headers, rows });
      }
      i = j;
    }
  }

  return parsed;
}

function stripTablesAndCode(text) {
  const lines = text.replace(/```[\s\S]*?```/g, '').split(/\r?\n/);
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s*\|.*\|\s*$/.test(l)) continue;
    if (l.trim() && /^\s*-{3,}(?:\s+-{3,})+\s*$/.test(lines[i + 1] || '')) {
      i += 2;
      while (i < lines.length && lines[i].trim()) i++;
      continue;
    }
    out.push(l);
  }
  return out.join('\n');
}

function parseNum(str) {
  if (str === undefined || str === null) return null;
  const s = String(str).replace(/,/g, '').trim();
  if (!s || s === '—' || s === '-' || s === '–') return null;
  const m = s.match(/[+-]?\d+(?:\.\d+)?/);
  if (!m) return null;
  const v = parseFloat(m[0]);
  return Number.isNaN(v) ? null : v;
}

function extractStockPrice(text) {
  if (!text) return null;
  // 1. KRW price (e.g. 20,900원, 84,900원; excludes 184억원)
  const krwRegex = /([0-9]{1,3}(?:,[0-9]{3})+)\s*원/g;
  let m;
  while ((m = krwRegex.exec(text)) !== null) {
    const val = parseNum(m[1]);
    if (val && val >= 500 && val <= 50000000) {
      return { price: val, currency: 'KRW', text: val.toLocaleString('ko-KR') + '원' };
    }
  }
  // 2. USD price (e.g. $130.87)
  const usdMatch = text.match(/\$\s*([0-9]{1,5}(?:\.[0-9]{1,2})?)/);
  if (usdMatch) {
    const val = parseFloat(usdMatch[1]);
    if (val > 1) return { price: val, currency: 'USD', text: '$' + val };
  }
  return null;
}

function normalizeDateStr(raw, fallbackFilename = '') {
  if (raw) {
    const m =
      raw.match(/(\d{4})\s*년\s*(\d{1,2})\s*월\s*(\d{1,2})\s*일/) ||
      raw.match(/(\d{4})[.\-/](\d{1,2})[.\-/](\d{1,2})/);
    if (m) {
      return `${m[1]}-${String(m[2]).padStart(2, '0')}-${String(m[3]).padStart(2, '0')}`;
    }
  }
  const fm = fallbackFilename.match(/(\d{4}-\d{2}-\d{2})/);
  if (fm) return fm[1];
  return new Date().toISOString().slice(0, 10);
}

function extractLinksFromText(text) {
  const results = [];
  const regex = /\[([^\]]+)\]\((https?:\/\/[^)\s]+)\)/g;
  let m;
  while ((m = regex.exec(text)) !== null) {
    results.push({ title: cleanMd(m[1]), url: m[2].trim() });
  }
  return results;
}

function parseCompanyAndTicker(rawStr) {
  const s = cleanMd(rawStr);
  // Matches: "테스(095610, 코스닥)", "NVIDIA (NASDAQ: NVDA)", "에스티아이(코스닥 039440)", "에스티아이(039440)"
  const m = s.match(/^([^(\n:：—–-]+?)\s*\(([^)]+)\)/);
  if (m) {
    const name = cleanMd(m[1]);
    const inside = m[2].trim();
    let ticker = '000000';
    let market = '';
    const exMatch = inside.match(/^(NASDAQ|NYSE|AMEX|KOSPI|KOSDAQ|코스닥|코스피)\s*[:：,\s]\s*([0-9A-Za-z]{2,10})/i);
    const revMatch = inside.match(/^([0-9A-Za-z]{4,10})\s*[,，\s]\s*(KOSPI|KOSDAQ|코스닥|코스피|NASDAQ|NYSE)/i);
    if (exMatch) {
      market = exMatch[1].toUpperCase();
      ticker = exMatch[2].toUpperCase();
    } else if (revMatch) {
      ticker = revMatch[1].toUpperCase();
      market = revMatch[2];
    } else if (/^[0-9A-Za-z]{2,10}$/.test(inside)) {
      ticker = inside.toUpperCase();
    }
    return { name, ticker, market };
  }
  return { name: s, ticker: '', market: '' };
}

export function parseBriefingMarkdown(rawMdText, filename = '') {
  const mdText = preprocessPandocMarkdown(rawMdText);
  const lines = mdText.split(/\r?\n/);

  // 1. Document-level date & target company fallback metadata
  let docDate = '';
  let fallbackName = '';
  let fallbackTicker = '';
  let fallbackMarket = '';
  let fallbackCatalyst = '';

  for (const l of lines.slice(0, 25)) {
    if (!docDate && (/^#\s+/.test(l) || /\*\*작성\s*(?:기준|일)\s*[:：]\*\*/.test(l) || /^>\s*기준일\s*[:：]/.test(l) || /^작성\s*기준\s*[:：]/.test(l))) {
      const cand = normalizeDateStr(l, '');
      if (/^\d{4}-\d{2}-\d{2}$/.test(cand) && /\d{4}/.test(l)) docDate = cand;
    }
    const tm = l.match(/\*\*(?:기업\s*분석\s*대상|단일\s*기업\s*분석|오늘의\s*단일\s*기업|분석\s*대상)\s*[:：]\*\*\s*(.+)/);
    if (tm) {
      const rawTarget = tm[1].trim();
      const dashIdx = rawTarget.search(/\s+[—–]\s+/);
      const headPart = dashIdx >= 0 ? rawTarget.slice(0, dashIdx) : rawTarget;
      if (dashIdx >= 0) fallbackCatalyst = cleanMd(rawTarget.slice(dashIdx).replace(/^\s*[—–]\s*/, ''));
      const parsedId = parseCompanyAndTicker(headPart);
      if (parsedId.name) fallbackName = parsedId.name;
      if (parsedId.ticker) fallbackTicker = parsedId.ticker;
      if (parsedId.market) fallbackMarket = parsedId.market;
    }
    const reasonM = l.match(/\*\*(?:선정\s*이유|기업\s*선정\s*사유|핵심\s*변화)\s*[:：]\*\*\s*(.+)/);
    if (reasonM && !fallbackCatalyst) {
      fallbackCatalyst = cleanMd(reasonM[1]);
    }
  }
  if (!docDate) docDate = normalizeDateStr('', filename);

  // 2. Section 1 Market Summary
  let marketSummary = '';
  const sec1Idx = lines.findIndex(l => /^##\s+(?:1\.\s*)?(?:오늘의\s*)?핵심\s*(?:판단|요약)/.test(l));
  if (sec1Idx !== -1) {
    const bullets = [];
    for (let i = sec1Idx + 1; i < Math.min(lines.length, sec1Idx + 18); i++) {
      if (/^##\s+/.test(lines[i])) break;
      const km = lines[i].match(/\*\*핵심\s*메시지\s*[:：]\*\*\s*(.+)/);
      if (km) {
        marketSummary = cleanMd(km[1]);
        break;
      }
      if (/^[-*]\s+/.test(lines[i].trim())) {
        const bTxt = cleanMd(lines[i].trim().replace(/^[-*]\s+/, ''));
        if (!/^KOSPI\s*[:：]|^KOSDAQ\s*[:：]|^미국\s*S&P|^미국\s*Nasdaq/i.test(bTxt)) {
          bullets.push(bTxt);
        }
      }
    }
    if (!marketSummary && bullets.length) {
      marketSummary = bullets.slice(0, 2).join(' ');
    }
  }

  // 3. Locate Single-Company Analysis Section
  let startIdx = lines.findIndex(l => /^##\s+(?:\d+\.\s*)?(?:오늘의\s*)?(?:단일\s*)?기업\s*(?:심층\s*)?분석/.test(l));
  if (startIdx === -1) {
    startIdx = lines.findIndex(l => /^#{1,2}\s+(?:\d+\.\s*)?[^(\n]*\([0-9A-Za-z:\s]{4,18}\)/.test(l));
  }
  if (startIdx === -1) {
    return null;
  }

  const headerLine = lines[startIdx];
  const afterPrefix = headerLine
    .replace(/^#+\s*(?:\d+\.\s*)?(?:(?:오늘의\s*)?(?:단일\s*)?기업\s*(?:심층\s*)?분석\s*(?:[:：]|---|—|–)\s*)?/, '')
    .trim();

  const parsedHeader = parseCompanyAndTicker(afterPrefix);
  const companyName = parsedHeader.name || fallbackName || '미상 기업';
  const ticker = parsedHeader.ticker || fallbackTicker || '000000';
  const market = parsedHeader.market || fallbackMarket || '';

  let endIdx = lines.length;
  for (let i = startIdx + 1; i < lines.length; i++) {
    if (/^##\s+/.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  const sectionLines = lines.slice(startIdx, endIdx);
  const sectionMd = sectionLines.join('\n').trim();

  // 4. Top-of-section metadata & global section scans
  let date = docDate;
  let catalyst = fallbackCatalyst;
  let dataBasis = '';

  for (const l of sectionLines.slice(1, 16)) {
    if (/^###\s+(?!분석\s*대상)/.test(l)) break;
    const dm = l.match(/(?:\*\*)?(?:분석\s*)?기준일\s*[:：](?:\*\*)?\s*(.+)/);
    if (dm) date = normalizeDateStr(dm[1].trim(), filename);
    const cm = l.match(/(?:\*\*)?(?:선정|신규|핵심|주요)(?:\s*신규)?\s*촉매\s*[:：](?:\*\*)?\s*(.+)/);
    if (cm) catalyst = cleanMd(cm[1]);
    const bm = l.match(/(?:\*\*)?(?:자료\s*(?:기준|신뢰도\s*메모)|데이터\s*우선순위)\s*[:：](?:\*\*)?\s*(.+)/);
    if (bm) dataBasis = cleanMd(bm[1]);
  }

  let verdict = '';
  for (const l of sectionLines) {
    const vm = l.trim().match(/\*\*종합(?:\s*판단)?\s*[:：]\*\*\s*(.+)/);
    if (vm) verdict = cleanMd(vm[1]);
  }

  // Split into ### and #### blocks
  const subsections = [];
  let curSub = null;
  let lastH3Title = '';
  for (let i = 1; i < sectionLines.length; i++) {
    const line = sectionLines[i];
    const h3 = line.match(/^###\s+(?:\d+(?:\.\d+)?[.)]?\s+)?(.+)/);
    const h4 = line.match(/^####\s+(.+)/);
    if (h3) {
      if (curSub) subsections.push(curSub);
      lastH3Title = cleanMd(h3[1]);
      curSub = { level: 3, parentTitle: '', title: lastH3Title, lines: [] };
    } else if (h4) {
      if (curSub) subsections.push(curSub);
      curSub = { level: 4, parentTitle: lastH3Title, title: cleanMd(h4[1]), lines: [] };
    } else if (curSub) {
      curSub.lines.push(line);
    }
  }
  if (curSub) subsections.push(curSub);

  const overview = { paragraphs: [], essence: '', keyBullets: [], productMix: [], productTable: null };
  const operations = { items: [], backlog: '' };
  const investmentPoints = { points: [], assumptions: [] };
  const orderInfo = { rows: [], notes: [], summaryText: '', approxAmount: '', approxRatio: '' };
  const industry = { valueChain: [], drivers: '', constraints: '', paragraphs: [] };
  const financialsAnnual = { unit: '억원', rows: [], avgMargin: '', note: '', balanceSheet: '', balanceSheetTable: null };
  const financialsQuarterly = { quarterTitle: '', quarterItems: [], cumTitle: '', cumItems: [], table: null, paragraphs: [], coreTakeaway: '' };
  const scenarios = { bull: '', base: '', bear: '' };
  const valuation = { refPrice: null, currency: 'KRW', refPriceText: '', checkMetrics: [], notes: '' };
  const shareholders = { items: [], totalPct: null, text: '' };
  const risks = [];
  let summaryTable = null;
  let observationTable = null;
  const extraSubsections = [];

  for (const sub of subsections) {
    const rawBody = sub.lines.join('\n').trim();
    if (!rawBody) continue;
    const t = sub.title;
    const tbs = parseMarkdownTables(rawBody);
    const nonTableLines = stripTablesAndCode(rawBody)
      .split(/\r?\n/)
      .map(l => l.trim())
      .filter(l => l && !/^(?:출처|원문)\s*[:：]/.test(l) && !/^\[[^\]]+\]\(https?:\/\//.test(l) && !/^\*\*종합(?:\s*판단)?\s*[:：]/.test(l) && l !== '---');

    let handled = false;

    // 0. 분석 대상 및 기준 / 종합 판단 단독 섹션
    if (/^분석\s*대상\s*및\s*기준$/.test(t)) {
      handled = true;
      for (const l of nonTableLines) {
        const plain = cleanMd(l.replace(/^[-*]\s+/, ''));
        if (/주가\s*기준/.test(plain) && !valuation.refPrice) {
          const pr = extractStockPrice(plain);
          if (pr) {
            valuation.refPrice = pr.price;
            valuation.currency = pr.currency;
            valuation.refPriceText = pr.text;
          }
        }
        if (/핵심\s*촉매/.test(plain) && !catalyst) catalyst = plain.replace(/^핵심\s*촉매\s*[:：]\s*/, '');
        if (/데이터\s*우선순위/.test(plain) && !dataBasis) dataBasis = plain.replace(/^데이터\s*우선순위\s*[:：]\s*/, '');
      }
    }
    if (/^종합\s*판단$/.test(t)) {
      handled = true;
      if (!verdict) verdict = nonTableLines.map(cleanMd).join(' ');
    }

    // A. 선정 사유와 촉매 / 신규 수주 / 신규 계약 / 공시 이슈
    if (/선정\s*사유|신규\s*(?:수주|계약)|공급계약|촉매|공시\s*이슈/.test(t)) {
      handled = true;
      if (tbs.length > 0 && orderInfo.rows.length === 0) {
        orderInfo.rows = tbs[0].rows.map(r => ({ key: r[0] || '', value: r[1] || '' }));
      }
      for (const l of nonTableLines) {
        const hm = l.match(/^\*\*(?:해석|주의\s*사항)\s*[:：]?\*\*\s*(.+)/);
        if (hm) {
          orderInfo.notes.push(cleanMd(hm[1]));
        } else if (/^[-*]\s+/.test(l)) {
          const item = cleanMd(l.replace(/^[-*]\s+/, ''));
          const kv = item.match(/^(공시일|계약\s*상대방?|계약\s*내용|계약\s*금액|최근\s*매출액?\s*대비|계약\s*기간|대금\s*조건|지급\s*조건|자체\s*생산)\s*[:：]\s*(.+)/);
          if (kv) {
            orderInfo.rows.push({ key: kv[1], value: kv[2] });
          } else {
            orderInfo.notes.push(item);
          }
        } else if (!/^\*\*(?:해석|긍정\s*요인|주의\s*사항|중기\s*성장\s*가설|핵심\s*촉매)/.test(l)) {
          if (/^\d+\.\s+/.test(l)) {
            investmentPoints.points.push(cleanMd(l.replace(/^\d+\.\s+/, '')));
          } else {
            orderInfo.notes.push(cleanMd(l));
          }
        }
      }
      if ((!catalyst || catalyst.length < 18) && orderInfo.rows.length) {
        const partner = orderInfo.rows.find(r => /상대/.test(r.key))?.value || '';
        const item = orderInfo.rows.find(r => /내용/.test(r.key))?.value || '';
        const amt = orderInfo.rows.find(r => /금액/.test(r.key))?.value || '';
        const ratio = orderInfo.rows.find(r => /매출.*대비/.test(r.key))?.value || '';
        const built = [partner ? `${partner}향` : '', item, amt, ratio ? `(매출 대비 ${ratio})` : ''].filter(Boolean).join(' ');
        if (built) catalyst = built;
      }
    }

    // B. 기업 개요 및 주요 제품·포트폴리오 ('투자 개요' 제외)
    if ((/주요\s*제품|수익\s*창출/.test(t) || /기업\s*개요|포트폴리오|사업\s*구조|^기업\s*개요\s*및\s*사업/.test(t)) && !/투자\s*개요|관찰\s*지표/.test(t)) {
      handled = true;
      if (tbs.length > 0 && tbs[0].headers.length >= 3) {
        overview.productTable = tbs[0];
      }
      for (const l of nonTableLines) {
        const ess = l.match(/^\*\*(?:사업의\s*본질|사업\s*구조상\s*핵심|기술\s*차별화\s*단서)\s*[:：]\*\*\s*(.+)/);
        const compM = l.match(/^\*\*경쟁\s*구도\s*[:：]\*\*\s*(.+)/);
        const shInline = l.match(/^\*\*주주·?보호예수\s*[:：]\*\*\s*(.+)/);
        if (ess) {
          overview.essence += (overview.essence ? ' / ' : '') + cleanMd(ess[1]);
        } else if (compM) {
          industry.paragraphs.push(cleanMd(compM[1]));
        } else if (shInline) {
          const shTxt = cleanMd(shInline[1]);
          shareholders.text = shTxt;
          for (const seg of shTxt.split(/[,，]/)) {
            const m = seg.match(/(?:대표이사|최대주주)?\s*([가-힣A-Za-z0-9]+)\s+([0-9.]+)\s*%/);
            if (m && !/^(약|합계)$/.test(m[1])) shareholders.items.push({ name: m[1], pct: parseFloat(m[2]) });
          }
        } else if (/^[-*]\s+/.test(l)) {
          const itemTxt = l.replace(/^[-*]\s+/, '').trim();
          const kv = itemTxt.match(/^\*\*([^*:：]+)\s*[:：]?\*\*\s*[:：]?\s*(.+)/) || itemTxt.match(/^([^:：]{2,25})\s*[:：]\s*(.+)/);
          if (kv) {
            const k = cleanMd(kv[1]);
            const v = cleanMd(kv[2]);
            const isMetaBullet = /주요\s*제품|수요|매출\s*비중|최대주주|보호예수|생산|판매|고객|사업\s*특성/.test(k);
            const eokMatch = v.match(/([0-9,.]+)\s*억/);
            const pctMatch = v.match(/([0-9.]+)\s*%/);
            if (!isMetaBullet && (eokMatch || pctMatch)) {
              overview.productMix.push({
                name: k,
                desc: v,
                amountEok: eokMatch ? parseNum(eokMatch[1]) : null,
                sharePct: pctMatch ? parseNum(pctMatch[1]) : null
              });
            } else {
              overview.keyBullets.push({ key: k, value: v });
              if (/최대주주|보호예수/.test(k) && !shareholders.text) shareholders.text = v;
            }
          } else {
            overview.paragraphs.push(cleanMd(itemTxt));
          }
        } else if (!/매출\s*제품\s*구성|^주요\s*제품\s*[:：]?$/.test(l)) {
          const cleanedP = cleanMd(l);
          overview.paragraphs.push(cleanedP);
          if (overview.productMix.length === 0 && /억원\s*\([0-9.]+%\)/.test(cleanedP)) {
            const inlineRegex = /([가-힣A-Za-z0-9·()/+\s]{2,22}?)\s*매출은?\s*약?\s*([0-9,.]+)\s*억원\s*\(\s*약?\s*([0-9.]+)%\s*\)/g;
            let im;
            while ((im = inlineRegex.exec(cleanedP)) !== null) {
              const rawName = im[1].replace(/^.*(?:이며|이고|,)\s*/, '').trim();
              overview.productMix.push({
                name: rawName,
                desc: `${im[2]}억원 (${im[3]}%)`,
                amountEok: parseNum(im[2]),
                sharePct: parseNum(im[3])
              });
            }
          }
        }
      }
    }

    // C. 생산·공급망·판매 지역·수주잔고
    if (/생산|공급망|판매\s*지역/.test(t)) {
      handled = true;
      for (const l of nonTableLines) {
        const cleaned = l.replace(/^[-*]\s+/, '').trim();
        const kv = cleaned.match(/^\*\*([^*:：]+)\s*[:：]?\*\*\s*[:：]?\s*(.+)/) || cleaned.match(/^([^:：]{2,20})\s*[:：]\s*(.+)/);
        if (kv) {
          const key = cleanMd(kv[1]);
          const value = cleanMd(kv[2]);
          operations.items.push({ key, value });
          if (/수주잔고/.test(key)) {
            const bm = value.match(/수주잔고\s*약?\s*([0-9,.]+\s*억\s*원?)/);
            operations.backlog = bm ? bm[1] : value;
          }
        } else {
          operations.items.push({ key: '참고', value: cleanMd(cleaned) });
        }
      }
    }

    // D. 투자 포인트와 핵심 가정
    if (/투자\s*포인트|핵심\s*가정/.test(t) && !/신규\s*(?:계약|촉매)/.test(t)) {
      handled = true;
      let mode = 'points';
      for (const l of nonTableLines) {
        if (/^\*\*핵심\s*가정/.test(l)) { mode = 'assumptions'; continue; }
        if (/^\*\*긍정\s*요인/.test(l)) { mode = 'points'; continue; }
        if (/^\*\*핵심\s*촉매/.test(l)) continue;
        if (/^[-*]\s+(공시일|계약상대|계약내용|계약금액|최근\s*매출액\s*대비|계약기간|대금조건|자체생산)\s*[:：]/.test(l)) {
          const kv = cleanMd(l.replace(/^[-*]\s+/, '')).split(/\s*[:：]\s*/);
          orderInfo.rows.push({ key: kv[0], value: kv.slice(1).join(': ') });
          continue;
        }
        if (/^(?:[-*]|\d+\.)\s+/.test(l)) {
          const txt = cleanMd(l.replace(/^(?:[-*]|\d+\.)\s+/, ''));
          if (mode === 'assumptions') investmentPoints.assumptions.push(txt);
          else investmentPoints.points.push(txt);
          if (/계약금액|공급계약/.test(txt)) {
            const am = txt.match(/약?\s*([0-9,.]+\s*억\s*원?)/);
            const rm = txt.match(/약?\s*([0-9.]+\s*%)/);
            if (am && !orderInfo.approxAmount) orderInfo.approxAmount = am[1];
            if (rm && !orderInfo.approxRatio) orderInfo.approxRatio = rm[1];
          }
        } else {
          const plain = cleanMd(l);
          if (/수주잔고.*약?\s*([0-9,.]+\s*억\s*원?)/.test(plain) && !operations.backlog) {
            operations.backlog = plain.match(/수주잔고[^0-9]*([0-9,.]+\s*억\s*원?)/)[1];
          }
          investmentPoints.points.push(plain);
        }
      }
    }

    // E. 산업 현황·경쟁 구도·밸류체인 (Mermaid flowchart LR 포함)
    if ((/산업|경쟁|밸류체인/.test(t)) && !/생산/.test(t)) {
      handled = true;
      // Extract mermaid flowchart nodes if present
      const mermaidMatch = rawBody.match(/```mermaid[\s\S]*?flowchart[\s\S]*?```/);
      if (mermaidMatch && industry.valueChain.length === 0) {
        const nodes = [];
        const nodeRe = /\[([^\]]+)\]/g;
        let nm;
        while ((nm = nodeRe.exec(mermaidMatch[0])) !== null) {
          const label = cleanMd(nm[1]);
          if (!nodes.includes(label)) nodes.push(label);
        }
        if (nodes.length >= 3) industry.valueChain = nodes;
      }

      const driverItems = [];
      let inDriversList = false;
      for (const l of nonTableLines) {
        const plain = cleanMd(l);
        if (plain.includes('→')) {
          const cleanedChain = plain.replace(/^[-*]\s*밸류체인\s*[:：]\s*/, '');
          industry.valueChain = cleanedChain.split('→').map(s => s.replace(/\.$/, '').trim()).filter(Boolean);
          inDriversList = false;
        } else if (/성장\s*동인\s*[:：]/.test(plain)) {
          industry.drivers = plain.replace(/^.*성장\s*동인\s*[:：]\s*/, '');
          inDriversList = false;
        } else if (/성장\s*동인은\s*다음과\s*같다/.test(plain)) {
          inDriversList = true;
        } else if (/제약\s*요인\s*[:：]/.test(plain)) {
          industry.constraints = plain.replace(/^.*제약\s*요인\s*[:：]\s*/, '');
          inDriversList = false;
        } else if (inDriversList && /^(?:[-*]|\d+\.)\s+/.test(l)) {
          driverItems.push(cleanMd(l.replace(/^(?:[-*]|\d+\.)\s+/, '')));
        } else {
          inDriversList = false;
          if (/^다만\s+/.test(plain) && !industry.constraints) {
            industry.constraints = plain;
          } else if (!/^밸류체인\s*관점$/.test(plain)) {
            industry.paragraphs.push(plain.replace(/^[-*]\s+/, ''));
          }
        }
      }
      if (!industry.drivers && driverItems.length) {
        industry.drivers = driverItems.join(' · ');
      }
    }

    // F. 재무 안정성·현금흐름
    if (/안정성|현금흐름/.test(t)) {
      handled = true;
      if (tbs.length > 0) financialsAnnual.balanceSheetTable = tbs[0];
      const notes = nonTableLines.map(cleanMd).join(' ');
      if (notes) financialsAnnual.balanceSheet += (financialsAnnual.balanceSheet ? ' ' : '') + notes;
    }
    // G. 최근 5개년 / 연간 실적·재무 추이
    else if (/(?:실적|재무)\s*추이|5개년|연간.*(?:실적|재무)/.test(t) && !/분기\s*실적|분기\s*재무/.test(t)) {
      handled = true;
      if (/십억\s*달러|USD|미화\s*10억\s*달러/i.test(rawBody)) {
        financialsAnnual.unit = '십억 달러(USD)';
      }
      if (tbs.length > 0 && financialsAnnual.rows.length === 0) {
        const parsedRows = [];
        for (const r of tbs[0].rows) {
          const yearLabel = cleanMd(r[0]);
          const rev = parseNum(r[1]);
          const op = parseNum(r[2]);
          const ni = parseNum(r[3]);
          const margin = r[4] !== undefined && parseNum(r[4]) !== null
            ? parseNum(r[4])
            : (rev ? +((op / rev) * 100).toFixed(1) : null);

          if (/평균|합계/.test(yearLabel) || (rev === null && op === null)) {
            if (margin !== null) financialsAnnual.avgMargin = `${margin}%`;
            continue;
          }
          parsedRows.push({
            year: yearLabel,
            revenue: rev,
            opProfit: op,
            netIncome: ni,
            opMargin: margin,
            isYtd: /월|분기|Q|누적/i.test(yearLabel)
          });
        }
        if (parsedRows.length > 0) financialsAnnual.rows = parsedRows;
      }
      for (const l of nonTableLines) {
        const plain = cleanMd(l);
        if (!plain || /^※|^그래프|^재무\s*추이\(|^최근\s*5개년\s*연결\s*실적/.test(plain)) continue;
        if (/자산\s*약?\s*[0-9,.]+억|부채비율/.test(plain)) {
          financialsAnnual.balanceSheet += (financialsAnnual.balanceSheet ? ' ' : '') + plain;
        } else if (!/^연결\s*기준|^단위\s*[:：]/.test(plain)) {
          financialsAnnual.note += (financialsAnnual.note ? ' ' : '') + plain;
        }
      }
    }

    // H. 최근 분기 실적 / 분기 영업이익과 원인 분석
    if (/분기/.test(t) && !/^최근\s*5개년\s*연간\s*및\s*분기\s*재무$/.test(t)) {
      handled = true;
      if (tbs.length > 0 && !financialsQuarterly.table) {
        financialsQuarterly.table = tbs[0];
      }
      let mode = 'q';
      for (const l of nonTableLines) {
        const plain = cleanMd(l);
        if (/5년\s*분기\s*시계열\s*한계/.test(plain)) continue;
        if (/누적/.test(plain) && plain.endsWith(':')) {
          mode = 'cum';
          financialsQuarterly.cumTitle = plain.replace(/:$/, '');
        } else if (/분기/.test(plain) && plain.endsWith(':')) {
          mode = 'q';
          financialsQuarterly.quarterTitle = plain.replace(/:$/, '');
        } else if (/^(?:[-*]|\d+\.)\s+/.test(l)) {
          const item = cleanMd(l.replace(/^(?:[-*]|\d+\.)\s+/, ''));
          if (mode === 'q') financialsQuarterly.quarterItems.push(item);
          else financialsQuarterly.cumItems.push(item);
        } else if (/\*\*(?:핵심\s*)?해석\s*[:：]\*\*/.test(l)) {
          financialsQuarterly.coreTakeaway = cleanMd(l.replace(/.*\*\*(?:핵심\s*)?해석\s*[:：]\*\*\s*/, ''));
        } else if (!/^실적\s*해석$|^후속\s*공시에서\s*확인할\s*사항$/.test(plain)) {
          financialsQuarterly.paragraphs.push(plain);
        }
      }
      if (!financialsQuarterly.coreTakeaway && financialsQuarterly.paragraphs.length) {
        financialsQuarterly.coreTakeaway = financialsQuarterly.paragraphs[financialsQuarterly.paragraphs.length - 1];
      }
    }

    // I. 전망과 시나리오 (요약 섹션 내 긍정/부정 시나리오도 함께 지원)
    if (/전망|시나리오|요약\s*및\s*투자/.test(t)) {
      let curScen = '';
      for (const l of nonTableLines) {
        if (/^\*\*긍정\s*(?:시나리오|요인)\*\*/.test(l)) { curScen = 'bull'; handled = true; continue; }
        if (/^\*\*(?:부정|주의|부정·확인)\s*(?:시나리오|요인)\*\*/.test(l)) { curScen = 'bear'; handled = true; continue; }
        if (/^\*\*향후\s*확인\s*지표\*\*/.test(l)) { curScen = 'check'; handled = true; continue; }

        if (/긍정\s*시나리오|주요\s*상승\s*변수/.test(l)) {
          handled = true;
          scenarios.bull = cleanMd(l.replace(/^[-*]\s*\*\*(?:긍정\s*시나리오|주요\s*상승\s*변수)\s*[:：]?\*\*\s*/, ''));
        } else if (/기준\s*시나리오|전망\s*구분|전망\s*원칙/.test(l) && !/밸류에이션/.test(l)) {
          handled = true;
          scenarios.base = cleanMd(l.replace(/^[-*]\s*/, '').replace(/^(?:기준\s*시나리오|전망\s*구분|전망\s*원칙)\s*[:：]\s*/, ''));
        } else if (/부정\s*시나리오|주요\s*하락\s*변수/.test(l)) {
          handled = true;
          scenarios.bear = cleanMd(l.replace(/^[-*]\s*\*\*(?:부정\s*시나리오|주요\s*하락\s*변수)\s*[:：]?\*\*\s*/, ''));
        } else if (curScen === 'bull' && /^[-*]\s+/.test(l)) {
          const item = cleanMd(l.replace(/^[-*]\s+/, ''));
          scenarios.bull += (scenarios.bull ? ' / ' : '') + item;
        } else if (curScen === 'bear' && /^[-*]\s+/.test(l)) {
          const item = cleanMd(l.replace(/^[-*]\s+/, ''));
          scenarios.bear += (scenarios.bear ? ' / ' : '') + item;
        } else if (curScen === 'check' && /^(?:[-*]|\d+\.)\s+/.test(l)) {
          risks.push({
            id: `chk_sub_${date}_${risks.length}`,
            category: '확인 지표',
            content: cleanMd(l.replace(/^(?:[-*]|\d+\.)\s+/, '')),
            checked: false,
            note: ''
          });
        } else if (/^전망\s*변수$/.test(t) && /^[-*]\s+/.test(l)) {
          handled = true;
          const item = cleanMd(l.replace(/^[-*]\s+/, ''));
          scenarios.base += (scenarios.base ? ' · ' : '') + item;
        }
      }
    }

    // J. 밸류에이션과 주가
    if (/밸류에이션|주가/.test(t)) {
      handled = true;
      for (const l of nonTableLines) {
        if (/긍정\s*시나리오|기준\s*시나리오|부정\s*시나리오|주요\s*상승\s*변수|주요\s*하락\s*변수|전망\s*구분|전망\s*원칙/.test(l)) continue;
        const plain = cleanMd(l.replace(/^[-*]\s+/, ''));
        if (/^[-*]\s+/.test(l)) valuation.checkMetrics.push(plain);
        else valuation.notes += (valuation.notes ? ' ' : '') + plain;
        if (!valuation.refPrice) {
          const pr = extractStockPrice(plain);
          if (pr) {
            valuation.refPrice = pr.price;
            valuation.currency = pr.currency;
            valuation.refPriceText = pr.text;
          }
        }
      }
    }

    // K. 지배구조·주주·지분·보호예수 (3.7 주주·기업 데이터 및 투자 체크리스트 병합 섹션도 지원)
    if (/주주|지분|지배구조|보호예수/.test(t)) {
      handled = true;
      const joined = nonTableLines.map(cleanMd).join(' ');
      shareholders.text = joined;
      const totM = joined.match(/합계(?:는|가|\s*[:：])?\s*약?\s*([0-9.]+)\s*%/);
      if (totM) shareholders.totalPct = parseFloat(totM[1]);

      const beforeTotal = joined.split(/최대주주\s*및\s*특수관계인\s*합계|특수관계인[을\s]*포함[^0-9]*합계|합계는|합계가/)[0] || joined;
      const shRe = /(?:최대주주는?|배우자|아들|딸|자녀)?\s*[:：]?\s*((?:㈜|\(주\))?[가-힣A-Za-z0-9]+(?:\s*등기임원)?)(?:로|으로)?\s+([0-9.]+)\s*%/g;
      let sm;
      while ((sm = shRe.exec(joined)) !== null) {
        const name = sm[1].replace(/^(?:㈜|\(주\))/, '').trim();
        const pct = parseFloat(sm[2]);
        if (!/^(약|총|합계|지분|기준|보유|발행주식의|매출의)$/.test(name) && !shareholders.items.some(x => x.name === name)) {
          if (pct !== shareholders.totalPct || shareholders.items.length === 0) {
            shareholders.items.push({ name, pct });
          }
        }
      }
      if (!shareholders.totalPct && shareholders.items.length === 1) {
        shareholders.totalPct = shareholders.items[0].pct;
      }

      // If this subsection ALSO contains a checklist table (e.g. "3.7 주주·기업 데이터 및 투자 체크리스트")
      if (tbs.length > 0) {
        tbs[0].rows.forEach((r, idx) => {
          risks.push({
            id: `sh_chk_${date}_${idx}`,
            category: r[0] || '확인 지표',
            content: r[1] || '',
            checked: false,
            note: ''
          });
        });
      }
    }

    // L. 리스크 요인 / 체크포인트
    if (/리스크|체크포인트|체크리스트/.test(t) && !/주주/.test(t)) {
      handled = true;
      if (tbs.length > 0) {
        tbs[0].rows.forEach((r, idx) => {
          const cat = r[0] || '리스크';
          const detail = r.length >= 3 && r[2] ? `${r[1]} (확인 지표: ${r[2]})` : (r[1] || '');
          risks.push({
            id: `risk_${date}_${idx}`,
            category: cat,
            content: detail,
            checked: false,
            note: ''
          });
        });
      }
      for (const l of nonTableLines) {
        if (/^(?:[-*]|\d+\.)\s+/.test(l) && !/긍정|부정/.test(l)) {
          // Avoid duplicating scenario bullets already captured in 3.8 요약 및 투자 체크리스트
          if (!/요약\s*및\s*투자\s*체크/.test(t) || /^\d+\./.test(l)) {
            risks.push({
              id: `risk_${date}_${risks.length}`,
              category: '핵심 리스크',
              content: cleanMd(l.replace(/^(?:[-*]|\d+\.)\s+/, '')),
              checked: false,
              note: ''
            });
          }
        }
      }
    }

    // M. 요약 및 투자 개요 / 관찰 지표
    if (/요약|투자\s*개요|관찰\s*지표/.test(t) && !/체크리스트/.test(t)) {
      handled = true;
      if (tbs.length > 0) {
        const hdrJoined = tbs[0].headers.join(' ');
        if (/긍정\s*신호|경계\s*신호/.test(hdrJoined)) {
          observationTable = tbs[0];
          tbs[0].rows.forEach((r, idx) => {
            risks.push({
              id: `obs_${date}_${idx}`,
              category: r[0] || '관찰 지표',
              content: `긍정: ${r[1] || '-'} / 경계: ${r[2] || '-'}`,
              checked: false,
              note: ''
            });
          });
        } else {
          summaryTable = tbs[0];
          if (!valuation.refPrice) {
            const priceRow = tbs[0].rows.find(r => /주가/.test(r[0]));
            if (priceRow) {
              const pr = extractStockPrice(priceRow[1]);
              if (pr) {
                valuation.refPrice = pr.price;
                valuation.currency = pr.currency;
                valuation.refPriceText = pr.text;
              }
            }
          }
        }
      }
    }

    if (!handled) {
      extraSubsections.push({ title: t, tables: tbs, lines: nonTableLines });
    }
  }

  // 5. Global Checklist, Sources, and Appendix Updates ("## 업데이트 ...") after company section
  const extraChecks = [];
  const sourceMap = new Map();
  for (const lnk of extractLinksFromText(sectionMd)) sourceMap.set(lnk.url, lnk);

  let globalSection = '';
  const PURE_MACRO_RE = /^(?:FOMC|브로드컴|KOSPI\s*외국인|미국\s*금리|글로벌\s*기술주\s*조정|LG씨엔에스)/i;

  for (let i = endIdx; i < lines.length; i++) {
    const l = lines[i].trim();
    if (/^##\s+.*체크리스트/.test(l)) globalSection = 'check';
    else if (/^##\s+.*출처/.test(l)) globalSection = 'src';
    else if (/^##\s+업데이트/.test(l)) globalSection = 'update';
    else if (/^##\s+/.test(l)) globalSection = '';

    if (globalSection === 'check' && /^-\s*\[[ xX]\]/.test(l)) {
      const txt = cleanMd(l.replace(/^-\s*\[[ xX]\]\s*/, ''));
      const mentionsCompany = txt.includes(companyName) || (ticker !== '000000' && txt.includes(ticker));
      if (mentionsCompany || !PURE_MACRO_RE.test(txt)) {
        extraChecks.push({
          id: `chk_${date}_${extraChecks.length}`,
          category: '체크리스트',
          content: txt,
          checked: /^-\s*\[[xX]\]/.test(l),
          note: ''
        });
      }
    } else if (globalSection === 'src') {
      for (const lnk of extractLinksFromText(l)) {
        const isMacroNews = /reuters\.com|apnews\.com|federalreserve\.gov|broadcom\.com|bls\.gov|en\.yna\.co\.kr|en\.sedaily\.com|briefick\.com|fidelity\.com/i.test(lnk.url);
        const isCompanyRelated =
          lnk.title.toLowerCase().includes(companyName.toLowerCase()) ||
          lnk.url.toLowerCase().includes(ticker.toLowerCase()) ||
          /dart\.fss|opendart|sec\.gov|investor\.nvidia|samara\.kr|kind\.krx|hankyung\.com|goinsider|samchinote|awakeplus|bosoop|hites|specialtimes|kokstock|kstocklab|todaystk|samsungpop|sti\.co\.kr|nicebizline|kiwoom/i.test(lnk.url);
        if (isCompanyRelated && !isMacroNews) sourceMap.set(lnk.url, lnk);
      }
    } else if (globalSection === 'update') {
      // Capture updated stock price (e.g. NVIDIA $130.87) or links from appendix update
      if (!valuation.refPrice && (l.includes(companyName) || l.includes(ticker) || /\$[0-9]/.test(l))) {
        const pr = extractStockPrice(l);
        if (pr) {
          valuation.refPrice = pr.price;
          valuation.currency = pr.currency;
          valuation.refPriceText = pr.text;
          valuation.notes += (valuation.notes ? ' ' : '') + cleanMd(l);
        }
      }
      for (const lnk of extractLinksFromText(l)) {
        if (/sec\.gov|yahoo\.com|nvidia\.com|dart\.fss/i.test(lnk.url)) sourceMap.set(lnk.url, lnk);
      }
    }
  }

  const shortSourceLabel = filename
    ? filename.replace(/^\d{4}-\d{2}-\d{2}_?/, '').replace(/\.(md|markdown)$/i, '')
    : '';

  return {
    companyName,
    ticker,
    market,
    snapshot: {
      snapshotId: filename ? `${date}__${filename}` : date,
      date,
      sourceFile: filename,
      sourceLabel: shortSourceLabel,
      marketSummary,
      catalyst,
      dataBasis,
      overview,
      operations,
      investmentPoints,
      orderInfo,
      industry,
      financialsAnnual,
      financialsQuarterly,
      scenarios,
      valuation,
      shareholders,
      risks: [...extraChecks, ...risks],
      summaryTable,
      observationTable,
      extraSubsections,
      verdict,
      sources: Array.from(sourceMap.values()),
      rawMarkdown: sectionMd
    }
  };
}

function scoreSnapshotRichness(s) {
  let score = 0;
  if (s.valuation?.refPrice) score += 10;
  score += (s.orderInfo?.rows?.length || 0) * 2;
  score += (s.shareholders?.items?.length || 0) * 2;
  score += (s.financialsAnnual?.rows?.length || 0);
  score += (s.overview?.productMix?.length || 0) * 2;
  if (s.overview?.productTable) score += 4;
  if (s.financialsQuarterly?.table) score += 4;
  return score;
}

function buildArchive() {
  fs.mkdirSync(BRIEFINGS_DIR, { recursive: true });
  fs.mkdirSync(OUT_DIR, { recursive: true });

  let manualData = { companies: {} };
  if (fs.existsSync(UPDATES_FILE)) {
    try {
      const raw = JSON.parse(fs.readFileSync(UPDATES_FILE, 'utf8'));
      if (Array.isArray(raw.companies)) {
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
      console.log(`ℹ️ [${file}] 기업 분석 섹션 없음 — 건너뜀`);
      continue;
    }

    const { companyName, ticker, market, snapshot } = parsed;
    const key = ticker && ticker !== '000000' ? ticker : companyName;

    if (!companiesMap.has(key)) {
      const defaultSector = /NASDAQ|NYSE/i.test(market)
        ? `${market} · 글로벌 AI/테크`
        : (market ? `${market} · 반도체/IT 장비` : '반도체 · IT 장비/인프라');
      companiesMap.set(key, {
        id: key,
        name: companyName,
        ticker,
        sector: defaultSector,
        stance: '관찰 중',
        currentPrice: snapshot.valuation?.refPrice || null,
        currency: snapshot.valuation?.currency || 'KRW',
        tags: [],
        snapshots: [],
        followUps: []
      });
    }

    const comp = companiesMap.get(key);
    const existIdx = comp.snapshots.findIndex(s => s.snapshotId === snapshot.snapshotId);
    if (existIdx >= 0) comp.snapshots[existIdx] = snapshot;
    else comp.snapshots.push(snapshot);

    if (snapshot.valuation?.refPrice && !comp.currentPrice) {
      comp.currentPrice = snapshot.valuation.refPrice;
      comp.currency = snapshot.valuation.currency || 'KRW';
    }
  }

  for (const [key, comp] of companiesMap.entries()) {
    comp.snapshots.sort((a, b) => {
      const d = b.date.localeCompare(a.date);
      if (d !== 0) return d;
      return scoreSnapshotRichness(b) - scoreSnapshotRichness(a);
    });

    if (!comp.currentPrice) {
      const withPrice = comp.snapshots.find(s => s.valuation?.refPrice);
      if (withPrice) {
        comp.currentPrice = withPrice.valuation.refPrice;
        comp.currency = withPrice.valuation.currency || 'KRW';
      }
    }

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
          const targetSnap = comp.snapshots.find(
            s => (ovSnap.snapshotId && s.snapshotId === ovSnap.snapshotId) || s.date === ovSnap.date
          );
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
    const cmp = db.localeCompare(da);
    return cmp !== 0 ? cmp : a.name.localeCompare(b.name, 'ko');
  });

  const archivePayload = {
    version: 3,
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

  console.log(`✅ 빌드 완료: 브리핑 ${mdFiles.length}개 -> 기업 ${companies.length}종목 아카이브 생성`);
}

buildArchive();
