// 03 3D STRATA — Z=시간, Y=고도(0–12,000ft). 구름층은 반투명 지층, 바닥에 기온/강수 리본.
import { THREE, textSprite, tempColor, dispose } from '../lib/three-utils.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { sampleAt, fmtHM, p2, PIN_KINDS, clamp, OKTA_NAME } from '../lib/weather.js';
import { LAYER_COL } from '../lib/theme.js';

const YK = 1 / 1000, HW = 6, YMAX = 12;

export function createStrata(G) {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(46, 1, 0.1, 600), root = new THREE.Group(); scene.add(root);
  const controls = new OrbitControls(cam, G.c3dEvents); controls.enableDamping = true; controls.dampingFactor = 0.08; controls.maxPolarAngle = Math.PI * 0.495; controls.minDistance = 4; controls.maxDistance = 140; controls.enabled = false;
  cam.position.set(-17, 9.5, -12); controls.target.set(0, 4.5, 4);
  let kZ = 2, built = null, cursor, nowLabel, meshes = [], follow = true, curZ = 0, userMoved = false, ray = new THREE.Raycaster();
  controls.addEventListener('start', () => { userMoved = true; });

  const zOf = (ms) => ((ms - G.S.tMin) / 3600e3) * kZ;
  const msOf = (z) => G.S.tMin + (z / kZ) * 3600e3;

  function build() {
    if (built) { root.remove(built); dispose(built); }
    const S = G.S; if (!S.recs.length) return;
    const g = new THREE.Group(); built = g; root.add(g); meshes = [];
    const hours = (S.tMax - S.tMin) / 3600e3; kZ = clamp(150 / Math.max(1, hours), 0.35, 2);
    const Z = zOf(S.tMax);
    // --- 바닥 격자 + 축
    const lines = [], axisCol = new THREE.Color('#00e5ff');
    const pos = [];
    const seg = (a, b) => pos.push(...a, ...b);
    for (let x = -HW; x <= HW + 0.01; x += 3) seg([x, 0, 0], [x, 0, Z]);
    const stepH = hours > 72 ? 24 : hours > 24 ? 6 : 3;
    const labels = [];
    const first = Math.ceil((S.tMin + 9 * 3600e3) / (stepH * 3600e3)) * stepH * 3600e3 - 9 * 3600e3;
    for (let ms = first; ms <= S.tMax; ms += stepH * 3600e3) {
      const z = zOf(ms); seg([-HW, 0, z], [HW, 0, z]);
      const kst = new Date(ms + 9 * 3600e3), isDay = kst.getUTCHours() === 0;
      const lab = textSprite(isDay ? `${p2(kst.getUTCMonth() + 1)}/${p2(kst.getUTCDate())} 00:00` : `${p2(kst.getUTCHours())}:00`, { color: isDay ? '#00e5ff' : '#5d7384', size: 24, scale: 0.01 });
      lab.position.set(-HW - 1.2, 0.05, z); g.add(lab);
      if (isDay) seg([-HW, 0, z], [-HW, YMAX, z]);
    }
    const gm = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)), new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.16 })); g.add(gm);
    // 고도 눈금 (뒤쪽 벽면: x=-HW 평면)
    const ap = [];
    for (let ft = 0; ft <= 12000; ft += 2000) { const y = ft * YK; ap.push(-HW, y, 0, -HW, y, Z); ap.push(-HW, y, 0, -HW - 0.4, y, 0); const l = textSprite(ft ? `${ft / 1000}k ft` : '0 ft', { color: '#5d7384', size: 22, scale: 0.009 }); l.position.set(-HW - 1.6, y, 0); g.add(l); }
    const am = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(ap, 3)), new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.1 })); g.add(am);
    // 운항등급 경계면 (500 / 1000 / 3000 ft)
    [[500, '#ff3b5c'], [1000, '#ffb300'], [3000, '#4aa8ff']].forEach(([ft, col]) => {
      const gg = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(HW, ft * YK, 0), new THREE.Vector3(HW, ft * YK, Z)]);
      const ln = new THREE.Line(gg, new THREE.LineDashedMaterial({ color: col, transparent: true, opacity: 0.55, dashSize: 0.4, gapSize: 0.3 })); ln.computeLineDistances(); g.add(ln);
      const l = textSprite(`${ft}ft`, { color: col, size: 20, scale: 0.008 }); l.position.set(HW + 0.9, ft * YK, 0); g.add(l);
    });
    // --- 샘플링
    const n = Math.min(900, Math.max(40, Math.round(hours * 4))), smp = [];
    for (let i = 0; i <= n; i++) smp.push(sampleAt(S.recs, S.tMin + ((S.tMax - S.tMin) * i) / n));
    // --- 구름 지층 (프리즘 슬래브)
    for (let k = 0; k < 4; k++) {
      const P = [], I = [], col = new THREE.Color(LAYER_COL[k]);
      const ys = smp.map((s) => (s.layers[k] ? s.layers[k].base * 100 * YK : null));
      for (let i = 1; i < ys.length; i++) if (ys[i] == null) ys[i] = ys[i - 1];           // 층이 없는 구간은 인접 고도 유지(급강하 방지)
      for (let i = ys.length - 2; i >= 0; i--) if (ys[i] == null) ys[i] = ys[i + 1];
      smp.forEach((s, i) => {
        const l = s.layers[k], cov = l ? clamp(l.amt / 8, 0, 1) : 0, w = Math.max(0.02, cov * HW * 2 * 0.98) / 2, y = ys[i] ?? 0, th = l ? 0.25 + 0.55 * cov : 0.001, z = zOf(s.ms);
        P.push(-w, y + th, z, w, y + th, z, w, y, z, -w, y, z);
      });
      for (let i = 0; i < n; i++) { const a = i * 4, b = a + 4; for (let e = 0; e < 4; e++) { const e2 = (e + 1) % 4; I.push(a + e, a + e2, b + e, a + e2, b + e2, b + e); } }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setIndex(I);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: col, transparent: true, opacity: 0.17 + k * 0.01, side: THREE.DoubleSide, depthWrite: false }));
      m.userData = { node: 'L' + (k + 1) }; g.add(m); meshes.push(m);
      // 와이어: 종방향 4모서리 + 관측 시각 단면
      const lp = []; for (let e = 0; e < 4; e++) for (let i = 0; i < n; i++) { const a = i * 12 + e * 3, b = a + 12; lp.push(P[a], P[a + 1], P[a + 2], P[b], P[b + 1], P[b + 2]); }
      S.recs.forEach((r) => { const s = sampleAt(S.recs, r.ms), l = s.layers[k]; if (!l || l.amt < 0.3) return; const cov = clamp(l.amt / 8, 0, 1), w = Math.max(0.02, cov * HW * 2 * 0.98) / 2, y = l.base * 100 * YK, th = 0.25 + 0.55 * cov, z = zOf(r.ms);
        lp.push(-w, y, z, w, y, z, w, y, z, w, y + th, z, w, y + th, z, -w, y + th, z, -w, y + th, z, -w, y, z); });
      const wl = new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(lp, 3)), new THREE.LineBasicMaterial({ color: col, transparent: true, opacity: 0.55 })); g.add(wl);
    }
    // --- 바닥 리본: 기온 (우측 벽) / 강수 (좌측 벽 + 비 커튼)
    { const P = [], Cc = [], I = [];
      const ts = smp.map((s) => s.temp ?? 0), tmin = Math.min(...ts, 0), tmax = Math.max(...ts, tmin + 6);
      smp.forEach((s, i) => { const hgt = 0.35 + ((s.temp ?? 0) - tmin) / (tmax - tmin) * 1.9, z = zOf(s.ms), c = tempColor(s.temp ?? 0); P.push(HW + 2, 0, z, HW + 2, hgt, z, HW + 3.2, 0, z); Cc.push(...c.slice(0, 3), 0.25, ...c.slice(0, 3), 0.8, ...c.slice(0, 3), 0.25); });
      for (let i = 0; i < n; i++) { const a = i * 3, b = a + 3; I.push(a, a + 1, b, a + 1, b + 1, b, a, b, a + 2, b, b + 2, a + 2); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 4)); geo.setIndex(I);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false })); m.userData = { node: 'temp' }; g.add(m); meshes.push(m);
      const tl = textSprite(`TEMP ${tmin.toFixed(0)}…${tmax.toFixed(0)}°C`, { color: '#00e5ff', size: 22, scale: 0.009 }); tl.position.set(HW + 2.6, 2.7, 0); g.add(tl);
    }
    { const P = [], Cc = [], I = [];
      smp.forEach((s) => { const z = zOf(s.ms), hgt = 0.05 + s.pr * 1.3, base = s.layers[0] && s.layers[0].amt > 3 ? s.layers[0].base * 100 * YK : 4, a = clamp(s.pr * 1.2, 0, 1), c = s.ps > 0.3 ? [0.85, 0.93, 1] : [1, 0.7, 0];
        P.push(-HW - 2, 0, z, -HW - 2, hgt, z, -HW, 0, z, -HW, Math.min(base, 5) * clamp(a * 3, 0, 1), z, HW, 0, z, HW, Math.min(base, 5) * clamp(a * 3, 0, 1), z);
        Cc.push(...c, 0.2 + a * 0.5, ...c, 0.1 + a * 0.7, ...c, 0.08 + a * 0.3, ...c, 0, ...c, 0.08 + a * 0.3, ...c, 0); });
      for (let i = 0; i < n; i++) { const a = i * 6, b = a + 6; I.push(a, a + 1, b, a + 1, b + 1, b, a + 2, a + 3, b + 2, a + 3, b + 3, b + 2, a + 4, a + 5, b + 4, a + 5, b + 5, b + 4); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 4)); geo.setIndex(I);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false })); m.userData = { node: 'wx' }; g.add(m); meshes.push(m);
      const pl = textSprite('PRECIP', { color: '#ffb300', size: 22, scale: 0.009 }); pl.position.set(-HW - 1.6, 1.9, 0); g.add(pl);
    }
    // 안개/저시정 바닥 띠 (시정 낮을수록 짙게)
    { const P = [], Cc = [], I = []; smp.forEach((s) => { const z = zOf(s.ms), a = clamp(s.fog, 0, 1); P.push(-HW, 0.02, z, HW, 0.02, z); Cc.push(1, 0.7, 0, a * 0.35, 1, 0.7, 0, a * 0.35); });
      for (let i = 0; i < n; i++) { const a = i * 2, b = a + 2; I.push(a, a + 1, b, a + 1, b + 1, b); }
      const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(P, 3)); geo.setAttribute('color', new THREE.Float32BufferAttribute(Cc, 4)); geo.setIndex(I);
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ vertexColors: true, transparent: true, side: THREE.DoubleSide, depthWrite: false })); m.userData = { node: 'vis' }; g.add(m); meshes.push(m); }
    // --- 스마트 핀 (바닥 위 다이아몬드)
    const pinPos = [], pinCol = [];
    G.S.pins.forEach((p) => { const k = PIN_KINDS[p.kind], z = zOf(p.ms), c = new THREE.Color(k.color); const x = -HW - 3.4 - k.lane * 0.0 + 0; pinPos.push(HW + 0.4 + k.lane * 0.0, 0.05, z); pinCol.push(c.r, c.g, c.b);
      const st = new THREE.Line(new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-HW - 3.8 + k.lane * 0.55, 0, z), new THREE.Vector3(-HW - 3.8 + k.lane * 0.55, p.onset ? 1.2 : 0.5, z)]), new THREE.LineBasicMaterial({ color: c, transparent: true, opacity: p.onset ? 0.95 : 0.5 })); g.add(st);
      if (p.onset) { const d = new THREE.Mesh(new THREE.OctahedronGeometry(0.17), new THREE.MeshBasicMaterial({ color: c })); d.position.set(-HW - 3.8 + k.lane * 0.55, 1.3, z); g.add(d); } });
    // --- 커서
    const cg = new THREE.Group(); cursor = cg; g.add(cg);
    const plane = new THREE.Mesh(new THREE.PlaneGeometry(HW * 2 + 6, YMAX), new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.045, side: THREE.DoubleSide, depthWrite: false })); plane.position.set(0, YMAX / 2, 0); cg.add(plane);
    const fr = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-HW - 3, 0], [HW + 3, 0], [HW + 3, YMAX], [-HW - 3, YMAX]].map(([x, y]) => new THREE.Vector3(x, y, 0))), new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.9 })); cg.add(fr);
    nowLabel = textSprite('NOW', { color: '#00e5ff', size: 26, bg: 'rgba(7,11,18,.85)', scale: 0.011 }); nowLabel.position.set(0, YMAX + 0.8, 0); cg.add(nowLabel);
    built.userData.Z = Z; built.userData.nowTxt = '';
    if (!userMoved) { cam.position.set(-17, 9.5, zOf(S.t) - 12); controls.target.set(0, 4.5, zOf(S.t) + 4); }
  }

  function enter() { controls.enabled = true; if (G.S.revStrata !== G.S.rev) { build(); G.S.revStrata = G.S.rev; } }
  function exit() { controls.enabled = false; }
  function resize(w, h) { cam.aspect = w / h; cam.updateProjectionMatrix(); }

  function frame(Wx) {
    if (G.S.revStrata !== G.S.rev) { build(); G.S.revStrata = G.S.rev; }
    if (!built) return;
    const z = zOf(G.S.t); cursor.position.z = z;
    const txt = `NOW ${fmtHM(G.S.t, 9 * 3600e3)} KST`; if (built.userData.nowTxt !== txt) { nowLabel.userData.set(txt); built.userData.nowTxt = txt; }
    if (follow) { const dz = z - controls.target.z; controls.target.z += dz * Math.min(1, G.dt * 4); cam.position.z += dz * Math.min(1, G.dt * 4); }
    controls.update(); G.renderer.render(scene, cam);
  }
  function click(x, y) {
    const r = G.c3dEvents.getBoundingClientRect(); ray.setFromCamera(new THREE.Vector2(((x - r.left) / r.width) * 2 - 1, -((y - r.top) / r.height) * 2 + 1), cam);
    const hit = ray.intersectObjects(meshes, false)[0]; if (!hit) return null;
    G.seek?.(msOf(hit.point.z)); return hit.object.userData.node;
  }
  return { id: 'strata', hint: '<b>DRAG</b> 궤도 회전 · <b>WHEEL</b> 줌 · <b>R-DRAG</b> 이동 · 지층 클릭 → 해당 시각으로 이동 + 인스펙터', is3d: true, resize, frame, click, enter, exit, rebuild: () => { G.S.revStrata = -1; }, setFollow: (v) => (follow = v), controls, cam };
}
