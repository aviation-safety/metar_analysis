// 붙여넣기/파일 입력 파서: AMO 웹 표(TSV) · CSV · METAR 원문 · 우리 JSON. DOM 없음.
const OKTA = { FEW: 2, SCT: 4, BKN: 6, OVC: 8 };
const num = (s, f = parseFloat) => { s = String(s ?? '').replace(/,/g, '').trim(); if (!s || s === '-' || s === '/') return null; const v = f(s); return Number.isFinite(v) ? v : null; };
const pair = (s) => { const [a, b] = String(s ?? '').split('/'); return [(a ?? '').trim(), (b ?? '').trim()]; };

/** 'DDHHMMZ' 목록을 (최신→과거 순으로 정렬된 상태로) 실제 시각(ms)으로 복원. anchor: 최신 행이 넘지 않는 기준 시각 */
export function assignDates(items, anchor = new Date()) {
  const mins = (o) => (+o.slice(0, 2)) * 1440 + (+o.slice(2, 4)) * 60 + (+o.slice(4, 6));
  // 순서 감지: 최신→과거(내림차순)인지 판정
  let desc = 0, asc = 0;
  for (let k = 1; k < items.length; k++) {
    const d = mins(items[k].obs) - mins(items[k - 1].obs);
    if (Math.abs(d) > 21 * 1440) continue; // 월 경계
    if (d < 0) desc++; else if (d > 0) asc++;
  }
  const rev = asc > desc;
  const seq = rev ? [...items].reverse() : items;
  let y = anchor.getUTCFullYear(), m = anchor.getUTCMonth(), prev = null;
  seq.forEach((it, idx) => {
    const cur = mins(it.obs);
    const mk = () => Date.UTC(y, m, +it.obs.slice(0, 2), +it.obs.slice(2, 4), +it.obs.slice(4, 6));
    if (idx === 0) { if (mk() > anchor.getTime() + 2 * 3600e3) { m--; } }
    else if (cur - prev > 21 * 1440) m--;
    if (m < 0) { m = 11; y--; }
    prev = cur;
    it.ms = mk();
  });
  return items;
}

function rowFromCells(c) {
  const a = c.findIndex((x) => /^\d{6}Z$/.test(String(x).trim()));
  if (a < 1 || c.length < a + 11) return null; // 꼬리 빈 셀은 잘려 있을 수 있음
  const g = (k) => c[a + k] ?? '';
  const [spd, gust] = pair(g(2));
  const dirS = String(g(1)).trim().toUpperCase();
  const layers = [6, 7, 8, 9].map((k) => { const [am, ba] = pair(g(k)); const A = num(am, parseInt), B = num(ba, parseInt); return B == null ? null : { amt: A ?? 4, base: B }; });
  return {
    obs: String(c[a]).trim(), type: /SPECI/i.test(c[a - 1]) ? 'SPECI' : 'METAR',
    wdir: num(dirS, parseInt), vrb: dirS === 'VRB' || num(dirS, parseInt) == null,
    wspd: num(spd, parseInt) ?? 0, gust: num(gust.replace(/^G/i, ''), parseInt),
    vis: num(g(3), parseInt), wx: String(g(4)).trim().split(/\s+/).filter(Boolean),
    cover: num(g(5), parseInt), layers, temp: num(g(10)), qnh: num(g(11)), precip: num(g(12)), snow: num(g(13)),
  };
}

export function parseCSV(text, delim = ',') {
  const rows = []; let row = [], cell = '', q = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (q) { if (ch === '"') { if (text[i + 1] === '"') { cell += '"'; i++; } else q = false; } else cell += ch; }
    else if (ch === '"') q = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') { if (ch === '\r' && text[i + 1] === '\n') i++; row.push(cell); rows.push(row); row = []; cell = ''; }
    else cell += ch;
  }
  if (cell || row.length) { row.push(cell); rows.push(row); }
  return rows;
}

export function parseTable(text, delim, anchor) {
  const items = parseCSV(text, delim).map((c) => rowFromCells(c.map((s) => s.trim()))).filter(Boolean);
  if (!items.length) return { records: [], icao: null };
  assignDates(items, anchor);
  const first = parseCSV(text, delim).find((c) => /\((\w{4})\)/.test(c[0] || ''));
  const icao = first ? first[0].match(/\((\w{4})\)/)[1] : null;
  return { records: items.map(finish), icao };
}

function finish(it) {
  const { obs, ...r } = it;
  r.t = new Date(it.ms).toISOString().slice(0, 16) + 'Z';
  return r;
}

const WX = /^[-+]?(VC)?(MI|BC|PR|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)+$/;
export function parseMetarText(text, anchor = new Date()) {
  const re = /(?:\b(METAR|SPECI)\s+)?(?:COR\s+)?\b([A-Z]{4})\s+(\d{6}Z)/g;
  const hits = [...text.matchAll(re)];
  const items = [];
  hits.forEach((h, k) => {
    const body = text.slice(h.index + h[0].length, hits[k + 1] ? hits[k + 1].index : undefined).split('=')[0];
    const toks = body.trim().split(/\s+/).filter(Boolean);
    const r = { obs: h[3], icao: h[2], type: (h[1] || 'METAR').toUpperCase(), wdir: null, vrb: false, wspd: 0, gust: null, vis: null, wx: [], layers: [], cover: 0, temp: null, qnh: null };
    for (const t of toks) {
      let m;
      if (/^(TEMPO|BECMG|RMK|NOSIG|FM\d|PROB)/.test(t)) { if (t !== 'NOSIG') break; continue; }
      if ((m = t.match(/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/))) {
        const k = m[4] === 'MPS' ? 1.94384 : 1;
        r.vrb = m[1] === 'VRB'; r.wdir = r.vrb ? null : +m[1]; r.wspd = Math.round(+m[2] * k); r.gust = m[3] ? Math.round(+m[3] * k) : null;
      } else if (t === 'CAVOK') { r.vis = 10000; }
      else if (r.vis == null && /^\d{4}$/.test(t)) r.vis = +t === 9999 ? 10000 : +t;
      else if ((m = t.match(/^(M?)(\d+)(?:\/(\d+))?SM$/))) r.vis = Math.round((+m[2] / (m[3] ? +m[3] : 1)) * 1609 * (m[1] ? 0.9 : 1));
      else if ((m = t.match(/^(FEW|SCT|BKN|OVC)(\d{3})(CB|TCU)?$/))) r.layers.push({ amt: OKTA[m[1]], base: +m[2] });
      else if ((m = t.match(/^VV(\d{3})$/))) r.layers.push({ amt: 8, base: +m[1] });
      else if (WX.test(t)) r.wx.push(t);
      else if ((m = t.match(/^(M?\d{2})\/(M?\d{2})?$/))) r.temp = +m[1].replace('M', '-');
      else if ((m = t.match(/^Q(\d{4})$/))) r.qnh = +m[1];
      else if ((m = t.match(/^A(\d{4})$/))) r.qnh = Math.round(+m[1] * 3.38639) / 10;
    }
    r.layers = r.layers.slice(0, 4);
    r.cover = Math.max(0, ...r.layers.map((l) => l.amt));
    while (r.layers.length < 4) r.layers.push(null);
    items.push(r);
  });
  if (!items.length) return { records: [], icao: null };
  assignDates(items, anchor);
  return { records: items.map(finish), icao: items[0].icao };
}

/** 자동 판별 파서. 반환: {format, records, icao, error?} */
export function parseAny(text, opts = {}) {
  const anchor = opts.anchor || new Date();
  const s = String(text || '').replace(/^\s*\n/, '').replace(/[\r\n]+$/, '');
  if (!s.trim()) return { format: '-', records: [], icao: null, error: '입력이 비어 있습니다.' };
  const s0 = s.trimStart();
  if (s0[0] === '{' || s0[0] === '[') {
    try {
      const j = JSON.parse(s); const recs = Array.isArray(j) ? j : j.records;
      if (Array.isArray(recs) && recs.length) return { format: 'JSON', records: recs, icao: j.icao || null };
    } catch { /* fallthrough */ }
  }
  if (/\b[A-Z]{4}\s+\d{6}Z\s+(VRB|\d{3})\d{2,3}(G\d+)?(KT|MPS)\b|\bCAVOK\b/.test(s) && !/\t/.test(s.split('\n')[0] || '')) {
    const r = parseMetarText(s, anchor); if (r.records.length) return { format: 'METAR 원문', ...r };
  }
  const delim = s.includes('\t') ? '\t' : ',';
  const r = parseTable(s, delim, anchor);
  if (r.records.length) return { format: delim === '\t' ? 'TSV (웹 표)' : 'CSV', ...r };
  return { format: '?', records: [], icao: null, error: '인식 가능한 행이 없습니다. (METAR 원문 / AMO 표 복사 / CSV 형식을 확인하세요)' };
}
