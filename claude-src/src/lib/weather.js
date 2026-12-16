// 순수 계산 모듈 (DOM 없음): 정규화 · 보간 · 파생 분석 · 스마트 핀 · 태양 위치
import { runwayEnds } from './airports.js';

export const rad = (d) => (d * Math.PI) / 180;
export const deg = (r) => (r * 180) / Math.PI;
export const lerp = (a, b, f) => a + (b - a) * f;
export const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
export const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };
export const angDiff = (a, b) => ((((b - a) % 360) + 540) % 360) - 180;
export const lerpAngle = (a, b, f) => (((a + angDiff(a, b) * f) % 360) + 360) % 360;
export const OKTA_NAME = (o) => (o >= 7.5 ? 'OVC' : o >= 4.5 ? 'BKN' : o >= 2.5 ? 'SCT' : o > 0.2 ? 'FEW' : '---');

/* ---------- 정규화 ---------- */
const PRECIP = /(DZ|RA|SN|SG|PL|GR|GS|UP)/;
export function precipOf(wx) {
  let best = 0, snow = 0;
  for (const w of wx || []) {
    const m = w.match(/(DZ|RA|SN|SG|PL|GR|GS|UP|TS|SH)/g);
    if (!m) continue;
    let v = 0;
    for (const c of m) v = Math.max(v, { DZ: 0.35, RA: 0.8, SN: 0.7, SG: 0.5, PL: 0.7, GR: 1, GS: 0.8, UP: 0.5, TS: 1.2, SH: 0.8 }[c]);
    if (w.startsWith('-')) v *= 0.55; else if (w.startsWith('+')) v *= 1.5;
    if (PRECIP.test(w)) { if (v > best) best = v; if (/SN|SG/.test(w)) snow = Math.max(snow, v); }
  }
  return { pr: best, ps: snow };
}
export function fogOf(wx, vis) {
  let f = vis == null ? 0 : clamp(1 - vis / 10000, 0, 1);
  for (const w of wx || []) {
    if (/FG/.test(w)) f = Math.max(f, w.startsWith('BC') || w.startsWith('MI') ? 0.7 : 1);
    else if (/BR/.test(w)) f = Math.max(f, 0.5);
    else if (/HZ|FU|DU|SA/.test(w)) f = Math.max(f, 0.3);
  }
  return f;
}
export const ceilingOf = (layers) => {
  let c = null;
  for (const l of layers) if (l && l.base != null && (l.amt ?? 4) >= 4.5) c = c == null ? l.base * 100 : Math.min(c, l.base * 100);
  return c;
};

export function prepareRecords(raw) {
  const seen = new Map();
  for (const r of raw) {
    const ms = r.ms ?? Date.parse(r.t);
    if (!Number.isFinite(ms)) continue;
    const key = ms + (r.type || 'METAR');
    seen.set(key, { ...r, ms, type: r.type || 'METAR' });
  }
  const recs = [...seen.values()].sort((a, b) => a.ms - b.ms || (a.type === 'SPECI') - (b.type === 'SPECI'));
  let lastDir = null, lastP = null;
  for (const r of recs) {
    r.wspd = r.wspd ?? 0; r.gust = r.gust ?? null; r.wx = r.wx || [];
    r.layers = [0, 1, 2, 3].map((i) => { const l = (r.layers || [])[i]; return l && l.base != null ? { amt: l.amt ?? 4, base: l.base } : null; });
    r.cover = r.cover ?? Math.max(0, ...r.layers.map((l) => (l ? l.amt : 0)));
    if (r.wdir == null) r.wdir = lastDir; else lastDir = r.wdir;
    if (r.qnh == null) r.qnh = lastP; else lastP = r.qnh;
    r.vis = r.vis ?? 10000;
  }
  const firstDir = recs.find((r) => r.wdir != null)?.wdir ?? 0;
  const firstP = recs.find((r) => r.qnh != null)?.qnh ?? 1013;
  for (const r of recs) { if (r.wdir == null) r.wdir = firstDir; if (r.qnh == null) r.qnh = firstP; }
  for (const r of recs) { Object.assign(r, precipOf(r.wx)); r.fog = fogOf(r.wx, r.vis); r.ceil = ceilingOf(r.layers); }
  return recs;
}

/* ---------- 시계열 보간 ---------- */
export function sampleAt(recs, ms) {
  const n = recs.length;
  if (!n) return null;
  let lo = 0, hi = n - 1;
  if (ms <= recs[0].ms) lo = hi = 0; else if (ms >= recs[n - 1].ms) lo = hi = n - 1;
  else { while (hi - lo > 1) { const m = (lo + hi) >> 1; if (recs[m].ms <= ms) lo = m; else hi = m; } }
  const a = recs[lo], b = recs[hi];
  const f = a === b ? 0 : clamp((ms - a.ms) / (b.ms - a.ms), 0, 1);
  const layers = [0, 1, 2, 3].map((k) => {
    const A = a.layers[k], B = b.layers[k];
    if (A && B) return { amt: lerp(A.amt, B.amt, f), base: lerp(A.base, B.base, f) };
    if (A) return { amt: A.amt * (1 - f), base: A.base };
    if (B) return { amt: B.amt * f, base: B.base };
    return null;
  });
  const ga = a.gust ?? a.wspd, gb = b.gust ?? b.wspd;
  const W = {
    ms, i: lo, f, rec: a, next: b, exact: f < 0.02 ? a : f > 0.98 ? b : null,
    wdir: lerpAngle(a.wdir, b.wdir, f), wspd: lerp(a.wspd, b.wspd, f),
    gustSpd: lerp(ga, gb, f), gustAdd: Math.max(0, lerp(ga - a.wspd, gb - b.wspd, f)),
    vis: lerp(a.vis, b.vis, f), temp: a.temp == null || b.temp == null ? (a.temp ?? b.temp) : lerp(a.temp, b.temp, f),
    qnh: lerp(a.qnh, b.qnh, f), cover: lerp(a.cover, b.cover, f),
    pr: lerp(a.pr, b.pr, f), ps: lerp(a.ps, b.ps, f), fog: lerp(a.fog, b.fog, f),
    layers, kstHour: ((((ms + 9 * 3600e3) / 3600e3) % 24) + 24) % 24,
    wx: f < 0.5 ? a.wx : b.wx, vrb: f < 0.5 ? a.vrb : b.vrb,
  };
  W.ceil = ceilingOf(layers) ;
  W.cat = flightCategory(W.vis, W.ceil);
  return W;
}

/* ---------- 파생 분석 ---------- */
// 미국 FAA 기준: VFR / MVFR / IFR (+ LIFR 은 IFR 의 하위 등급으로 표기)
export function flightCategory(visM, ceilFt) {
  const v = visM >= 8000 ? 0 : visM >= 4800 ? 1 : visM >= 1600 ? 2 : 3; // 5SM / 3SM / 1SM
  const c = ceilFt == null || ceilFt > 3000 ? 0 : ceilFt >= 1000 ? 1 : ceilFt >= 500 ? 2 : 3;
  const lv = Math.max(v, c);
  return { lv, name: ['VFR', 'MVFR', 'IFR', 'LIFR'][lv], base: ['VFR', 'MVFR', 'IFR', 'IFR'][lv], visLv: v, ceilLv: c, limiting: v > c ? 'VIS' : c > v ? 'CIG' : v === 0 ? '-' : 'VIS+CIG' };
}
export const CAT_COLOR = ['#00e5ff', '#4aa8ff', '#ffb300', '#ff3b5c'];

export function runwayWinds(ap, wdir, wspd, gustSpd) {
  return runwayEnds(ap).map((e) => {
    const d = rad(angDiff(e.hdg, wdir)); // 양수: 바람이 오른쪽에서
    const hw = wspd * Math.cos(d), xw = wspd * Math.sin(d);
    const ghw = gustSpd * Math.cos(d), gxw = gustSpd * Math.sin(d);
    return { ...e, hw, xw, ghw, gxw };
  });
}
export function recommendRunway(list, spd) {
  if (spd < 3) return { calm: true, best: null };
  let best = null, sc = -1e9;
  for (const e of list) { const s = e.hw - 0.6 * Math.abs(e.xw); if (s > sc) { sc = s; best = e; } }
  return { calm: false, best };
}

export function windShift(recs, i) {
  if (i <= 0) return null;
  const a = recs[i - 1], b = recs[i];
  const d = angDiff(a.wdir, b.wdir);
  return Math.abs(d) >= 45 && Math.max(a.wspd, b.wspd) >= 6 && !a.vrb && !b.vrb ? d : null;
}

export function tendency(recs, i) {
  const r = recs[i];
  let j = i; while (j > 0 && r.ms - recs[j].ms < 3 * 3600e3 - 1) j--;
  const p = recs[j];
  const hrs = (r.ms - p.ms) / 3600e3;
  if (hrs < 0.4) return { hrs: 0, dP: 0, dT: 0, p3: 0, t3: 0, tags: [{ t: 'INSUFFICIENT HISTORY', c: 'dim' }], ref: p };
  const dP = r.qnh - p.qnh, dT = r.temp != null && p.temp != null ? r.temp - p.temp : 0;
  const p3 = (dP / hrs) * 3, t3 = (dT / hrs) * 3;
  const tags = [];
  if (p3 <= -4) tags.push({ t: 'RAPID FALL · DEEPENING LOW', c: 'rd' });
  else if (p3 <= -2) tags.push({ t: 'FALLING · TROUGH/FRONT APPROACHING', c: 'am' });
  else if (p3 >= 4) tags.push({ t: 'RAPID RISE · STRONG RIDGING', c: 'am' });
  else if (p3 >= 2) tags.push({ t: 'RISING · HIGH BUILDING', c: 'cy' });
  else tags.push({ t: 'STEADY · STABLE PATTERN', c: 'cy' });
  if (t3 <= -3) tags.push({ t: 'COOLING · COLD ADVECTION', c: 'am' });
  else if (t3 >= 3) tags.push({ t: 'WARMING · WARM ADVECTION / SOLAR', c: 'am' });
  if (r.qnh >= 1025) tags.push({ t: 'STRONG HIGH (≥1025)', c: 'cy' });
  else if (r.qnh <= 1005) tags.push({ t: 'LOW PRESSURE (≤1005)', c: 'am' });
  const sh = windShift(recs, i) != null || (i > 0 && windShift(recs, i - 1) != null);
  if (p3 <= -2 && (r.pr > 0 || sh)) tags.push({ t: 'FRONTAL PASSAGE POSSIBLE', c: 'rd' });
  if (p3 >= 2 && t3 <= -2 && sh) tags.push({ t: 'POST-FRONTAL (COLD SECTOR)', c: 'am' });
  return { hrs, dP, dT, p3, t3, tags, ref: p };
}

/* ---------- 스마트 핀 ---------- */
export const PIN_KINDS = {
  GUST: { label: 'GUST', color: '#ff3b5c', lane: 0 },
  PRECIP: { label: '-RA/RA', color: '#ffb300', lane: 1 },
  VIS: { label: 'BR/FG', color: '#ffb300', lane: 2 },
  SPECI: { label: 'SPECI', color: '#00e5ff', lane: 3 },
  SHIFT: { label: 'W.SHIFT', color: '#ffb300', lane: 4 },
};
export function detectPins(recs) {
  const pins = [];
  const prev = {};
  const add = (kind, i, label, on, sev) => {
    pins.push({ kind, i, ms: recs[i].ms, label, onset: on && !prev[kind], sev });
  };
  recs.forEach((r, i) => {
    const flags = {};
    if (r.gust != null) { flags.GUST = true; add('GUST', i, `GUST ${r.gust}KT (spd ${r.wspd})`, true, r.gust - r.wspd >= 10 || r.gust >= 25 ? 'rd' : 'am'); }
    if (r.wx.some((w) => /RA|DZ|SN|SG|PL|GR|GS|UP|TS|SH/.test(w))) { flags.PRECIP = true; add('PRECIP', i, r.wx.join(' '), true, r.wx.some((w) => w.startsWith('+')) ? 'rd' : 'am'); }
    if (r.wx.some((w) => /BR|FG/.test(w))) { flags.VIS = true; add('VIS', i, `${r.wx.filter((w) => /BR|FG/.test(w)).join(' ')} · VIS ${r.vis}m`, true, r.wx.some((w) => /FG/.test(w)) || r.vis < 1600 ? 'rd' : 'am'); }
    if (r.type === 'SPECI') { flags.SPECI = true; add('SPECI', i, 'SPECI (unscheduled)', true, 'cy'); }
    const sh = windShift(recs, i);
    if (sh != null) { flags.SHIFT = true; add('SHIFT', i, `WIND SHIFT ${sh > 0 ? '+' : ''}${Math.round(sh)}° (${recs[i - 1].wdir}→${r.wdir})`, true, 'am'); }
    Object.keys(PIN_KINDS).forEach((k) => (prev[k] = !!flags[k]));
  });
  return pins;
}

/* ---------- 태양 위치 (NOAA 근사) ---------- */
export function sunPos(ms, lat, lon) {
  const d = ms / 86400000 + 2440587.5 - 2451545.0;
  const g = rad(357.529 + 0.98560028 * d), q = 280.459 + 0.98564736 * d;
  const L = rad(q + 1.915 * Math.sin(g) + 0.02 * Math.sin(2 * g));
  const e = rad(23.439 - 3.6e-7 * d);
  const ra = Math.atan2(Math.cos(e) * Math.sin(L), Math.cos(L)), dec = Math.asin(Math.sin(e) * Math.sin(L));
  const gmst = ((18.697374558 + 24.06570982441908 * d) % 24) * 15;
  const H = rad(gmst + lon) - ra, phi = rad(lat);
  const el = Math.asin(Math.sin(phi) * Math.sin(dec) + Math.cos(phi) * Math.cos(dec) * Math.cos(H));
  const az = Math.atan2(Math.sin(H), Math.cos(H) * Math.sin(phi) - Math.tan(dec) * Math.cos(phi)) + Math.PI;
  return { el: deg(el), az: (deg(az) + 360) % 360 };
}

/* ---------- 포맷 ---------- */
export const p2 = (n) => String(Math.round(n)).padStart(2, '0');
export const fmtKST = (ms, sec = false) => { const d = new Date(ms + 9 * 3600e3); return `${p2(d.getUTCMonth() + 1)}/${p2(d.getUTCDate())} ${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}${sec ? ':' + p2(d.getUTCSeconds()) : ''}`; };
export const fmtUTC = (ms) => { const d = new Date(ms); return `${p2(d.getUTCDate())}${p2(d.getUTCHours())}${p2(d.getUTCMinutes())}Z`; };
export const fmtHM = (ms, off = 0) => { const d = new Date(ms + off); return `${p2(d.getUTCHours())}:${p2(d.getUTCMinutes())}`; };
export const fmtVis = (m) => (m >= 9999 ? '≥10 km' : m >= 5000 ? (m / 1000).toFixed(1) + ' km' : Math.round(m / 10) * 10 + ' m');
