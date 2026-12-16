// 02 TACTICAL HUD — 전술 레이더 / 활주로 벡터 스코프 / 바람 입자장
import { clamp, lerp, smooth, rad, deg, angDiff, OKTA_NAME, CAT_COLOR, fmtVis } from '../lib/weather.js';
import { C, FONT, rng, LAYER_COL } from '../lib/theme.js';

const RANGES = [1.5, 3, 6, 12, 24, 48]; // km

export function createHud(G) {
  let w = 0, h = 0, pl, px, parts = [], echoes = [], zoom = 1, zoomT = 1, sweep = 0, hits = [], dpr = 1;
  const N = 3600;

  function resize(W, H, d) {
    w = W; h = H; dpr = d; pl = document.createElement('canvas'); pl.width = Math.ceil(W * d); pl.height = Math.ceil(H * d); px = pl.getContext('2d'); px.scale(d, d);
    parts = Array.from({ length: N }, () => ({ x: Math.random() * W, y: Math.random() * H, a: Math.random(), px: 0, py: 0, ph: Math.random() * 6.28 }));
    parts.forEach((p) => { p.px = p.x; p.py = p.y; });
    const r = rng(5); echoes = Array.from({ length: 220 }, () => { const a = r() * 6.28, d = Math.sqrt(r()); return { a, d, s: 2 + r() * 9, b: r() }; });
  }

  function frame(Wx) {
    const { ctx, dt, t, S, ap, view, layers: L } = G;
    zoom += (zoomT - zoom) * (1 - Math.exp(-dt * 6));
    const rangeKm = RANGES[Math.round(clamp(zoom, 0, RANGES.length - 1))];
    const rangeNow = lerp(RANGES[Math.floor(zoom)], RANGES[Math.min(RANGES.length - 1, Math.ceil(zoom))], zoom % 1) || rangeKm;
    const cx = (view.x0 + view.x1) / 2, cy = (view.y0 + view.y1) / 2 + 6, R = Math.min(view.x1 - view.x0 - 240, view.y1 - view.y0 - 40) / 2;
    const ppm = R / (rangeNow * 1000); // px per meter
    hits = [];
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, w, h);
    // 격자
    ctx.strokeStyle = 'rgba(0,229,255,.055)'; ctx.lineWidth = 1; ctx.beginPath();
    for (let x = cx % 40; x < w; x += 40) { ctx.moveTo(x, 0); ctx.lineTo(x, h); } for (let y = cy % 40; y < h; y += 40) { ctx.moveTo(0, y); ctx.lineTo(w, y); } ctx.stroke();

    // ---- 바람 입자 (오프스크린에 트레일 유지)
    px.globalCompositeOperation = 'destination-out'; px.fillStyle = 'rgba(0,0,0,0.085)'; px.fillRect(0, 0, w, h); px.globalCompositeOperation = 'source-over';
    if (L.wind) drawParticles(Wx, dt, t, cx, cy);
    else { px.clearRect(0, 0, w, h); }
    ctx.drawImage(pl, 0, 0, w, h);

    // ---- 스코프
    ctx.save(); ctx.translate(cx, cy);
    // 거리 링
    ctx.font = FONT; ctx.textAlign = 'left';
    const ringStep = rangeNow >= 24 ? 12 : rangeNow >= 12 ? 4 : rangeNow >= 6 ? 2 : rangeNow >= 3 ? 1 : 0.5;
    for (let r = ringStep; r <= rangeNow + 0.001; r += ringStep) {
      ctx.strokeStyle = 'rgba(0,229,255,.2)'; ctx.setLineDash([1, 5]); ctx.beginPath(); ctx.arc(0, 0, r * 1000 * ppm, 0, 7); ctx.stroke(); ctx.setLineDash([]);
      ctx.fillStyle = 'rgba(0,229,255,.55)'; ctx.fillText(r + 'km', 4, -r * 1000 * ppm - 3);
    }
    ctx.strokeStyle = 'rgba(0,229,255,.7)'; ctx.lineWidth = 1.5; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.stroke(); ctx.lineWidth = 1;
    // 나침반 눈금
    ctx.textAlign = 'center';
    for (let d = 0; d < 360; d += 5) {
      const a = rad(d - 90), big = d % 30 === 0, mid = d % 10 === 0, r1 = R, r2 = R + (big ? 11 : mid ? 7 : 4);
      ctx.strokeStyle = big ? C.cy : 'rgba(0,229,255,.45)'; ctx.beginPath(); ctx.moveTo(Math.cos(a) * r1, Math.sin(a) * r1); ctx.lineTo(Math.cos(a) * r2, Math.sin(a) * r2); ctx.stroke();
      if (big) { ctx.fillStyle = C.cy; const lab = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[d] || String(d / 10).padStart(2, '0'); ctx.fillText(lab, Math.cos(a) * (R + 24), Math.sin(a) * (R + 24) + 4); }
    }
    ctx.strokeStyle = 'rgba(0,229,255,.12)'; ctx.beginPath(); ctx.moveTo(-R, 0); ctx.lineTo(R, 0); ctx.moveTo(0, -R); ctx.lineTo(0, R); ctx.stroke();

    // 강수 에코 + 스윕
    sweep = (sweep + dt * 1.05) % (Math.PI * 2);
    if (L.precip && Wx.pr > 0.02) {
      const drift = t * Wx.wspd * 0.0018;
      for (const e of echoes) {
        if (e.b > Wx.pr * 0.9 + 0.1) continue;
        const a = e.a, dd = ((sweep - a) % 6.2832 + 6.2832) % 6.2832, br = Math.exp(-dd * 1.6);
        const x = Math.cos(a - Math.PI / 2 + 0) * e.d * R + Math.sin(rad(Wx.wdir + 180)) * drift * 40 % 30, y = Math.sin(a - Math.PI / 2) * e.d * R;
        ctx.fillStyle = `rgba(255,179,0,${0.08 + 0.55 * br * Math.min(1, Wx.pr + 0.3)})`; ctx.beginPath(); ctx.arc(x, y, e.s, 0, 7); ctx.fill();
      }
    }
    if (ctx.createConicGradient) {
      const g = ctx.createConicGradient(sweep - Math.PI / 2 - 0.9, 0, 0); g.addColorStop(0, 'rgba(0,229,255,0)'); g.addColorStop(0.14, 'rgba(0,229,255,.16)'); g.addColorStop(0.1429, 'rgba(0,229,255,0)'); g.addColorStop(1, 'rgba(0,229,255,0)');
      ctx.fillStyle = g; ctx.beginPath(); ctx.arc(0, 0, R, 0, 7); ctx.fill();
    }
    ctx.strokeStyle = 'rgba(0,229,255,.75)'; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(Math.cos(sweep - Math.PI / 2) * R, Math.sin(sweep - Math.PI / 2) * R); ctx.stroke();

    // 시정 링
    if (L.vis) {
      const vr = Wx.vis * ppm, col = Wx.vis < 1600 ? C.rd : Wx.vis < 5000 ? C.am : C.cy, over = vr > R;
      ctx.strokeStyle = col; ctx.lineWidth = 2; ctx.setLineDash(over ? [3, 9] : [10, 5]); ctx.beginPath(); ctx.arc(0, 0, Math.min(vr, R - 3), 0, 7); ctx.stroke(); ctx.setLineDash([]); ctx.lineWidth = 1;
      if (Wx.vis < 5000) { ctx.fillStyle = col === C.rd ? 'rgba(255,59,92,.05)' : 'rgba(255,179,0,.04)'; ctx.beginPath(); ctx.arc(0, 0, Math.min(vr, R), 0, 7); ctx.fill(); }
      const ang = rad(-38); ctx.fillStyle = col; ctx.textAlign = 'left';
      const lx = Math.cos(ang) * Math.min(vr, R - 3), ly = Math.sin(ang) * Math.min(vr, R - 3);
      ctx.fillText(`VIS ${fmtVis(Wx.vis)}${over ? ' ▸' : ''}`, lx + 6, ly);
      hits.push({ id: 'vis', x: cx + lx, y: cy + ly, r: 28, circle: true });
    }

    // 활주로
    const best = G.best?.best;
    for (const s of ap.strips) {
      const a = rad(s.hdg), ux = Math.sin(a), uy = -Math.cos(a), vx = Math.cos(a), vy = Math.sin(a);
      const ox = vx * s.off * ppm, oy = vy * s.off * ppm, hl = (s.len / 2) * ppm, hw = Math.max(3, 22 * ppm);
      const active = best && best.strip === s;
      const pts = [[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]].map(([u, v]) => [ox + ux * u + vx * v, oy + uy * u + vy * v]);
      ctx.fillStyle = active ? 'rgba(0,229,255,.22)' : 'rgba(0,229,255,.08)'; ctx.strokeStyle = active ? C.cy : 'rgba(0,229,255,.6)'; ctx.lineWidth = active ? 2 : 1;
      ctx.beginPath(); pts.forEach((p, i) => (i ? ctx.lineTo(p[0], p[1]) : ctx.moveTo(p[0], p[1]))); ctx.closePath(); ctx.fill(); ctx.stroke();
      ctx.setLineDash([6, 8]); ctx.strokeStyle = 'rgba(0,229,255,.5)'; ctx.beginPath(); ctx.moveTo(ox - ux * hl, oy - uy * hl); ctx.lineTo(ox + ux * hl, oy + uy * hl); ctx.stroke(); ctx.setLineDash([]);
      // 접근 연장선
      ctx.strokeStyle = 'rgba(0,229,255,.18)'; ctx.setLineDash([2, 6]); ctx.beginPath(); ctx.moveTo(ox + ux * hl, oy + uy * hl); ctx.lineTo(ox + ux * (hl + R * 0.5), oy + uy * (hl + R * 0.5)); ctx.moveTo(ox - ux * hl, oy - uy * hl); ctx.lineTo(ox - ux * (hl + R * 0.5), oy - uy * (hl + R * 0.5)); ctx.stroke(); ctx.setLineDash([]);
      ctx.font = '600 12px ui-monospace,Menlo,monospace'; ctx.textAlign = 'center';
      for (const [id, sg] of [[s.a, -1], [s.b, 1]]) {
        const isB = best && best.id === id; const lx2 = ox + ux * (sg * hl + sg * 18), ly2 = oy + uy * (sg * hl + sg * 18);
        ctx.fillStyle = isB ? '#fff' : C.cy; ctx.fillText(id, lx2, ly2 + 4);
        if (isB) { ctx.strokeStyle = '#fff'; ctx.strokeRect(lx2 - 16, ly2 - 9, 32, 18); }
        hits.push({ id: 'rwy:' + id, x: cx + lx2, y: cy + ly2, r: 24, circle: true });
      }
      hits.push({ id: 'rwy', poly: pts.map((p) => [cx + p[0], cy + p[1]]) });
    }

    // 바람 벡터 + 정풍/측풍 분해
    if (Wx.wspd > 0.4) {
      const to = rad(Wx.wdir + 180), dx = Math.sin(to), dy = -Math.cos(to), len = clamp(Wx.wspd * 9 + 70, 70, R * 0.85);
      const from = { x: -dx * len, y: -dy * len }; // 바람이 오는 쪽 → 중심 방향 화살표
      const col = Wx.gustAdd >= 8 ? C.rd : Wx.gustAdd > 0.5 ? C.am : C.cy;
      ctx.strokeStyle = col; ctx.lineWidth = 2.5; ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(0, 0); ctx.stroke(); ctx.lineWidth = 1;
      ctx.fillStyle = col; ctx.beginPath(); ctx.moveTo(0, 0); ctx.lineTo(-dx * 12 + dy * 6, -dy * 12 - dx * 6); ctx.lineTo(-dx * 12 - dy * 6, -dy * 12 + dx * 6); ctx.fill();
      if (best) { // 바람 벡터를 활주로 축/직각 성분으로 분해 (직각삼각형)
        const ux = Math.sin(rad(best.hdg)), uy = -Math.cos(rad(best.hdg)), wvx = -from.x, wvy = -from.y, k = wvx * ux + wvy * uy;
        const Q = { x: from.x + ux * k, y: from.y + uy * k };
        ctx.setLineDash([5, 4]); ctx.lineWidth = 1.5;
        ctx.strokeStyle = best.hw < 0 ? C.rd : C.cy; ctx.beginPath(); ctx.moveTo(from.x, from.y); ctx.lineTo(Q.x, Q.y); ctx.stroke();
        ctx.strokeStyle = Math.abs(best.xw) > 20 ? C.rd : Math.abs(best.xw) > 15 ? C.am : C.cy; ctx.beginPath(); ctx.moveTo(Q.x, Q.y); ctx.lineTo(0, 0); ctx.stroke();
        ctx.setLineDash([]); ctx.lineWidth = 1; ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.textAlign = 'left';
        ctx.fillStyle = best.hw < 0 ? C.rd : C.cy; ctx.fillText(`${best.hw < 0 ? 'TW' : 'HW'} ${Math.abs(best.hw).toFixed(0)}`, (from.x + Q.x) / 2 + 8, (from.y + Q.y) / 2);
        ctx.fillStyle = Math.abs(best.xw) > 15 ? C.am : C.cy; ctx.fillText(`XW ${Math.abs(best.xw).toFixed(0)}${best.xw >= 0 ? 'R' : 'L'}`, Q.x / 2 + 8, Q.y / 2 + 12);
      }
      hits.push({ id: 'wind', x: cx + from.x, y: cy + from.y, r: 30, circle: true });
    }
    // 풍향 캐럿 (나침반 위)
    {
      const a = rad(Wx.wdir - 90), col = Wx.gustAdd > 0.5 ? C.am : C.cy; ctx.fillStyle = col; ctx.save(); ctx.rotate(a + Math.PI / 2);
      ctx.beginPath(); ctx.moveTo(0, -R + 2); ctx.lineTo(-7, -R - 14); ctx.lineTo(7, -R - 14); ctx.fill(); ctx.restore();
      ctx.save(); ctx.rotate(a); ctx.textAlign = 'center'; ctx.fillStyle = col; ctx.fillText(`${String(Math.round(Wx.wdir) % 360).padStart(3, '0')}°`, R + 46, 4); ctx.restore();
      hits.push({ id: 'wind', x: cx + Math.cos(a) * (R + 6), y: cy + Math.sin(a) * (R + 6), r: 20, circle: true });
    }
    // 중심 마커
    ctx.strokeStyle = C.cy; ctx.beginPath(); ctx.moveTo(-6, 0); ctx.lineTo(6, 0); ctx.moveTo(0, -6); ctx.lineTo(0, 6); ctx.stroke();
    ctx.restore();

    // ---- 코너 위젯
    const wx0 = view.x0 + 16, wx1 = view.x1 - 16;
    widget(ctx, 'wind', wx0, view.y0 + 30, 'WIND', [`${String(Math.round(Wx.wdir) % 360).padStart(3, '0')}° / ${Math.round(Wx.wspd)} KT`, Wx.gustAdd > 0.5 ? `GUST ${Math.round(Wx.gustSpd)} KT` : 'NO GUST'], Wx.gustAdd >= 8 ? 'rd' : Wx.gustAdd > 0.5 ? 'am' : '');
    widget(ctx, 'vis', wx1 - 170, view.y0 + 30, 'VIS / WX', [fmtVis(Wx.vis), Wx.wx.join(' ') || 'NIL'], Wx.vis < 1600 ? 'rd' : Wx.vis < 5000 || Wx.wx.length ? 'am' : '');
    widget(ctx, 'qnh', wx0, view.y1 - 74, 'ATMOS', [`T ${Wx.temp != null ? Wx.temp.toFixed(1) : '--'}°C`, `QNH ${Wx.qnh.toFixed(1)} hPa`], '');
    widget(ctx, 'cat', wx1 - 170, view.y1 - 74, 'FLT CAT', [Wx.cat.name + (Wx.cat.lv === 3 ? ' (LIFR)' : ''), `CIG ${Wx.ceil == null ? 'NONE' : Math.round(Wx.ceil).toLocaleString() + ' ft'}`], ['', '', 'am', 'rd'][Wx.cat.lv]);
    ctx.fillStyle = C.dim; ctx.textAlign = 'center'; ctx.font = FONT; ctx.fillText(`RNG ${rangeNow.toFixed(rangeNow < 10 ? 1 : 0)} KM  ·  WHEEL: ZOOM`, cx, cy + R + 44);

    // ---- 운고 래더
    ladder(ctx, Wx, wx1 - 150, view.y0 + 120, view.y1 - 100);
  }

  function widget(ctx, id, x, y, title, lines, level) {
    const col = level === 'rd' ? C.rd : level === 'am' ? C.am : C.cy;
    ctx.fillStyle = 'rgba(5,9,15,.7)'; ctx.fillRect(x, y, 170, 58);
    ctx.strokeStyle = G.S.sel === id ? '#fff' : col; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, y + 9); ctx.lineTo(x, y); ctx.lineTo(x + 9, y); ctx.moveTo(x + 161, y + 58); ctx.lineTo(x + 170, y + 58); ctx.lineTo(x + 170, y + 49); ctx.stroke();
    ctx.globalAlpha = 0.25; ctx.strokeRect(x + 0.5, y + 0.5, 170, 58); ctx.globalAlpha = 1;
    ctx.textAlign = 'left'; ctx.font = '10px ui-monospace,Menlo,monospace'; ctx.fillStyle = C.dim; ctx.fillText(title, x + 10, y + 14);
    ctx.font = '600 13px ui-monospace,Menlo,monospace'; ctx.fillStyle = col; ctx.fillText(lines[0], x + 10, y + 33);
    ctx.font = '11px ui-monospace,Menlo,monospace'; ctx.fillStyle = '#8ca4b4'; ctx.fillText(lines[1], x + 10, y + 49);
    hits.push({ id, rect: [x, y, 170, 58] });
  }

  function ladder(ctx, Wx, x, y0, y1) {
    const MAX = 12000, yy = (ft) => y1 - (ft / MAX) * (y1 - y0);
    ctx.strokeStyle = 'rgba(0,229,255,.5)'; ctx.beginPath(); ctx.moveTo(x, y0); ctx.lineTo(x, y1); ctx.stroke();
    ctx.font = '9px ui-monospace,Menlo,monospace'; ctx.textAlign = 'right';
    for (let ft = 0; ft <= MAX; ft += 1000) { const y = yy(ft), big = ft % 3000 === 0; ctx.strokeStyle = 'rgba(0,229,255,.4)'; ctx.beginPath(); ctx.moveTo(x - (big ? 8 : 4), y); ctx.lineTo(x, y); ctx.stroke(); if (big) { ctx.fillStyle = C.dim; ctx.fillText(ft ? ft / 1000 + 'k' : 'GND', x - 12, y + 3); } }
    // 등급 경계 (500 / 1000 / 3000 ft)
    [[500, C.rd], [1000, C.am], [3000, '#4aa8ff']].forEach(([ft, col]) => { ctx.strokeStyle = col; ctx.globalAlpha = 0.5; ctx.setLineDash([2, 3]); ctx.beginPath(); ctx.moveTo(x, yy(ft)); ctx.lineTo(x + 58, yy(ft)); ctx.stroke(); ctx.setLineDash([]); ctx.globalAlpha = 1; });
    ctx.fillStyle = C.dim; ctx.textAlign = 'left'; ctx.fillText('CIG LADDER', x - 8, y0 - 10);
    Wx.layers.forEach((l, k) => {
      if (!l || l.amt < 0.1) return; const ft = l.base * 100, y = yy(Math.min(MAX, ft)), wd = 6 + 46 * clamp(l.amt / 8, 0, 1), col = LAYER_COL[k];
      ctx.fillStyle = col; ctx.globalAlpha = 0.25 + 0.5 * clamp(l.amt / 8, 0, 1); ctx.fillRect(x + 2, y - 3, wd, 6); ctx.globalAlpha = 1;
      ctx.strokeStyle = col; ctx.strokeRect(x + 2.5, y - 2.5, wd, 6);
      ctx.fillStyle = col; ctx.textAlign = 'left'; ctx.fillText(`L${k + 1} ${OKTA_NAME(l.amt)}${String(Math.round(l.base)).padStart(3, '0')}`, x + 6 + wd, y + 3);
      hits.push({ id: 'L' + (k + 1), rect: [x - 4, y - 8, 120, 16] });
    });
    if (Wx.ceil != null) { const y = yy(Math.min(MAX, Wx.ceil)); ctx.fillStyle = CAT_COLOR[Wx.cat.ceilLv]; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - 8, y - 4); ctx.lineTo(x - 8, y + 4); ctx.fill(); }
  }

  function drawParticles(Wx, dt, t, cx, cy) {
    const to = rad(Wx.wdir + 180), ux = Math.sin(to), uy = -Math.cos(to), spd = Wx.wspd, base = spd * 11 + 14;
    const gustRatio = Wx.gustAdd > 0.5 ? (Wx.gustSpd / Math.max(2, Wx.wspd)) : 1;
    const gI = clamp(Wx.gustAdd / 10, 0, 1.2);
    px.lineWidth = 1.2;
    const lam = 340, vel = base * 1.6; // 돌풍 전선 파장 / 이동 속도
    for (let i = 0; i < parts.length; i++) {
      const p = parts[i];
      const s = p.x * ux + p.y * uy - t * vel; // 바람 방향 좌표 − 전선 이동
      let pulse = 0; if (gI > 0) pulse = smooth(0.35, 0.95, 0.5 + 0.5 * Math.sin((s / lam) * 6.28 + Math.sin(p.x * 0.004 + p.y * 0.003 + t * 0.4) * 1.6)) * gI;
      const turb = 0.22 * base * Math.sin(p.y * 0.012 + t * 0.9 + p.ph), turb2 = 0.22 * base * Math.cos(p.x * 0.011 - t * 0.7 + p.ph);
      let sp = base * (1 + (gustRatio - 1) * 1.4 * pulse) * (0.75 + 0.5 * p.a);
      const vx = ux * sp + (-uy) * turb * 0.6 + ux * turb2 * 0.2, vy = uy * sp + ux * turb * 0.6 + uy * turb2 * 0.2;
      p.px = p.x; p.py = p.y; p.x += vx * dt; p.y += vy * dt;
      if (p.x < -10 || p.x > w + 10 || p.y < -10 || p.y > h + 10) {
        // 풍상측 가장자리에서 재투입
        if (Math.random() < 0.7) { const e = Math.random(); if (Math.abs(ux) > Math.abs(uy) * Math.random() * 1.5) { p.x = ux > 0 ? -5 : w + 5; p.y = Math.random() * h; } else { p.y = uy > 0 ? -5 : h + 5; p.x = Math.random() * w; } }
        else { p.x = Math.random() * w; p.y = Math.random() * h; }
        p.px = p.x; p.py = p.y; continue;
      }
      const hot = pulse > 0.55;
      const col = hot ? (pulse > 0.85 ? '255,59,92' : '255,140,60') : '0,229,255';
      px.strokeStyle = `rgba(${col},${hot ? 0.75 : 0.18 + 0.35 * Math.min(1, spd / 25)})`;
      px.beginPath(); px.moveTo(p.px, p.py); px.lineTo(p.x, p.y); px.stroke();
    }
  }

  function inHit(hh, x, y) {
    if (hh.circle) return Math.hypot(x - hh.x, y - hh.y) <= hh.r;
    if (hh.rect) return x >= hh.rect[0] && x <= hh.rect[0] + hh.rect[2] && y >= hh.rect[1] && y <= hh.rect[1] + hh.rect[3];
    if (hh.poly) { let c = false; const p = hh.poly; for (let i = 0, j = p.length - 1; i < p.length; j = i++) if ((p[i][1] > y) !== (p[j][1] > y) && x < ((p[j][0] - p[i][0]) * (y - p[i][1])) / (p[j][1] - p[i][1]) + p[i][0]) c = !c; return c; }
    return false;
  }
  function click(x, y) { for (let i = hits.length - 1; i >= 0; i--) if (inHit(hits[i], x, y)) return hits[i].id; return null; }
  function wheel(dy) { zoomT = clamp(zoomT + Math.sign(dy) * 0.5, 0, RANGES.length - 1); }
  return { id: 'hud', hint: '<b>WHEEL</b> 스코프 줌 · 활주로/바람/위젯/운고 래더 클릭 → 인스펙터', resize, frame, click, wheel, overlay2d: true };
}
