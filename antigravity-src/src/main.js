import './styles/hud.css';
import { getAirportConfig } from './data/airports.js';
import {
  analyzeRunwayWinds,
  extractSmartPins,
  getFlightCategory,
  interpolateFrame,
} from './data/analytics.js';
import { renderInspector } from './ui/inspector.js';
import { initIngestModal } from './ui/ingestModal.js';
import { TowerArView } from './views/towerArView.js';
import { TacticalHudView } from './views/tacticalHudView.js';
import { Strata3DView } from './views/strata3dView.js';
import { DioramaCubeView } from './views/dioramaCubeView.js';

const state = {
  icao: 'RKPS',
  airport: getAirportConfig('RKPS'),
  records: [],
  pins: [],
  cursor: 0,
  playing: false,
  speed: 1,
  interpolate: true,
  activeMode: '01',
  selectedNode: null,
  layersVisible: {
    clouds: true,
    wind: true,
    visRing: true,
    precip: true,
    arTags: true,
  },
  frame: null,
};

let activeView = null;

const els = {
  stationBadge: document.getElementById('station-badge'),
  airportSelect: document.getElementById('airport-select'),
  modeTabs: document.getElementById('mode-tabs'),
  teleKind: document.getElementById('tele-kind'),
  teleTime: document.getElementById('tele-time'),
  teleCat: document.getElementById('tele-cat'),
  layerToggles: document.getElementById('layer-toggles'),
  ontologyList: document.getElementById('ontology-list'),
  nodeWindVal: document.getElementById('node-wind-val'),
  nodeVisVal: document.getElementById('node-vis-val'),
  nodeCloudVal: document.getElementById('node-cloud-val'),
  nodeBaroVal: document.getElementById('node-baro-val'),
  nodeRwyVal: document.getElementById('node-rwy-val'),
  obsSeq: document.getElementById('obs-seq'),
  rawObsBox: document.getElementById('raw-obs-box'),
  canvasStage: document.getElementById('canvas-stage'),
  viewportHint: document.getElementById('viewport-hint'),
  inspector: document.getElementById('hud-inspector'),
  inspectorKicker: document.getElementById('inspector-kicker'),
  inspectorTitle: document.getElementById('inspector-title'),
  inspectorBody: document.getElementById('inspector-body'),
  btnCloseInspector: document.getElementById('btn-close-inspector'),
  btnPrev: document.getElementById('btn-prev'),
  btnPlay: document.getElementById('btn-play'),
  btnNext: document.getElementById('btn-next'),
  speedGroup: document.getElementById('speed-group'),
  btnInterp: document.getElementById('btn-interp'),
  slider: document.getElementById('timeline-slider'),
  smartPinsTrack: document.getElementById('smart-pins-track'),
  timelineTicks: document.getElementById('timeline-ticks'),
  tlKst: document.getElementById('tl-kst'),
  tlUtc: document.getElementById('tl-utc'),
};

const MODE_HINTS = {
  '01': 'MODE 01 // TOWER AR · KST LIGHTING · CLICK LEADER TAGS OR NODES TO INSPECT',
  '02': 'MODE 02 // TACTICAL HUD · TRUE RUNWAY VECTORS & WIND PARTICLES · CLICK SCOPE TO DRILLDOWN',
  '03': 'MODE 03 // 3D STRATA · Z=TIME, Y=ALTITUDE (0-12,000FT) · DRAG TO ORBIT, SCROLL TO ZOOM',
  '04': 'MODE 04 // DIORAMA CUBE · USE LEFT LAYER MATRIX TO TOGGLE CLOUD / WIND / VIS / PRECIP',
};

function selectNode(nodeKey) {
  state.selectedNode = nodeKey;
  els.ontologyList.querySelectorAll('.onto-node').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.node === nodeKey);
  });
  updateInspector();
}

function updateInspector() {
  renderInspector(
    els.inspector,
    els.inspectorTitle,
    els.inspectorKicker,
    els.inspectorBody,
    state
  );
}

function mountMode(mode) {
  state.activeMode = mode;
  els.modeTabs.querySelectorAll('.mode-tab').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.mode === mode);
  });
  els.viewportHint.textContent = MODE_HINTS[mode] || '';

  if (activeView) {
    activeView.destroy();
    activeView = null;
  }

  if (mode === '01') activeView = new TowerArView(els.canvasStage, selectNode);
  else if (mode === '02') activeView = new TacticalHudView(els.canvasStage, selectNode);
  else if (mode === '03') activeView = new Strata3DView(els.canvasStage, selectNode);
  else if (mode === '04') activeView = new DioramaCubeView(els.canvasStage, selectNode);
}

function renderTimelineChrome() {
  const n = state.records.length;
  els.slider.min = '0';
  els.slider.max = String(Math.max(0, n - 1));
  els.slider.step = state.interpolate ? '0.01' : '1';
  els.slider.value = String(state.cursor);

  // Ticks
  els.timelineTicks.innerHTML = '';
  if (n > 1) {
    const step = Math.max(1, Math.floor(n / 8));
    for (let i = 0; i < n; i += step) {
      const pct = (i / (n - 1)) * 100;
      const tick = document.createElement('div');
      tick.className = 'tick-mark';
      tick.style.left = `${pct}%`;
      els.timelineTicks.appendChild(tick);

      const lbl = document.createElement('div');
      lbl.className = 'tick-label';
      lbl.style.left = `${pct}%`;
      lbl.textContent = state.records[i].kst;
      els.timelineTicks.appendChild(lbl);
    }
  }

  // Smart Pins (grouped by observation index so pins never overlap on the same tick)
  els.smartPinsTrack.innerHTML = '';
  if (n > 1) {
    const byIndex = new Map();
    for (const pin of state.pins) {
      if (!byIndex.has(pin.index)) byIndex.set(pin.index, []);
      byIndex.get(pin.index).push(pin);
    }

    const priority = { GUST: 0, SPECI: 1, VIS: 2, PRECIP: 3, 'WIND SHIFT': 4 };
    for (const [idx, group] of byIndex.entries()) {
      group.sort((a, b) => (priority[a.type] ?? 9) - (priority[b.type] ?? 9));
      const lead = group[0];
      const pct = (idx / (n - 1)) * 100;
      const btn = document.createElement('button');
      btn.className = 'smart-pin';
      btn.style.left = `${pct}%`;
      btn.style.color = lead.color;
      const shortType = lead.type === 'WIND SHIFT' ? 'SHIFT' : lead.type;
      btn.textContent = group.length > 1 ? `${shortType}+${group.length - 1}` : shortType;
      btn.title = group.map((g) => `${g.label}: ${g.detail}`).join(' | ');
      btn.addEventListener('click', () => {
        state.playing = false;
        els.btnPlay.textContent = '▶ PLAY';
        state.cursor = idx;
        syncFrameUi(true);
      });
      els.smartPinsTrack.appendChild(btn);
    }
  }
}

function syncFrameUi(refreshInspector = false) {
  if (!state.records.length) return;

  const evalCursor = state.interpolate ? state.cursor : Math.round(state.cursor);
  const frame = interpolateFrame(state.records, evalCursor);
  state.frame = frame;
  if (!frame) return;

  const fltCat = getFlightCategory(frame.ceilingFt, frame.visibility);
  const rwy = analyzeRunwayWinds(
    frame.windDir,
    frame.windSpeed,
    frame.windGust,
    state.airport
  );

  // Top telemetry
  els.teleKind.textContent = frame.kind;
  els.teleKind.style.color = frame.kind === 'SPECI' ? '#ffb300' : '#d8e6f3';
  els.teleTime.textContent = `${frame.kst} KST`;
  els.teleCat.textContent = fltCat.cat;
  els.teleCat.style.color = fltCat.color;
  els.teleCat.style.borderColor = fltCat.color;

  // Left ontology readouts
  const dirTxt = frame.windVariable
    ? 'VRB'
    : frame.windDir !== null
      ? `${String(Math.round(frame.windDir)).padStart(3, '0')}°`
      : 'CALM';
  const gstTxt = frame.windGust ? `G${Math.round(frame.windGust)}` : '';
  els.nodeWindVal.textContent = `${dirTxt} / ${Math.round(frame.windSpeed)}${gstTxt} KT`;
  els.nodeVisVal.textContent = `${Math.round(frame.visibility).toLocaleString()} M · ${frame.wx || 'NSW'}`;
  els.nodeCloudVal.textContent = `${(frame.totalCloud ?? 0).toFixed(1)}/8 · ${frame.ceilingFt ? Math.round(frame.ceilingFt) + ' FT' : 'UNL'}`;
  els.nodeBaroVal.textContent = `${frame.pressureHpa !== null ? frame.pressureHpa.toFixed(1) : '---'} hPa · ${frame.tempC !== null ? frame.tempC.toFixed(1) : '--'}°C`;
  els.nodeRwyVal.textContent = `RWY ${rwy.recommended?.end || '--'} · ${fltCat.cat}`;

  // Raw obs box
  els.obsSeq.textContent = `${frame.index + 1}/${state.records.length}`;
  const layerStr = (frame.layers || []).map((l) => `${Math.round(l.okta)}/${String(Math.round(l.heightFt / 100)).padStart(3, '0')}`).join(' ') || 'SKC';
  els.rawObsBox.textContent =
    `${frame.kind} ${state.icao} ${frame.obsTime}\n` +
    `WIND: ${dirTxt} ${Math.round(frame.windSpeed)}${gstTxt}KT\n` +
    `VIS : ${Math.round(frame.visibility)}M  WX: ${frame.wx || 'NSW'}\n` +
    `CLD : ${layerStr}\n` +
    `T/P : ${frame.tempC !== null ? frame.tempC.toFixed(1) : '--'}C / ${frame.pressureHpa !== null ? frame.pressureHpa.toFixed(1) : '---'}hPa${frame.pressureInterpolated ? ' (FFILL)' : ''}`;

  // Timeline readout
  const kstDate = frame.isoKst ? frame.isoKst.slice(0, 10).replace(/-/g, '.') : '';
  els.tlKst.textContent = `${kstDate} ${frame.kst} KST`;
  els.tlUtc.textContent = `${frame.obsTime} · ${frame.kind}`;
  els.slider.value = String(state.cursor);

  if (refreshInspector && state.selectedNode) {
    updateInspector();
  }
}

function applyDataset(payload) {
  state.icao = (payload.icao || 'RKPS').toUpperCase();
  state.airport = getAirportConfig(state.icao);
  state.records = payload.records || [];
  state.pins = extractSmartPins(state.records);
  state.cursor = Math.max(0, state.records.length - 1);
  state.playing = false;
  els.btnPlay.textContent = '▶ PLAY';

  els.stationBadge.textContent = `${state.icao} · ${state.airport.nameEn}`;
  // Ensure select reflects known ICAO if available
  const opt = Array.from(els.airportSelect.options).find((o) => o.value === state.icao);
  if (opt) els.airportSelect.value = state.icao;

  renderTimelineChrome();
  syncFrameUi(true);
}

async function loadAirport(icao) {
  const code = icao.toUpperCase();
  try {
    const resp = await fetch(`${import.meta.env.BASE_URL}data/metar_${code.toLowerCase()}.json`);
    if (!resp.ok) throw new Error(`HTTP ${resp.status}`);
    const payload = await resp.json();
    applyDataset(payload);
  } catch (err) {
    els.rawObsBox.textContent = `FAILED TO LOAD ${code}: ${err.message}`;
  }
}

function bindEvents() {
  els.airportSelect.addEventListener('change', (e) => {
    loadAirport(e.target.value);
  });

  els.modeTabs.addEventListener('click', (e) => {
    const btn = e.target.closest('.mode-tab');
    if (btn && btn.dataset.mode !== state.activeMode) {
      mountMode(btn.dataset.mode);
    }
  });

  els.layerToggles.addEventListener('change', (e) => {
    const inp = e.target;
    if (inp.dataset.layer) {
      state.layersVisible[inp.dataset.layer] = inp.checked;
    }
  });

  els.ontologyList.addEventListener('click', (e) => {
    const btn = e.target.closest('.onto-node');
    if (btn) selectNode(btn.dataset.node);
  });

  els.btnCloseInspector.addEventListener('click', () => {
    state.selectedNode = null;
    els.ontologyList.querySelectorAll('.onto-node').forEach((b) => b.classList.remove('active'));
    els.inspector.classList.remove('open');
  });

  els.slider.addEventListener('input', (e) => {
    state.cursor = parseFloat(e.target.value);
    syncFrameUi(true);
  });

  els.btnPlay.addEventListener('click', () => {
    if (state.records.length < 2) return;
    if (!state.playing && state.cursor >= state.records.length - 1.01) {
      state.cursor = 0;
    }
    state.playing = !state.playing;
    els.btnPlay.textContent = state.playing ? '❚❚ PAUSE' : '▶ PLAY';
  });

  els.btnPrev.addEventListener('click', () => {
    state.playing = false;
    els.btnPlay.textContent = '▶ PLAY';
    state.cursor = Math.max(0, Math.floor(state.cursor) - 1);
    syncFrameUi(true);
  });

  els.btnNext.addEventListener('click', () => {
    state.playing = false;
    els.btnPlay.textContent = '▶ PLAY';
    state.cursor = Math.min(state.records.length - 1, Math.floor(state.cursor) + 1);
    syncFrameUi(true);
  });

  els.speedGroup.addEventListener('click', (e) => {
    const btn = e.target.closest('.speed-btn');
    if (!btn) return;
    state.speed = Number(btn.dataset.speed);
    els.speedGroup.querySelectorAll('.speed-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
  });

  els.btnInterp.addEventListener('click', () => {
    state.interpolate = !state.interpolate;
    els.btnInterp.classList.toggle('active', state.interpolate);
    els.btnInterp.textContent = state.interpolate ? 'INTERP: ON' : 'INTERP: OFF';
    els.slider.step = state.interpolate ? '0.01' : '1';
    syncFrameUi(true);
  });

  initIngestModal(applyDataset, () => state.icao);
}

let lastMs = performance.now();
let inspectorTimer = 0;

function tick(nowMs) {
  const dtSec = Math.min(0.1, (nowMs - lastMs) / 1000);
  lastMs = nowMs;

  if (state.playing && state.records.length > 1) {
    state.cursor += dtSec * 0.65 * state.speed;
    if (state.cursor >= state.records.length - 1) {
      state.cursor = state.records.length - 1;
      state.playing = false;
      els.btnPlay.textContent = '▶ PLAY';
    }
    inspectorTimer += dtSec;
    const refreshInsp = inspectorTimer > 0.15;
    if (refreshInsp) inspectorTimer = 0;
    syncFrameUi(refreshInsp);
  }

  if (activeView && state.frame) {
    activeView.render(state, nowMs / 1000, dtSec);
  }

  requestAnimationFrame(tick);
}

bindEvents();
mountMode('01');
loadAirport('RKPS');
requestAnimationFrame(tick);
