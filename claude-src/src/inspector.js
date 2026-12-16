// 우측 인스펙터: 노드별 파생 분석 HTML 생성 (순수 함수)
import { runwayWinds, recommendRunway, windShift, tendency, flightCategory, OKTA_NAME, CAT_COLOR, fmtUTC, fmtHM, fmtVis, angDiff, clamp } from './lib/weather.js';

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const kv = (k, v, c = '') => `<div class="kv"><span>${k}</span><b class="${c}">${v}</b></div>`;
const chip = (t, c = '') => `<span class="chip ${c}">${esc(t)}</span>`;
const blk = (h, body) => `<div class="blk"><h4>${h}</h4>${body}</div>`;
const head = (title, W, G) => {
  const r = W.exact;
  const mode = r ? `◆ OBS · ${r.type} ${fmtUTC(r.ms)}` : `◇ INTERPOLATED · ${Math.round(W.f * 100)}% (${fmtUTC(W.rec.ms)} → ${fmtUTC(W.next.ms)})`;
  return `<h2>${title}</h2><div class="sub">${G.ap.icao} ${G.ap.name} · ${mode}</div>`;
};
const p3 = (n) => String(Math.round(n) % 360).padStart(3, '0');
const sgn = (n, d = 1) => (n >= 0 ? '+' : '') + n.toFixed(d);

function windHTML(W, G, focus) {
  const spd = Math.round(W.wspd), gus = W.gustAdd > 0.5 ? Math.round(W.gustSpd) : null;
  const list = runwayWinds(G.ap, W.wdir, W.wspd, W.gustSpd), rec = recommendRunway(list, W.wspd), best = G.best?.best || rec.best;
  const idx = W.f > 0.5 ? W.i + 1 : W.i, sh = windShift(G.S.recs, idx);
  let h = head('SURFACE WIND', W, G) + `<div class="big ${gus && gus - spd >= 10 ? 'rd' : gus ? 'am' : ''}">${W.vrb && W.wspd < 4 ? 'VRB' : p3(W.wdir) + '°'} / ${spd}<small>KT${gus ? ` · GUST ${gus}` : ''}</small></div>`;
  const rows = [...list].sort((a, b) => b.hw - a.hw).map((e) => {
    const xc = Math.abs(e.xw) >= 20 ? 'rd' : Math.abs(e.xw) >= 15 ? 'am' : '', hc = e.hw <= -10 ? 'rd' : e.hw < -5 ? 'am' : '';
    const g = gus ? `<td>${e.ghw.toFixed(0)}/${Math.abs(e.gxw).toFixed(0)}</td>` : '<td>—</td>';
    return `<tr class="${best && best.id === e.id ? 'best' : ''}" ${focus === e.id ? 'style="outline:1px solid var(--cy)"' : ''}><td>${e.id}</td><td>${p3(e.hdg)}°</td><td class="${hc}">${e.hw >= 0 ? 'HW' : 'TW'} ${Math.abs(e.hw).toFixed(0)}</td><td class="${xc}">${Math.abs(e.xw).toFixed(0)}${e.xw >= 0 ? 'R' : 'L'}</td>${g}</tr>`;
  }).join('');
  h += blk('RUNWAY COMPONENTS', `<table class="rt"><tr><th>RWY</th><th>HDG</th><th>HEAD/TAIL</th><th>XWIND</th><th>GUST H/X</th></tr>${rows}</table>
    <div class="note">※ 15kt↑ 앰버, 20kt↑ 적색은 일반 참고 임계값이며 기종·운영자 한계와 무관합니다.</div>`);
  h += blk('RECOMMENDED RUNWAY', rec.calm
    ? `${chip('CALM (<3KT)', 'cy')}<div class="note">풍향 영향이 미미합니다. 소음 절감/ATC 지시에 따릅니다.</div>`
    : `<div class="big" style="font-size:22px">RWY ${best.id}<small>${p3(best.hdg)}° · ${best.hw >= 0 ? 'HW' : 'TW'} ${Math.abs(best.hw).toFixed(0)} · XW ${Math.abs(best.xw).toFixed(0)}${best.xw >= 0 ? 'R' : 'L'}</small></div>
       <div class="chips">${chip(`최대 정풍 기준`, 'cy')}${best.hw < 0 ? chip('TAILWIND ONLY', 'rd') : ''}${Math.abs(best.xw) >= 15 ? chip('XWIND ≥15', 'am') : ''}</div>`);
  h += blk('WIND ANALYSIS', kv('GUST SPREAD', gus ? `+${(gus - spd)} KT` : '—', gus && gus - spd >= 10 ? 'rd' : gus ? 'am' : '') + kv('VARIABLE', W.vrb ? 'VRB' : 'NO') +
    kv('SHIFT vs PREV OBS', sh != null ? `${sgn(sh, 0)}° ${sh > 0 ? '(veer)' : '(back)'}` : 'NONE', sh != null ? 'am' : '') +
    kv('DATA MAX GUST', Math.max(0, ...G.S.recs.map((r) => r.gust || 0)) + ' KT') + kv('GUST OBS COUNT', G.S.recs.filter((r) => r.gust).length + ' / ' + G.S.recs.length));
  return h;
}

const CAT_ROWS = [
  ['VFR', 'CIG > 3000ft  &  VIS > 8 km (5SM)', 0], ['MVFR', 'CIG 1000–3000ft  or  VIS 4.8–8 km', 1],
  ['IFR', 'CIG 500–999ft  or  VIS 1.6–4.8 km', 2], ['LIFR', 'CIG < 500ft  or  VIS < 1.6 km (IFR 하위)', 3]];
function catHTML(W, G, title) {
  const c = W.cat; const lim = c.lv === 0 ? '제한 요소 없음' : c.limiting === 'VIS' ? '시정이 제한' : c.limiting === 'CIG' ? '운고가 제한' : '시정·운고 모두 제한';
  let h = head(title, W, G) + `<div class="catBig c${c.lv}">${c.base}</div> ${c.lv === 3 ? chip('LIFR', 'rd') : ''}<div class="note">${lim}</div>`;
  h += blk('DERIVATION', kv('VISIBILITY', `${fmtVis(W.vis)} → ${['VFR', 'MVFR', 'IFR', 'LIFR'][c.visLv]}`, ['', 'cy', 'am', 'rd'][c.visLv]) +
    kv('CEILING (lowest BKN/OVC)', `${W.ceil == null ? 'NONE (no BKN/OVC)' : Math.round(W.ceil).toLocaleString() + ' ft'} → ${['VFR', 'MVFR', 'IFR', 'LIFR'][c.ceilLv]}`, ['', 'cy', 'am', 'rd'][c.ceilLv]) +
    kv('RESULT', `<b style="color:${CAT_COLOR[c.lv]}">${c.name}</b>`));
  h += blk('CRITERIA (FAA)', CAT_ROWS.map(([n, d, l]) => `<div class="kv" ${c.lv === l ? 'style="background:rgba(0,229,255,.1)"' : ''}><span style="color:${CAT_COLOR[l]}">${n}</span><b style="font-size:10px">${d}</b></div>`).join('') + `<div class="note">※ 단순 기상 기준 판별입니다. 실제 최저치(RVR, DH/MDA)는 접근 방식에 따릅니다.</div>`);
  const wxs = W.wx;
  if (wxs.some((w) => /BR|FG/.test(w))) h += blk('OBSCURATION', `${wxs.filter((w) => /BR|FG/.test(w)).map((w) => chip(w, /FG/.test(w) ? 'rd' : 'am')).join('')}<div class="note">${wxs.some((w) => /FG/.test(w)) ? 'FG: 시정 1000m 미만의 안개.' : 'BR: 시정 1000–5000m 박무(mist).'}</div>`);
  return h;
}
function layerHTML(id, W, G) {
  const k = +id[1] - 1, l = W.layers[k], full = l && l.amt > 0.05;
  let h = head(`CLOUD LAYER ${k + 1}`, W, G);
  if (!full) return h + `<div class="big" style="color:var(--dim)">---</div><div class="note">현재 시각에 ${k + 1}층운이 보고되지 않았습니다.</div>`;
  const ft = Math.round(l.base * 100), name = OKTA_NAME(l.amt), isCig = l.amt >= 4.5 && W.ceil != null && Math.abs(W.ceil - ft) < 60;
  h += `<div class="big ${isCig && ft < 1000 ? 'am' : ''}">${name} ${String(Math.round(l.base)).padStart(3, '0')}<small>${l.amt.toFixed(1)}/8 OKTA</small></div>`;
  h += blk('GEOMETRY', kv('BASE (AGL)', ft.toLocaleString() + ' ft') + kv('BASE (m)', Math.round(ft * 0.3048).toLocaleString() + ' m') + kv('COVERAGE', `${Math.round((l.amt / 8) * 100)} %`) +
    kv('FORMS CEILING', isCig ? 'YES (BKN/OVC)' : 'NO', isCig ? 'am' : '') + kv('REPORTED TOTAL', `${Math.round(W.cover)}/8`));
  const cat = flightCategory(99999, isCig ? ft : null);
  h += blk('IMPACT', isCig ? `${chip('CIG ' + cat.base, cat.lv ? ['', 'cy', 'am', 'rd'][cat.lv] : 'cy')}<div class="note">이 층이 운고를 결정합니다 → 운고 기준 등급 ${cat.name}.</div>` : `<div class="note">${name === 'FEW' || name === 'SCT' ? 'FEW/SCT 는 운고로 간주되지 않습니다.' : '상위 층이 더 낮은 운고를 결정합니다.'}</div>`);
  return h;
}
const WXDEF = { RA: 'Rain', DZ: 'Drizzle', SN: 'Snow', SG: 'Snow grains', PL: 'Ice pellets', GR: 'Hail', GS: 'Small hail', UP: 'Unknown precip', BR: 'Mist (vis 1–5 km)', FG: 'Fog (vis <1 km)', HZ: 'Haze', FU: 'Smoke', DU: 'Dust', SA: 'Sand', VA: 'Volcanic ash', TS: 'Thunderstorm', SH: 'Showers', FZ: 'Freezing', MI: 'Shallow', BC: 'Patches', PR: 'Partial', DR: 'Drifting', BL: 'Blowing', VC: 'Vicinity' };
function wxHTML(W, G) {
  let h = head('PRESENT WEATHER', W, G);
  if (!W.wx.length) return h + `<div class="big" style="color:var(--dim)">NIL</div><div class="note">보고된 일기현상이 없습니다.</div>` + blk('PRECIP INTENSITY', kv('INDEX', W.pr.toFixed(2)) + kv('VIS-DERIVED OBSCURATION', Math.round(W.fog * 100) + ' %'));
  h += `<div class="big am" style="font-size:24px">${W.wx.join(' ')}</div>`;
  h += blk('DECODE', W.wx.map((w) => { const i = w.startsWith('-') ? 'Light ' : w.startsWith('+') ? 'Heavy ' : ''; const parts = (w.replace(/^[-+]/, '').match(/.{2}/g) || []).map((c) => WXDEF[c] || c); return kv(w, i + parts.join(' ')); }).join(''));
  const impacts = [];
  if (W.wx.some((w) => /RA|DZ/.test(w))) impacts.push(['활주로 습윤 · 제동효과/수막 주의', 'am']);
  if (W.wx.some((w) => /SN|SG|PL/.test(w))) impacts.push(['활주로 오염 · 제빙/제설 필요 가능', 'rd']);
  if (W.wx.some((w) => /FG/.test(w))) impacts.push(['저시정 절차(LVP) 대상 가능', 'rd']);
  if (W.wx.some((w) => /BR/.test(w))) impacts.push(['시정 저하 · 접근 시 시각참조 주의', 'am']);
  if (W.wx.some((w) => /TS/.test(w))) impacts.push(['뇌우 · 윈드시어/난류 위험', 'rd']);
  h += blk('OPERATIONAL NOTES', `<div class="chips">${impacts.map(([t, c]) => chip(t, c)).join('')}</div>`);
  const idx = W.f > 0.5 ? W.i + 1 : W.i, r = G.S.recs[idx];
  h += blk('CONTEXT', kv('VIS', fmtVis(W.vis)) + kv('PRECIP (obs)', r.precip != null ? r.precip + ' mm' : '—') + kv('SNOW (obs)', r.snow != null ? r.snow + ' cm' : '—') + kv('FLT CAT', W.cat.name));
  return h;
}
function atmosHTML(id, W, G) {
  const idx = W.f > 0.5 ? W.i + 1 : W.i, recs = G.S.recs, T = tendency(recs, idx), r = recs[idx], prev = recs[Math.max(0, idx - 1)];
  const isP = id === 'qnh';
  let h = head(isP ? 'PRESSURE · QNH' : 'TEMPERATURE', W, G);
  h += isP ? `<div class="big">${W.qnh.toFixed(1)}<small>hPa · ${(W.qnh * 0.02953).toFixed(2)} inHg</small></div>` : `<div class="big">${W.temp != null ? W.temp.toFixed(1) : '--'}<small>°C</small></div>`;
  const dir = (d, th) => (Math.abs(d) < th ? '→' : d > 0 ? '↗' : '↘');
  h += blk('CHANGE RATE', kv('vs PREV OBS', `${dir(r.qnh - prev.qnh, 0.3)} ${sgn(r.qnh - prev.qnh)} hPa / ${sgn((r.temp ?? 0) - (prev.temp ?? 0))} °C`) +
    (T.hrs ? kv(`Δ over ${T.hrs.toFixed(1)}h`, `${sgn(T.dP)} hPa · ${sgn(T.dT)} °C`) + kv('3h-normalised', `<span class="${Math.abs(T.p3) >= 2 ? 'am' : ''}">${sgn(T.p3)} hPa/3h</span> · ${sgn(T.t3)} °C/3h`) : kv('HISTORY', 'insufficient')));
  h += blk('SYNOPTIC SUMMARY', `<div class="chips">${T.tags.map((t) => chip(t.t, t.c)).join('')}</div><div class="note">※ 단일 지점 변화율 기반의 휴리스틱 요약이며 종관 분석을 대체하지 않습니다.</div>`);
  const last = recs.slice(Math.max(0, idx - 5), idx + 1).reverse();
  h += blk('RECENT OBS', `<table class="rt"><tr><th>UTC</th><th>QNH</th><th>T</th><th>WIND</th></tr>${last.map((x) => `<tr><td>${fmtHM(x.ms)}Z</td><td>${x.qnh.toFixed(1)}</td><td>${x.temp ?? '--'}</td><td>${p3(x.wdir)}/${x.wspd}${x.gust ? 'G' + x.gust : ''}</td></tr>`).join('')}</table>`);
  if (r.qnhFilled) h += `<div class="note">※ 이 관측(SPECI)은 기압이 비어 직전 유효 값으로 보간되었습니다.</div>`;
  return h;
}

export function inspect(id, W, G) {
  if (!id || !W) return '';
  if (id.startsWith('rwy')) return windHTML(W, G, id.split(':')[1]).replace('SURFACE WIND', 'RUNWAY · ' + (id.split(':')[1] || 'ALL'));
  if (id === 'wind' || id === 'gust') return windHTML(W, G);
  if (id === 'vis') return catHTML(W, G, 'VISIBILITY');
  if (id === 'cig') return catHTML(W, G, 'CEILING');
  if (id === 'cat') return catHTML(W, G, 'FLIGHT CATEGORY');
  if (/^L[1-4]$/.test(id)) return layerHTML(id, W, G);
  if (id === 'wx') return wxHTML(W, G);
  if (id === 'temp' || id === 'qnh') return atmosHTML(id, W, G);
  return '';
}
