// 01 TOWER AR — 관제탑 1인칭 시점 (Canvas 2D 원근 투영)
import { clamp, lerp, smooth, rad, deg, angDiff, lerpAngle, sunPos, OKTA_NAME, CAT_COLOR } from '../lib/weather.js';
import { C, FONT, mix, rgb, rng, gauss, LAYER_COL } from '../lib/theme.js';

const SKY = [ // 태양고도, 천정, 지평선(새벽), 지평선(노을)
  [-18, [3, 6, 14], [8, 12, 24], [8, 12, 24]],
  [-9, [7, 14, 36], [36, 34, 72], [50, 32, 60]],
  [-3, [22, 40, 90], [150, 96, 132], [196, 96, 92]],
  [1.5, [44, 84, 150], [244, 154, 122], [255, 138, 58]],
  [8, [58, 112, 184], [214, 204, 202], [238, 196, 150]],
  [28, [38, 116, 200], [172, 206, 236], [180, 208, 236]],
];
function skyAt(el, morning) {
  let i = 0; while (i < SKY.length - 2 && el > SKY[i + 1][0]) i++;
  const a = SKY[i], b = SKY[i + 1], f = clamp((el - a[0]) / (b[0] - a[0]), 0, 1), k = morning ? 2 : 3;
  return { zen: mix(a[1], b[1], f), hor: mix(a[k], b[k], f) };
}
const mkSprite = (seed) => {
  const c = document.createElement('canvas'); c.width = c.height = 128; const x = c.getContext('2d'), r = rng(seed);
  for (let i = 0; i < 16; i++) {
    const px = 64 + gauss(r) * 20, py = 64 + gauss(r) * 14, rr = 18 + r() * 24;
    const g = x.createRadialGradient(px, py, 0, px, py, rr); g.addColorStop(0, 'rgba(255,255,255,.55)'); g.addColorStop(1, 'rgba(255,255,255,0)');
    x.fillStyle = g; x.fillRect(px - rr, py - rr, rr * 2, rr * 2);
  }
  return c;
};

export function createTower(G) {
  const R = 14000, CAM_H = 30;
  let w = 0, h = 0, lc, lx, sprites, cells = [], stars = [], drops = [], hills, pan = 0, yawBase = null, drag = null;
  const drift = [{ x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }, { x: 0, z: 0 }];
  let tags = [];

  function build() {
    sprites = [mkSprite(3), mkSprite(11), mkSprite(29), mkSprite(47)];
    cells = [0, 1, 2, 3].map((k) => {
      const r = rng(100 + k * 31), out = [];
      for (let c = 0; c < 80; c++) {
        const cx = (r() * 2 - 1) * R, cz = (r() * 2 - 1) * R, th = r(), n = 5 + Math.floor(r() * 8);
        for (let j = 0; j < n; j++) out.push({ x: cx + gauss(r) * 1500, z: cz + gauss(r) * 1500, th: clamp(th + (r() - 0.5) * 0.06, 0, 1), s: 1000 + r() * 1800, sp: Math.floor(r() * 4), fl: r() });
      }
      return out;
    });
    const r = rng(7); stars = Array.from({ length: 260 }, () => ({ az: r() * 360, el: Math.pow(r(), 1.6) * 85, b: 0.3 + r() * 0.7, ph: r() * 6 }));
    drops = Array.from({ length: 900 }, () => ({ x: r(), y: r(), d: r(), v: 0.6 + r() * 0.8 }));
    hills = [0, 1].map((k) => { const rr = rng(900 + k); let a = 0, b = 0, c = 0; const ph = [rr() * 6, rr() * 6, rr() * 6]; return (az) => { a = Math.sin(rad(az) * 2.3 + ph[0]) * 0.5 + Math.sin(rad(az) * 5.1 + ph[1]) * 0.3 + Math.sin(rad(az) * 11 + ph[2]) * 0.12; return (a + 1) * 0.5; }; });
  }
  build();

  function resize(W, H) {
    w = W; h = H;
    lc = document.createElement('canvas'); lc.width = Math.ceil(W / 2); lc.height = Math.ceil(H / 2); lx = lc.getContext('2d');
  }

  function frame(Wx) {
    const { ctx, dt, t, S, ap, view } = G;
    const L = G.layers;
    const cx = (view.x0 + view.x1) / 2, f = (w / 2) / Math.tan(rad(39));
    const y0 = h * 0.57;
    // --- 시점: 사용 활주로 방향
    const best = G.best?.best;
    const targetYaw = best ? best.hdg : (yawBase ?? G.ap.strips[0].hdg);
    yawBase = yawBase == null ? targetYaw : lerpAngle(yawBase, targetYaw, 1 - Math.exp(-dt * 1.5));
    const yaw = (yawBase + 9 + pan + 360) % 360, fw = [Math.sin(rad(yaw)), Math.cos(rad(yaw))], rt = [Math.cos(rad(yaw)), -Math.sin(rad(yaw))];
    const toCam = (e, n) => ({ x: e * rt[0] + n * rt[1], z: e * fw[0] + n * fw[1] });

    // --- 광원
    const sun = sunPos(Wx.ms, ap.lat, ap.lon), morning = sun.az < 180;
    const light = smooth(-7, 9, sun.el), twi = smooth(-9, -1, sun.el) * (1 - smooth(3, 14, sun.el));
    const cov = clamp(Wx.cover / 8, 0, 1), sig = 3.912 / Math.max(150, Wx.vis);
    const sk = skyAt(sun.el, morning);
    const grey = (c, a) => { const l = (c[0] * 0.3 + c[1] * 0.59 + c[2] * 0.11) * (1 - 0.18 * a); return mix(c, [l, l * 1.02, l * 1.06], a * 0.75); };
    const cloudy = cov * (0.55 + 0.45 * smooth(0, 1, Wx.layers.reduce((m, l) => (l ? Math.max(m, l.amt / 8 * (l.base < 100 ? 1 : 0.7)) : m), 0)));
    const zen = grey(sk.zen, cloudy), hor = grey(sk.hor, cloudy * 0.9);
    const fogC = mix(hor, [150, 156, 162].map((v) => v * (0.12 + 0.88 * light)), 0.55);

    // --- 하늘
    let g = ctx.createLinearGradient(0, 0, 0, y0);
    g.addColorStop(0, rgb(zen)); g.addColorStop(0.75, rgb(mix(zen, hor, 0.7))); g.addColorStop(1, rgb(hor));
    ctx.fillStyle = g; ctx.fillRect(0, 0, w, y0 + 2);
    const sky2scr = (az, el) => { const a = angDiff(yaw, az); if (Math.abs(a) > 80 || el < -5) return null; const r = rad(a); return { x: cx + f * Math.tan(r), y: y0 - (f * Math.tan(rad(el))) / Math.cos(r), a }; };
    // 별
    const night = 1 - smooth(-14, -4, sun.el);
    if (night > 0.02) for (const s of stars) {
      const p = sky2scr(s.az, s.el); if (!p) continue;
      const a = night * s.b * (1 - cloudy * 0.95) * (0.7 + 0.3 * Math.sin(t * 2 + s.ph)); if (a < 0.03) continue;
      ctx.fillStyle = `rgba(210,230,255,${a})`; ctx.fillRect(p.x, p.y, 1.4, 1.4);
    }
    // 태양 / 달(연출용: 태양 반대편)
    const body = (az, el, rr, col, strength) => {
      const p = sky2scr(az, el); if (!p) return;
      const gg = ctx.createRadialGradient(p.x, p.y, 0, p.x, p.y, rr * 9);
      gg.addColorStop(0, rgb(col, 0.55 * strength)); gg.addColorStop(1, rgb(col, 0));
      ctx.fillStyle = gg; ctx.fillRect(p.x - rr * 9, p.y - rr * 9, rr * 18, rr * 18);
      ctx.fillStyle = rgb(col, strength); ctx.beginPath(); ctx.arc(p.x, p.y, rr, 0, 7); ctx.fill();
    };
    if (sun.el > -4) body(sun.az, sun.el, 16, mix([255, 150, 70], [255, 248, 226], smooth(0, 14, sun.el)), (1 - cloudy * 0.9) * smooth(-4, 0, sun.el));
    if (sun.el < -2) body((sun.az + 180) % 360, clamp(-sun.el * 0.8 + 8, 6, 50), 10, [226, 234, 250], (1 - cloudy * 0.95) * smooth(-2, -9, sun.el) * 0.9);

    // --- 원경 산 (안개 감쇠)
    const hillCol = (d) => { const a = 1 - Math.exp(-sig * d); return mix(mix([20, 30, 28], [96, 110, 120], light), fogC, a); };
    [[1, 26000, 0.040], [0, 8500, 0.022]].forEach(([k, d, amp]) => {
      const col = hillCol(d); ctx.fillStyle = rgb(col); ctx.beginPath(); ctx.moveTo(0, y0 + 2);
      for (let x = 0; x <= w; x += 6) { const az = yaw + deg(Math.atan((x - cx) / f)); ctx.lineTo(x, y0 + 2 - h * amp * hills[k](az) * (0.25 + 0.75 * hills[k](az * 0.7 + 90))); }
      ctx.lineTo(w, y0 + 2); ctx.fill();
    });

    // --- 지면
    const gcol = mix(mix([16, 20, 20], [58, 70, 56], light), [190, 90, 50], twi * 0.12);
    g = ctx.createLinearGradient(0, y0, 0, h);
    g.addColorStop(0, rgb(mix(gcol, fogC, 0.8 * (1 - Math.exp(-sig * 700))))); g.addColorStop(0.25, rgb(mix(gcol, fogC, 0.35 * Math.min(1, sig * 1500)))); g.addColorStop(1, rgb(mix(gcol, [0, 0, 0], 0.25)));
    ctx.fillStyle = g; ctx.fillRect(0, y0, w, h - y0);

    // 지상 AR 격자
    if (L.tags) {
      ctx.strokeStyle = 'rgba(0,229,255,.09)'; ctx.lineWidth = 1; ctx.beginPath();
      const gp = (e, n) => { const c = toCam(e, n); return c.z > 8 ? { x: cx + (f * c.x) / c.z, y: y0 + (f * CAM_H) / c.z } : null; };
      const E0 = 4000;
      for (let a = -E0; a <= E0; a += 500) {
        for (const dirv of [0, 1]) { let pen = false; for (let b = -E0; b <= E0; b += 250) {
          const p = dirv ? gp(b, a) : gp(a, b); if (!p || p.x < -2000 || p.x > w + 2000) { pen = false; continue; }
          if (pen) ctx.lineTo(p.x, p.y); else ctx.moveTo(p.x, p.y); pen = true; } }
      }
      ctx.stroke();
    }

    // --- 활주로
    drawRunways(ctx, { ap, yaw, yawBase, fw, rt, toCam, cx, f, y0, sig, light, twi, fogC, Wx });

    // --- 안개 띠/지평선 헤이즈
    const fogA = clamp(Wx.fog, 0, 1);
    const hh = lerp(0.03, 0.34, Math.sqrt(fogA)) * h;
    g = ctx.createLinearGradient(0, y0 - hh, 0, y0 + hh * 0.35);
    g.addColorStop(0, rgb(fogC, 0)); g.addColorStop(0.7, rgb(fogC, 0.25 + 0.7 * fogA)); g.addColorStop(1, rgb(fogC, 0.1 + 0.8 * fogA));
    ctx.fillStyle = g; ctx.fillRect(0, y0 - hh, w, hh * 1.35);

    // --- 구름
    const wind = { e: -Math.sin(rad(Wx.wdir)), n: -Math.cos(rad(Wx.wdir)) }; // 바람이 향하는 방향
    const tags2 = [];
    if (L.clouds) {
      const order = [0, 1, 2, 3].filter((k) => Wx.layers[k] && Wx.layers[k].amt > 0.05).sort((a, b) => Wx.layers[b].base - Wx.layers[a].base);
      for (const k of order) {
        const ly = Wx.layers[k], H = Math.max(40, ly.base * 100 * 0.3048), covK = clamp(ly.amt / 8, 0, 1);
        const sp = (Wx.wspd + 4) * 22 * (1 + k * 0.15);
        drift[k].x += wind.e * sp * G.dt; drift[k].z += wind.n * sp * G.dt;
        lx.setTransform(1, 0, 0, 1, 0, 0); lx.clearRect(0, 0, lc.width, lc.height); lx.setTransform(0.5, 0, 0, 0.5, 0, 0);
        const vis = [];
        const wrap = (v) => ((((v + R) % (2 * R)) + 2 * R) % (2 * R)) - R;
        for (const c of cells[k]) {
          const a0 = smooth(c.th - 0.03, c.th + 0.14, covK * 1.04); if (a0 < 0.02) continue;
          const e = wrap(c.x + drift[k].x), n = wrap(c.z + drift[k].z), cc = toCam(e, n);
          if (cc.z < 300 || cc.z > 16000) continue;
          const edge = 1 - smooth(R * 0.78, R, Math.max(Math.abs(e), Math.abs(n)));
          vis.push({ c, a: a0 * edge, x: cc.x, z: cc.z });
        }
        vis.sort((a, b) => b.z - a.z);
        const flat = lerp(0.46, 0.2, covK), tall = ly.base < 40 ? 1.3 : 1;
        for (const v of vis) {
          const sx = cx + (f * v.x) / v.z, sy = y0 - (f * (H - CAM_H)) / v.z, sz = (v.c.s * f) / v.z;
          if (sx < -sz || sx > w + sz) continue;
          const al = v.a * (0.28 + 0.5 * covK) * Math.exp(-sig * v.z * 0.5) * smooth(300, 1200, v.z);
          if (al < 0.01) continue;
          lx.globalAlpha = Math.min(1, al); const sw = Math.min(sz, w * 0.9);
          lx.drawImage(sprites[v.c.sp], sx - sw, sy - sw * flat * tall * 0.6, sw * 2, sw * flat * tall * 1.2);
        }
        lx.globalAlpha = 1; lx.setTransform(1, 0, 0, 1, 0, 0);
        const dark = clamp(covK * 0.5 + (ly.base < 60 ? 0.2 : 0) + Wx.pr * 0.25, 0, 0.85);
        const lit = mix(mix([34, 44, 72], [244, 246, 250], light), [255, 170, 120], twi * 0.55), shd = mix(mix([10, 14, 28], [128, 138, 154], light), [90, 62, 84], twi * 0.5);
        const gg = lx.createLinearGradient(0, 0, 0, y0 / 2);
        gg.addColorStop(0, rgb(mix(lit, shd, dark * 0.5))); gg.addColorStop(1, rgb(mix(lit, shd, 0.45 + dark * 0.55)));
        lx.globalCompositeOperation = 'source-atop'; lx.fillStyle = gg; lx.fillRect(0, 0, lc.width, lc.height); lx.globalCompositeOperation = 'source-over';
        ctx.drawImage(lc, 0, 0, w, h);
        // AR 앵커: 구름 밑면
        const dz = 2300 + k * 900, dx = -520 + k * 420;
        const bc = { x: cx + (f * dx) / dz, y: y0 - (f * (H - CAM_H)) / dz };
        tags2.push({ id: 'L' + (k + 1), k, ax: bc.x, ay: bc.y, col: LAYER_COL[k], lines: [`L${k + 1} ${OKTA_NAME(ly.amt)} ${String(Math.round(ly.base)).padStart(3, '0')}`, `${Math.round(ly.base * 100).toLocaleString()} ft AGL`], alert: ly.amt >= 4.5 && ly.base < 15 });
      }
    }

    // --- 안개 전체 베일 + 야간 활주로 등화는 runway 에서
    if (fogA > 0.02) { ctx.fillStyle = rgb(fogC, fogA * 0.5); ctx.fillRect(0, 0, w, h); }
    // 강수 어둡게
    if (Wx.pr > 0.02) { ctx.fillStyle = `rgba(6,10,16,${Math.min(0.32, Wx.pr * 0.2)})`; ctx.fillRect(0, 0, w, h); }

    drawPrecip(ctx, Wx, wind, rt, fw, light);

    // --- AR 오버레이
    tags = [];
    drawCompass(ctx, cx, yaw, f);
    drawReticle(ctx, cx, y0);
    if (L.tags) arTags(ctx, { Wx, tags2, cx, f, y0, yaw, fw, rt, toCam, wind, view, ap, sun });
  }

  function drawRunways(ctx, o) {
    const { ap, yawBase, toCam, cx, f, y0, sig, light, fogC, Wx } = o;
    const mainFw = [Math.sin(rad(yawBase)), Math.cos(rad(yawBase))], mainRt = [Math.cos(rad(yawBase)), -Math.sin(rad(yawBase))];
    // 카메라 위치(공항 중심 기준): 사용 활주로 축 좌측 220m, 시단 쪽
    const main = G.best?.best?.strip || ap.strips[0];
    const camE = -mainRt[0] * (110 - main.off) - mainFw[0] * main.len * 0.4, camN = -mainRt[1] * (110 - main.off) - mainFw[1] * main.len * 0.4;
    const night = 1 - light;
    G.towerCam = { camE, camN };
    const proj = (e, n, y = 0) => { const c = toCam(e - camE, n - camN); return c.z > 4 ? { x: cx + (f * c.x) / c.z, y: y0 + (f * (CAM_H - y)) / c.z, z: c.z } : null; };
    const surf = mix([20, 22, 26], [78, 82, 90], light), edgeC = mix([60, 62, 70], [210, 212, 215], light);
    const attn = (z) => 1 - Math.exp(-sig * z);
    const lights = [];
    for (const s of ap.strips) {
      const a = [Math.sin(rad(s.hdg)), Math.cos(rad(s.hdg))], p = [Math.cos(rad(s.hdg)), -Math.sin(rad(s.hdg))], wd = 22;
      const P = (u, v) => proj(a[0] * u + p[0] * (v + s.off), a[1] * u + p[1] * (v + s.off));
      // 면 (먼 곳 → 가까운 곳)
      const step = 100, N = Math.ceil(s.len / step), segs = [];
      for (let i = 0; i < N; i++) { const u0 = -s.len / 2 + i * step, u1 = Math.min(s.len / 2, u0 + step + 3); const q = [P(u0, -wd), P(u0, wd), P(u1, wd), P(u1, -wd)]; if (q.every(Boolean)) segs.push({ q, z: (q[0].z + q[2].z) / 2, u0 }); }
      segs.sort((x, y) => y.z - x.z);
      for (const sg of segs) {
        ctx.fillStyle = rgb(mix(surf, fogC, attn(sg.z))); ctx.beginPath(); ctx.moveTo(sg.q[0].x, sg.q[0].y); for (let i = 1; i < 4; i++) ctx.lineTo(sg.q[i].x, sg.q[i].y); ctx.fill();
      }
      // 중심선 점선, 엣지, 시단
      for (const sg of segs) {
        const ca = 1 - attn(sg.z);
        const p0 = P(sg.u0 + 15, -0.6), p1 = P(sg.u0 + 45, 0.6), p2 = P(sg.u0 + 15, 0.6), p3 = P(sg.u0 + 45, -0.6);
        if (p0 && p1 && p2 && p3) { ctx.fillStyle = rgb(edgeC, ca * 0.9); ctx.beginPath(); ctx.moveTo(p0.x, p0.y); ctx.lineTo(p2.x, p2.y); ctx.lineTo(p1.x, p1.y); ctx.lineTo(p3.x, p3.y); ctx.fill(); }
      }
      for (const side of [-1, 1]) {
        ctx.beginPath(); let pen = false;
        for (let u = -s.len / 2; u <= s.len / 2; u += 150) { const q = P(u, side * (wd - 1)); if (!q) { pen = false; continue; } pen ? ctx.lineTo(q.x, q.y) : ctx.moveTo(q.x, q.y); pen = true; }
        ctx.strokeStyle = rgb(edgeC, 0.5 * (1 - attn(500) * 0.6)); ctx.lineWidth = 1; ctx.stroke();
      }
      for (const [end, ue] of [[s.a, -s.len / 2], [s.b, s.len / 2]]) { // 시단 바
        const sgn = ue < 0 ? 1 : -1;
        for (let b = -5; b <= 5; b++) { const q = [P(ue + sgn * 8, b * 3.6 - 1.1), P(ue + sgn * 8, b * 3.6 + 1.1), P(ue + sgn * 38, b * 3.6 + 1.1), P(ue + sgn * 38, b * 3.6 - 1.1)]; if (!q.every(Boolean)) continue;
          ctx.fillStyle = rgb(edgeC, (1 - attn(q[0].z)) * 0.85); ctx.beginPath(); ctx.moveTo(q[0].x, q[0].y); q.slice(1).forEach((z) => ctx.lineTo(z.x, z.y)); ctx.fill(); }
      }
      // 등화 수집 (야간)
      if (night > 0.12 || sig > 0.0006) for (let u = -s.len / 2; u <= s.len / 2; u += 60) for (const v of [-wd - 1.5, wd + 1.5, 0]) {
        const q = P(u, v); if (q) lights.push({ ...q, c: v === 0 ? [255, 255, 235] : (u > s.len / 2 - 600 ? [255, 120, 90] : [255, 236, 200]), edge: v !== 0 });
      }
    }
    if (lights.length) {
      ctx.globalCompositeOperation = 'lighter';
      const I = clamp(night * 1.1 + 0.18 + Wx.fog * 0.35, 0, 1);
      for (const l of lights) {
        const ex = Math.exp(-sig * 0.45 * l.z); if (ex < 0.02) continue;
        const rr = (1.6 + Wx.fog * 3.2) * Math.min(2.4, Math.max(0.7, 520 / l.z * 2.6)), a = I * ex * (l.edge ? 0.9 : 0.55);
        const g = ctx.createRadialGradient(l.x, l.y, 0, l.x, l.y, rr * 3); g.addColorStop(0, rgb(l.c, a)); g.addColorStop(0.3, rgb(l.c, a * 0.35)); g.addColorStop(1, rgb(l.c, 0));
        ctx.fillStyle = g; ctx.fillRect(l.x - rr * 3, l.y - rr * 3, rr * 6, rr * 6);
      }
      ctx.globalCompositeOperation = 'source-over';
    }
    // 활주로 번호 (사용 단)
    const be = G.best?.best;
    if (be && G.layers.tags) {
      const s = be.strip, u = be.id === s.a ? -s.len / 2 + 160 : s.len / 2 - 160;
      const a = [Math.sin(rad(s.hdg)), Math.cos(rad(s.hdg))], p = [Math.cos(rad(s.hdg)), -Math.sin(rad(s.hdg))];
      G.towerRwyAnchor = proj(a[0] * u + p[0] * s.off, a[1] * u + p[1] * s.off);
    }
    // 바람자루 월드 위치
    G.towerSock = proj(mainFw[0] * 200 + mainRt[0] * -40 + camE, mainFw[1] * 200 + mainRt[1] * -40 + camN);
    G.towerProj = proj;
  }

  function drawPrecip(ctx, Wx, wind, rt, fw, light) {
    const inten = Math.min(1.4, Wx.pr), n = Math.floor(drops.length * clamp(inten, 0, 1.2) / 1.2);
    if (n < 2) return;
    const snow = Wx.ps / Math.max(0.01, Wx.pr) > 0.5;
    const lat = wind.e * rt[0] + wind.n * rt[1]; // 화면 가로 성분
    const slant = clamp(lat * Wx.wspd * 0.035, -0.8, 0.8) + 0.08;
    ctx.lineWidth = 1; const col = light > 0.4 ? '190,205,220' : '170,195,230';
    for (let i = 0; i < n; i++) {
      const d = drops[i], sp = (snow ? 90 : 900) * d.v * (0.4 + d.d) * G.dt;
      d.y += sp / h; d.x += (sp / w) * slant * (snow ? 1.5 : 1) + (snow ? Math.sin(G.t * 2 + i) * 0.0004 : 0);
      if (d.y > 1) { d.y = -0.05; d.x = Math.random(); } if (d.x > 1.05) d.x -= 1.1; if (d.x < -0.05) d.x += 1.1;
      const x = d.x * w, y = d.y * h, a = (0.15 + 0.4 * d.d) * Math.min(1, inten + 0.2);
      if (snow) { ctx.fillStyle = `rgba(235,242,250,${a + 0.2})`; ctx.fillRect(x, y, 1 + d.d * 2, 1 + d.d * 2); }
      else { const len = 8 + d.d * 22; ctx.strokeStyle = `rgba(${col},${a})`; ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x - slant * len, y - len); ctx.stroke(); }
    }
  }

  function drawCompass(ctx, cx, yaw, f) {
    const y = 92; ctx.font = FONT; ctx.textAlign = 'center'; ctx.textBaseline = 'alphabetic';
    ctx.strokeStyle = 'rgba(0,229,255,.55)'; ctx.fillStyle = 'rgba(0,229,255,.85)'; ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(cx - f * 0.6, y); ctx.lineTo(cx + f * 0.6, y); ctx.stroke();
    for (let d = Math.floor((yaw - 36) / 5) * 5; d <= yaw + 36; d += 5) {
      const x = cx + f * Math.tan(rad(d - yaw)); if (Math.abs(x - cx) > f * 0.6) continue;
      const dd = ((d % 360) + 360) % 360, big = dd % 15 === 0;
      ctx.beginPath(); ctx.moveTo(x, y); ctx.lineTo(x, y + (big ? 8 : 4)); ctx.stroke();
      if (dd % 30 === 0) { const lab = { 0: 'N', 90: 'E', 180: 'S', 270: 'W' }[dd] || String(dd).padStart(3, '0'); ctx.fillText(lab, x, y - 5); }
    }
    ctx.fillStyle = C.cy; ctx.beginPath(); ctx.moveTo(cx, y + 11); ctx.lineTo(cx - 5, y + 19); ctx.lineTo(cx + 5, y + 19); ctx.fill();
    ctx.fillText(`HDG ${String(Math.round(yaw) % 360).padStart(3, '0')}°`, cx, y + 33);
  }
  function drawReticle(ctx, cx, y0) {
    ctx.strokeStyle = 'rgba(0,229,255,.35)'; ctx.lineWidth = 1; ctx.setLineDash([2, 5]);
    ctx.beginPath(); ctx.moveTo(0, y0); ctx.lineTo(w, y0); ctx.stroke(); ctx.setLineDash([]);
    ctx.beginPath(); ctx.moveTo(cx - 16, y0); ctx.lineTo(cx - 5, y0); ctx.moveTo(cx + 5, y0); ctx.lineTo(cx + 16, y0); ctx.moveTo(cx, y0 - 16); ctx.lineTo(cx, y0 - 5); ctx.moveTo(cx, y0 + 5); ctx.lineTo(cx, y0 + 16); ctx.stroke();
    ctx.fillStyle = 'rgba(0,229,255,.5)'; ctx.font = FONT; ctx.textAlign = 'left'; ctx.fillText('HORIZON  EL 0°', 12 + (G.view.x0), y0 - 6);
  }

  function box(ctx, t, x, y, lines, col, alert, sel) {
    ctx.font = FONT; const wd = Math.max(...lines.map((l) => ctx.measureText(l).width)) + 20, hg = lines.length * 15 + 8;
    ctx.fillStyle = 'rgba(5,9,15,.78)'; ctx.fillRect(x, y, wd, hg);
    ctx.strokeStyle = alert ? C.am : col; ctx.lineWidth = sel ? 2 : 1; ctx.strokeRect(x + 0.5, y + 0.5, wd, hg);
    ctx.fillStyle = alert ? C.am : col; ctx.fillRect(x, y, 3, hg);
    ctx.textAlign = 'left'; ctx.textBaseline = 'alphabetic';
    lines.forEach((l, i) => { ctx.fillStyle = i === 0 ? (alert ? C.am : '#eaf8fd') : '#8ca4b4'; ctx.fillText(l, x + 10, y + 16 + i * 15); });
    tags.push({ id: t, x, y, w: wd, h: hg });
    return { w: wd, h: hg };
  }

  function arTags(ctx, o) {
    const { Wx, tags2, cx, f, y0, yaw, rt, fw, wind, view, ap } = o;
    const items = [];
    // 구름 층
    for (const t of tags2) items.push({ ...t });
    // 시정 (지면 가시거리 마커)
    const vz = Math.min(Wx.vis, 12000);
    items.push({ id: 'vis', ax: cx, ay: y0 + (f * CAM_H) / Math.max(60, vz), col: C.cy, alert: Wx.vis < 5000, lines: [`VIS ${Wx.vis >= 9999 ? '≥10 km' : Math.round(Wx.vis / 10) * 10 + ' m'}`, `${Wx.wx.length ? Wx.wx.join(' ') : 'NO WX'}`] });
    // 바람자루 / 풍향풍속
    if (G.towerSock) {
      const s = G.towerSock, toward = [wind.e, wind.n], cx2 = toward[0] * rt[0] + toward[1] * rt[1], cz2 = toward[0] * fw[0] + toward[1] * fw[1];
      const droop = clamp(Wx.wspd / 14, 0.05, 1), sc = Math.min(2.4, 380 / s.z * 2.2) * 3.2, base = { x: s.x, y: s.y - 14 * sc * 0.5 };
      const hp = { x: s.x, y: s.y - 12 * sc * 0.55 };
      ctx.strokeStyle = 'rgba(210,214,220,.9)'; ctx.lineWidth = Math.max(1, sc * 0.15); ctx.beginPath(); ctx.moveTo(s.x, s.y); ctx.lineTo(hp.x, hp.y); ctx.stroke();
      const ang = Math.atan2(-(1 - droop) * 1.2 + 0.0, 1), L = 7 * sc, seg = 5;
      let px = hp.x, py = hp.y;
      for (let i = 0; i < seg; i++) {
        const k = i / seg, wob = Math.sin(G.t * 6 + i * 1.3) * 0.08 * droop;
        const dx = cx2 * L / seg * (0.7 + 0.3 * droop) * 1.2, dy = (1 - droop) * L / seg * 0.9 * (i + 1) * 0.5 + wob * L * 0.2 - cz2 * L * 0.04;
        const nx = px + dx, ny = py + dy, r0 = (1 - k) * sc * 0.9 + 1, r1 = (1 - k - 1 / seg) * sc * 0.9 + 0.8;
        ctx.fillStyle = i % 2 ? '#e9e9ea' : '#ff7a2e'; ctx.beginPath(); ctx.moveTo(px, py - r0); ctx.lineTo(nx, ny - r1); ctx.lineTo(nx, ny + r1); ctx.lineTo(px, py + r0); ctx.fill(); px = nx; py = ny;
      }
      items.push({ id: 'wind', ax: hp.x, ay: hp.y, col: C.cy, alert: Wx.gustAdd > 0.5, lines: [`WIND ${String(Math.round(Wx.wdir) % 360).padStart(3, '0')}° ${Math.round(Wx.wspd)}KT${Wx.gustAdd > 0.5 ? ' G' + Math.round(Wx.gustSpd) : ''}`, G.best?.best ? `RWY IN USE ${G.best.best.id}` : 'CALM'] });
    }
    // 기온/기압 (하늘 상단)
    items.push({ id: 'qnh', ax: cx - f * 0.3, ay: y0 - h * 0.34, col: C.cy, lines: [`T ${Wx.temp != null ? Wx.temp.toFixed(1) : '--'}°C`, `QNH ${Wx.qnh.toFixed(1)}`], noLeaderDot: true });
    // 비행등급
    items.push({ id: 'cat', ax: cx + f * 0.25, ay: y0 - h * 0.3, col: CAT_COLOR[Wx.cat.lv], alert: Wx.cat.lv >= 2, lines: [`FLT CAT ${Wx.cat.name}`, `CIG ${Wx.ceil == null ? 'NONE' : Math.round(Wx.ceil).toLocaleString() + ' ft'}`] });

    // 우측 열에 박스 배치
    const colX = view.x1 - 220, startY = 140; let yy = startY;
    const right = items.filter((i) => /^L\d/.test(i.id) || ['wind', 'vis'].includes(i.id)).sort((a, b) => a.ay - b.ay);
    const free = items.filter((i) => !right.includes(i));
    ctx.save();
    for (const it of right) {
      if (it.ax < -60 || it.ax > w + 60) continue;
      const bh = it.lines.length * 15 + 8, ty = yy; yy += bh + 12;
      ctx.strokeStyle = it.alert ? C.am : it.col; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(it.ax, it.ay); ctx.lineTo(colX - 26, ty + bh / 2); ctx.lineTo(colX, ty + bh / 2); ctx.stroke();
      ctx.fillStyle = it.alert ? C.am : it.col; ctx.beginPath(); ctx.arc(it.ax, it.ay, 3, 0, 7); ctx.fill(); ctx.strokeStyle = it.alert ? C.am : it.col; ctx.beginPath(); ctx.arc(it.ax, it.ay, 8, 0, 7); ctx.stroke();
      box(ctx, it.id, colX, ty, it.lines, it.col, it.alert, G.S.sel === it.id);
    }
    // 좌측 단독 박스
    let lx0 = view.x0 + 14, ly0 = 140;
    for (const it of free) { const r = box(ctx, it.id, lx0, ly0, it.lines, it.col, it.alert, G.S.sel === it.id); ly0 += r.h + 10; }
    // 사용 활주로 AR 라벨
    if (G.towerRwyAnchor && G.best?.best) {
      const q = G.towerRwyAnchor; ctx.fillStyle = C.cy; ctx.textAlign = 'center'; ctx.font = '600 13px ui-monospace,Menlo,monospace'; ctx.fillText('RWY ' + G.best.best.id, clamp(q.x, 60, w - 60), clamp(q.y - 8, y0 + 8, h - 10));
    }
    ctx.restore();
  }

  function click(x, y) { for (let i = tags.length - 1; i >= 0; i--) { const t = tags[i]; if (x >= t.x && x <= t.x + t.w && y >= t.y && y <= t.y + t.h) return t.id; } return null; }
  function pointer(type, x, y, ev) {
    if (type === 'down') drag = { x, pan };
    else if (type === 'move' && drag) pan = clamp(drag.pan - ((x - drag.x) / w) * 70, -50, 50);
    else if (type === 'up') drag = null;
    else if (type === 'dbl') pan = 0;
  }
  return { id: 'tower', hint: '<b>DRAG</b> 시선 회전 · <b>DBL-CLICK</b> 정면 복귀 · 태그 클릭 → 인스펙터', resize, frame, click, pointer, overlay2d: true };
}
