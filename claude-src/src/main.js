import './style.css';
import { THREE } from './lib/three-utils.js';
import { AIRPORTS, airportInfo } from './lib/airports.js';
import { prepareRecords, sampleAt, detectPins, PIN_KINDS, runwayWinds, recommendRunway, OKTA_NAME, fmtKST, fmtUTC, fmtHM, fmtVis, clamp, p2 } from './lib/weather.js';
import { parseAny } from './lib/ingest.js';
import { inspect } from './inspector.js';
import { createTower } from './modes/tower.js';
import { createHud } from './modes/hud.js';
import { createStrata } from './modes/strata.js';
import { createCube } from './modes/cube.js';

const $ = (s) => document.querySelector(s), $$ = (s) => [...document.querySelectorAll(s)];
const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

/* ================= 상태 ================= */
const S = { icao: 'RKPS', recs: [], pins: [], tMin: 0, tMax: 1, t: 0, playing: false, speed: 1, mode: 'tower', sel: null, rev: 0, src: '' };
const cache = {}; // icao → {recs, src}
const c2d = $('#c2d'), c3d = $('#c3d');
const G = { S, ap: airportInfo('RKPS'), ctx: c2d.getContext('2d'), c2d, c3dEvents: c3d, renderer: null, dt: 0, t: 0, W: null, best: null, view: { x0: 0, y0: 0, x1: 0, y1: 0 }, layers: { clouds: true, wind: true, vis: true, precip: true, tags: true, pins: true }, seek: (ms) => { S.t = clamp(ms, S.tMin, S.tMax); } };
try { G.renderer = new THREE.WebGLRenderer({ canvas: c3d, antialias: true, alpha: true }); G.renderer.setClearColor(0x000000, 0); }
catch (e) { console.warn('WebGL unavailable', e); }

const MODES = { tower: createTower(G), hud: createHud(G), strata: G.renderer ? createStrata(G) : null, cube: G.renderer ? createCube(G) : null };
let mode = null;

/* ================= 데이터 로드 ================= */
async function loadAirport(icao) {
  icao = icao.toUpperCase();
  if (!cache[icao]) {
    const res = await fetch(`${import.meta.env.BASE_URL}data/metar_${icao.toLowerCase()}.json`, { cache: 'no-store' });
    if (!res.ok) throw new Error(`/data/metar_${icao.toLowerCase()}.json 없음 — python3 scripts/fetch_metar.py ${icao} 실행 또는 DATA INPUT 사용`);
    const j = await res.json();
    cache[icao] = { recs: prepareRecords(j.records), src: `${j.name || icao} · fetched ${j.fetchedAt || '?'}` };
  }
  setData(icao, cache[icao].recs, cache[icao].src);
}
function setData(icao, recs, src) {
  S.icao = icao; G.ap = airportInfo(icao); S.recs = recs; S.pins = detectPins(recs); S.src = src;
  S.tMin = recs[0].ms; S.tMax = recs[recs.length - 1].ms; S.t = S.tMax; S.rev++; G.best = null;
  rebuildTimeline(); buildNodes(); $('#src').textContent = `${icao} · ${recs.length} obs · ${src}`; $('#src').title = $('#src').textContent;
  $('#apt').value = icao; refreshAptOptions();
  MODES.cube?.apRev; // 공항 변경은 cube 가 icao 로 감지
}
function refreshAptOptions() {
  const sel = $('#apt'), ids = new Set([...Object.keys(AIRPORTS), ...Object.keys(cache)]);
  sel.innerHTML = [...ids].map((i) => `<option value="${i}">${i} · ${AIRPORTS[i]?.kr || '사용자'}</option>`).join(''); sel.value = S.icao;
}

/* ================= 레이어 토글 ================= */
const LAYER_DEF = [['clouds', '구름층', ['tower', 'strata', 'cube']], ['wind', '바람 유선', ['hud', 'cube']], ['vis', '시정 링', ['hud', 'cube']], ['precip', '강수/안개', ['tower', 'hud', 'strata', 'cube']], ['tags', 'AR 태그 · 격자', ['tower']], ['pins', '스마트 핀', ['*']]];
function buildLayers() {
  $('#layers').innerHTML = LAYER_DEF.map(([k, l]) => `<div class="tg on" data-k="${k}"><i></i><span>[${l}]</span></div>`).join('');
  $$('#layers .tg').forEach((el) => el.addEventListener('click', () => { const k = el.dataset.k; G.layers[k] = !G.layers[k]; el.classList.toggle('on', G.layers[k]); if (k === 'pins') $('#lanes').style.opacity = $('#track .lane') ? (G.layers.pins ? 1 : 0.2) : 1; $$('#track .pin').forEach((p) => (p.style.display = G.layers.pins ? '' : 'none')); }));
  updateLayerRelevance();
}
function updateLayerRelevance() { $$('#layers .tg').forEach((el) => { const d = LAYER_DEF.find((x) => x[0] === el.dataset.k); el.classList.toggle('na', !(d[2].includes('*') || d[2].includes(S.mode))); }); }

/* ================= 온톨로지 노드 ================= */
const NODE_GROUPS = [
  ['SURFACE WIND', [['wind', 'WIND'], ['gust', 'GUST']]], ['VISIBILITY', [['vis', 'VIS']]],
  ['CLOUD', [['cig', 'CIG'], ['L1', 'L1'], ['L2', 'L2'], ['L3', 'L3'], ['L4', 'L4']]], ['PHENOMENA', [['wx', 'WX']]],
  ['ATMOSPHERE', [['temp', 'TEMP'], ['qnh', 'QNH']]], ['DERIVED', [['cat', 'FLT CAT'], ['rwy', 'RWY']]],
];
function buildNodes() {
  $('#nodes').innerHTML = NODE_GROUPS.map(([g, ns]) => `<div class="grp">${g}</div>` + ns.map(([id, k]) => `<div class="node" data-id="${id}"><span class="dot"></span><span class="k">${k}</span><span class="v">--</span></div>`).join('')).join('');
  $$('#nodes .node').forEach((el) => el.addEventListener('click', () => select(el.dataset.id)));
}
const p3 = (n) => String(Math.round(n) % 360).padStart(3, '0');
function nodeVal(id, W) {
  switch (id) {
    case 'wind': return [`${W.vrb && W.wspd < 4 ? 'VRB' : p3(W.wdir) + '°'}/${Math.round(W.wspd)}KT`, W.gustAdd >= 8 ? 'rd' : ''];
    case 'gust': return W.gustAdd > 0.5 ? [`G${Math.round(W.gustSpd)}KT`, W.gustAdd >= 8 || W.gustSpd >= 25 ? 'rd' : 'am'] : ['NIL', 'off'];
    case 'vis': return [fmtVis(W.vis), W.vis < 1600 ? 'rd' : W.vis < 5000 ? 'am' : ''];
    case 'cig': return W.ceil == null ? ['NONE', ''] : [`${Math.round(W.ceil).toLocaleString()}ft`, W.ceil < 500 ? 'rd' : W.ceil < 1500 ? 'am' : ''];
    case 'wx': return W.wx.length ? [W.wx.join(' '), W.wx.some((w) => /FG|\+|TS/.test(w)) ? 'rd' : 'am'] : ['NIL', 'off'];
    case 'temp': return [W.temp != null ? W.temp.toFixed(1) + '°C' : '--', ''];
    case 'qnh': return [W.qnh.toFixed(1) + ' hPa', ''];
    case 'cat': return [W.cat.name, ['', '', 'am', 'rd'][W.cat.lv]];
    case 'rwy': return G.best?.best ? [G.best.best.id + (G.best.calm ? ' (CALM)' : ''), ''] : ['--', 'off'];
    default: if (/^L[1-4]$/.test(id)) { const l = W.layers[+id[1] - 1]; return l && l.amt > 0.05 ? [`${OKTA_NAME(l.amt)} ${String(Math.round(l.base)).padStart(3, '0')}`, l.amt >= 4.5 && l.base < 15 ? 'am' : ''] : ['---', 'off']; }
  }
  return ['', ''];
}
function updateNodes(W) {
  $$('#nodes .node').forEach((el) => {
    const [v, lv] = nodeVal(el.dataset.id, W), vEl = el.lastElementChild;
    if (vEl.textContent !== v) vEl.textContent = v;
    const cls = `node ${lv} ${S.sel === el.dataset.id || (S.sel || '').startsWith(el.dataset.id + ':') ? 'sel' : ''}`; if (el.className !== cls) el.className = cls;
  });
}

/* ================= 인스펙터 ================= */
let lastInsp = '';
function select(id) { S.sel = id; $('#right').classList.toggle('open', !!id); lastInsp = ''; }
$('#inspClose').addEventListener('click', () => select(null));
$('#btnLeft').addEventListener('click', () => $('#left').classList.toggle('open'));
function updateInspector(W) {
  if (!S.sel) return;
  const html = inspect(S.sel, W, G);
  if (html !== lastInsp) { const sc = $('#right').scrollTop; $('#insp').innerHTML = html; $('#right').scrollTop = sc; lastInsp = html; }
}

/* ================= 타임라인 ================= */
const track = $('#track'), PCT = (ms) => ((ms - S.tMin) / Math.max(1, S.tMax - S.tMin)) * 100;
function rebuildTimeline() {
  const lanes = Object.values(PIN_KINDS).sort((a, b) => a.lane - b.lane);
  $('#lanes').innerHTML = lanes.map((l) => `<div style="color:${l.color}">${l.label}</div>`).join('');
  let h = lanes.map((l, i) => `<div class="lane" style="top:${i * 16}px"></div>`).join('');
  h += S.recs.map((r) => `<div class="rec ${r.type === 'SPECI' ? 'speci' : ''}" style="left:${PCT(r.ms)}%"></div>`).join('');
  h += S.pins.map((p, i) => `<div class="pin ${p.onset ? 'onset' : ''}" data-i="${i}" style="left:${PCT(p.ms)}%;top:${PIN_KINDS[p.kind].lane * 16}px;--c:${p.sev === 'rd' ? '#ff3b5c' : PIN_KINDS[p.kind].color}"></div>`).join('');
  $('#ticks').innerHTML = h;
  // 축 라벨
  const px = track.clientWidth || 800, hrs = (S.tMax - S.tMin) / 3600e3, steps = [1, 2, 3, 6, 12, 24, 48, 168];
  const step = steps.find((s) => (px / (hrs / s)) >= 64) || 168, first = Math.ceil((S.tMin + 9 * 3600e3) / (step * 3600e3)) * step * 3600e3 - 9 * 3600e3;
  let ax = ''; for (let ms = first; ms <= S.tMax; ms += step * 3600e3) { const d = new Date(ms + 9 * 3600e3), day = d.getUTCHours() === 0; ax += `<span class="${day ? 'day' : ''}" style="left:${PCT(ms)}%">${day ? p2(d.getUTCMonth() + 1) + '/' + p2(d.getUTCDate()) : p2(d.getUTCHours()) + ':00'}</span>`; }
  $('#axis').innerHTML = ax;
  $$('#ticks .pin').forEach((el) => { const p = S.pins[+el.dataset.i]; el.style.display = G.layers.pins ? '' : 'none';
    el.addEventListener('pointerenter', (e) => tip(`${p.label} · ${fmtHM(p.ms, 9 * 3600e3)} KST`, e)); el.addEventListener('pointermove', (e) => tip(null, e)); el.addEventListener('pointerleave', () => ($('#tip').style.display = 'none'));
    el.addEventListener('pointerdown', (e) => e.stopPropagation());
    el.addEventListener('click', () => { S.t = p.ms; S.playing = false; syncPlay(); select({ GUST: 'gust', PRECIP: 'wx', VIS: 'vis', SPECI: 'cat', SHIFT: 'wind' }[p.kind]); }); });
}
function tip(text, e) { const t = $('#tip'); if (text) t.textContent = text; t.style.display = 'block'; t.style.left = e.clientX + 12 + 'px'; t.style.top = e.clientY - 30 + 'px'; }
let scrub = false;
const seekEvt = (e) => { const r = track.getBoundingClientRect(); S.t = S.tMin + clamp((e.clientX - r.left) / r.width, 0, 1) * (S.tMax - S.tMin); };
track.addEventListener('pointerdown', (e) => { scrub = true; track.setPointerCapture(e.pointerId); seekEvt(e); });
track.addEventListener('pointermove', (e) => { if (scrub) seekEvt(e); });
track.addEventListener('pointerup', () => (scrub = false));
window.addEventListener('resize', () => S.recs.length && rebuildTimeline());

function syncPlay() { $('#btnPlay').textContent = S.playing ? '❚❚' : '▶'; }
$('#btnPlay').addEventListener('click', () => { if (!S.playing && S.t >= S.tMax - 1) S.t = Math.max(S.tMin, S.tMax - 24 * 3600e3); S.playing = !S.playing; syncPlay(); });
$$('#speeds button').forEach((b) => b.addEventListener('click', () => { S.speed = +b.dataset.s; $$('#speeds button').forEach((x) => x.classList.toggle('on', x === b)); }));
const jumpPin = (dir) => { const on = S.pins.filter((p) => p.onset).sort((a, b) => a.ms - b.ms); const p = dir > 0 ? on.find((x) => x.ms > S.t + 1000) : [...on].reverse().find((x) => x.ms < S.t - 1000); if (p) { S.t = p.ms; S.playing = false; syncPlay(); } };
$('#btnNextPin').addEventListener('click', () => jumpPin(1)); $('#btnPrevPin').addEventListener('click', () => jumpPin(-1));
function stepRec(d) { const i = S.recs.findIndex((r) => r.ms > S.t + 1000); const cur = S.recs.filter((r) => r.ms <= S.t + 1000).length - 1; const n = clamp(d > 0 ? (i < 0 ? S.recs.length - 1 : i) : Math.max(0, S.recs.filter((r) => r.ms < S.t - 1000).length - 1), 0, S.recs.length - 1); S.t = S.recs[n].ms; S.playing = false; syncPlay(); }

/* ================= 모드 전환 ================= */
function setMode(id) {
  if (!MODES[id]) { alert('이 모드는 WebGL 이 필요합니다.'); return; }
  mode?.exit?.(); mode = MODES[id]; S.mode = id;
  const is3 = !!mode.is3d; c2d.style.display = is3 ? 'none' : 'block'; c3d.style.display = is3 ? 'block' : 'none'; c3d.style.pointerEvents = is3 ? 'auto' : 'none';
  mode.enter?.(); resize(); $$('#modes button').forEach((b) => b.classList.toggle('on', b.dataset.mode === id));
  $('#modeHint').innerHTML = `<b>0${Object.keys(MODES).indexOf(id) + 1} ${{ tower: 'TOWER AR', hud: 'TACTICAL HUD', strata: '3D STRATA', cube: 'DIORAMA CUBE' }[id]}</b> — ${mode.hint}`;
  updateLayerRelevance(); history.replaceState(null, '', '#' + id);
}
$$('#modes button').forEach((b) => b.addEventListener('click', () => setMode(b.dataset.mode)));
$('#apt').addEventListener('change', (e) => loadAirport(e.target.value).catch(fail));

let W = 0, H = 0, dpr = 1;
function resize() {
  W = innerWidth; H = innerHeight; dpr = Math.min(2, devicePixelRatio || 1);
  c2d.width = W * dpr; c2d.height = H * dpr; G.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  G.renderer?.setPixelRatio(dpr); G.renderer?.setSize(W, H, false);
  for (const m of Object.values(MODES)) m?.resize?.(W, H, dpr);
}
addEventListener('resize', resize);
const viewTarget = () => ({ x0: 282, y0: 56, x1: W - 20 - ($('#right').classList.contains('open') ? 362 : 0), y1: H - 160 });

/* ================= 입력 이벤트 ================= */
let down = null;
c2d.addEventListener('pointerdown', (e) => { down = { x: e.clientX, y: e.clientY, t: performance.now() }; c2d.setPointerCapture(e.pointerId); mode?.pointer?.('down', e.clientX, e.clientY, e); });
c2d.addEventListener('pointermove', (e) => mode?.pointer?.('move', e.clientX, e.clientY, e));
c2d.addEventListener('pointerup', (e) => { mode?.pointer?.('up', e.clientX, e.clientY, e); if (down && Math.hypot(e.clientX - down.x, e.clientY - down.y) < 5) { const id = mode?.click?.(e.clientX, e.clientY); if (id) select(id); } down = null; });
c2d.addEventListener('dblclick', (e) => mode?.pointer?.('dbl', e.clientX, e.clientY, e));
c2d.addEventListener('wheel', (e) => { mode?.wheel?.(e.deltaY); e.preventDefault(); }, { passive: false });
let d3 = null;
c3d.addEventListener('pointerdown', (e) => (d3 = { x: e.clientX, y: e.clientY }));
c3d.addEventListener('pointerup', (e) => { if (d3 && Math.hypot(e.clientX - d3.x, e.clientY - d3.y) < 4 && e.button === 0) { const id = mode?.click?.(e.clientX, e.clientY); if (id) select(id); } d3 = null; });
addEventListener('keydown', (e) => {
  if (e.target.matches?.('input,textarea,select')) return;
  if (e.code === 'Space') { e.preventDefault(); $('#btnPlay').click(); }
  else if (e.key === 'ArrowRight') stepRec(1); else if (e.key === 'ArrowLeft') stepRec(-1);
  else if (e.key === ']') jumpPin(1); else if (e.key === '[') jumpPin(-1);
  else if (e.key === 'Escape') { if (!$('#modal').hidden) closeModal(); else select(null); }
  else if ('1234'.includes(e.key) && e.key) setMode(['tower', 'hud', 'strata', 'cube'][+e.key - 1]);
});

/* ================= 데이터 입력 모달 ================= */
let parsed = null;
const openModal = () => { $('#modal').hidden = false; $('#mText').focus(); $('#mIcao').value = ''; };
const closeModal = () => ($('#modal').hidden = true);
function preview() {
  const txt = $('#mText').value, anchor = $('#mAnchor').value ? new Date($('#mAnchor').value + 'T23:59:00Z') : new Date();
  const out = $('#mPreview'), btn = $('#mApply');
  if (!txt.trim()) { out.innerHTML = '대기 중…'; btn.disabled = true; parsed = null; return; }
  const r = parseAny(txt, { anchor });
  if (!r.records.length) { out.innerHTML = `<span class="er">✕ ${esc(r.error || '파싱 실패')}</span>`; btn.disabled = true; parsed = null; return; }
  const prep = prepareRecords(r.records), icao = ($('#mIcao').value || r.icao || S.icao).toUpperCase();
  parsed = { icao, recs: prep, raw: r.records };
  out.innerHTML = `<span class="ok">✓ ${esc(r.format)}</span> · ${esc(icao)} · 원본 ${r.records.length}행 → 중복 제거 후 <b>${prep.length}</b>건 (SPECI ${prep.filter((x) => x.type === 'SPECI').length})<br>
    KST ${fmtKST(prep[0].ms)} → ${fmtKST(prep[prep.length - 1].ms)} · 기압 보간 ${prep.filter((x) => x.qnhFilled).length}건`;
  btn.disabled = prep.length < 1;
}
$('#btnData').addEventListener('click', openModal); $('#mClose').addEventListener('click', closeModal);
$('#modal').addEventListener('pointerdown', (e) => { if (e.target.id === 'modal') closeModal(); });
['input'].forEach((ev) => { $('#mText').addEventListener(ev, preview); $('#mIcao').addEventListener(ev, preview); $('#mAnchor').addEventListener('change', preview); });
async function readFile(f) { const buf = await f.arrayBuffer(); let t = new TextDecoder('utf-8').decode(buf); if (t.includes('�')) t = new TextDecoder('euc-kr').decode(buf); $('#mText').value = t; openModal(); preview(); }
$('#mFile').addEventListener('change', (e) => e.target.files[0] && readFile(e.target.files[0]));
$('#mApply').addEventListener('click', () => {
  if (!parsed) return;
  let recs = parsed.recs; const merge = $('#mMerge').checked && parsed.icao === S.icao;
  if (merge) recs = prepareRecords([...S.recs, ...parsed.raw].map((r) => ({ ...r })));
  cache[parsed.icao] = { recs, src: 'user input' }; setData(parsed.icao, recs, 'user input'); closeModal(); $('#mText').value = ''; preview();
});
let dragN = 0;
addEventListener('dragenter', (e) => { e.preventDefault(); dragN++; $('#dropVeil').hidden = false; });
addEventListener('dragleave', () => { if (--dragN <= 0) { dragN = 0; $('#dropVeil').hidden = true; } });
addEventListener('dragover', (e) => e.preventDefault());
addEventListener('drop', (e) => { e.preventDefault(); dragN = 0; $('#dropVeil').hidden = true; const f = e.dataTransfer.files[0]; if (f) readFile(f); else { const t = e.dataTransfer.getData('text'); if (t) { $('#mText').value = t; openModal(); preview(); } } });

/* ================= 메인 루프 ================= */
let last = performance.now(), uiAcc = 0, prevBest = null;
function updateBest(Wx) {
  const list = runwayWinds(G.ap, Wx.wdir, Wx.wspd, Wx.gustSpd), rec = recommendRunway(list, Wx.wspd), sc = (e) => e.hw - 0.6 * Math.abs(e.xw);
  const old = prevBest && list.find((e) => e.id === prevBest.id && e.strip.a === prevBest.strip.a);
  let best = rec.best;
  if (rec.calm) best = old || list[0];
  else if (old && best && best.id !== old.id && sc(best) - sc(old) < 2.5) best = old;
  prevBest = best; G.best = { best, calm: rec.calm, list };
}
function loop(now) {
  requestAnimationFrame(loop);
  const dt = Math.min(0.1, (now - last) / 1000); last = now; G.dt = dt; G.t += dt;
  if (!S.recs.length) return;
  if (S.playing) { const rate = Math.max(1.2 * 3600e3, (S.tMax - S.tMin) / 32); S.t += dt * rate * S.speed; if (S.t >= S.tMax) { S.t = S.tMax; S.playing = false; syncPlay(); } }
  const Wx = sampleAt(S.recs, S.t); G.W = Wx; updateBest(Wx);
  const vt = viewTarget(), k = 1 - Math.exp(-dt * 8); for (const key of ['x0', 'y0', 'x1', 'y1']) G.view[key] += (vt[key] - G.view[key]) * k;
  mode.frame(Wx);
  // 타임라인 헤드
  const pc = PCT(S.t); $('#head').style.left = pc + '%'; $('#played').style.width = pc + '%';
  uiAcc += dt;
  if (uiAcc > 0.1) { uiAcc = 0;
    updateNodes(Wx); updateInspector(Wx);
    $('#headTag').textContent = fmtHM(S.t, 9 * 3600e3);
    $('#ckKst').textContent = fmtKST(S.t, true); $('#ckUtc').textContent = fmtUTC(S.t);
    const o = Wx.exact;
    $('#statusLine').innerHTML = o ? `<span class="tagO">◆ OBS</span> ${o.type} ${fmtUTC(o.ms)} · ${p3(o.wdir)}°/${o.wspd}KT${o.gust ? 'G' + o.gust : ''} · ${fmtVis(o.vis)} · ${o.wx.join(' ') || 'NIL'} · ${Wx.cat.name}`
      : `<span class="tagI">◇ INTERP ${Math.round(Wx.f * 100)}%</span> ${fmtUTC(Wx.rec.ms)} → ${fmtUTC(Wx.next.ms)} · ${p3(Wx.wdir)}°/${Math.round(Wx.wspd)}KT · ${fmtVis(Wx.vis)} · ${Wx.cat.name}`;
    $('#tReadout').innerHTML = `<b>${S.recs.length}</b> OBS · <b>${S.pins.filter((p) => p.onset).length}</b> EVENTS<br>${fmtKST(S.tMin)} → ${fmtKST(S.tMax)} KST`;
  }
}

/* ================= 시작 ================= */
function fail(e) { console.error(e); $('#src').textContent = '⚠ ' + e.message; $('#src').style.color = 'var(--rd)'; }
buildLayers(); refreshAptOptions(); resize();
Object.assign(G.view, viewTarget());
const startMode = ['tower', 'hud', 'strata', 'cube'].includes(location.hash.slice(1)) ? location.hash.slice(1) : 'tower';
loadAirport('RKPS').then(() => { setMode(startMode); const q = new URLSearchParams(location.search); if (q.get('t')) S.t = clamp(S.tMin + (+q.get('t') / 100) * (S.tMax - S.tMin), S.tMin, S.tMax); requestAnimationFrame(loop); }).catch(fail);
window.__metar = { S, G }; // 디버그/검증용
