// 04 DIORAMA CUBE — 공항 상공 20km × 20km × 12,000ft 대기 큐브
import { THREE, textSprite, softTexture, cloudTexture, dispose } from '../lib/three-utils.js';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { clamp, rad, lerp, OKTA_NAME, CAT_COLOR, fmtVis } from '../lib/weather.js';
import { LAYER_COL, rng } from '../lib/theme.js';

const B = 10, HB = B / 2, FT = B / 12000; // 한 변 10 단위 = 20 km / 12,000 ft
const KM = 1000 / (20000 / B); // 1 단위 = 2 km

const CLOUD_V = `
attribute float aCl; attribute float aSize; attribute float aSeed;
uniform float uCov, uY, uThick, uScale, uAlpha; uniform vec2 uDrift;
varying float vA; varying float vS;
void main(){
  vec3 p = position; p.xz = fract(p.xz + uDrift);
  float edge = smoothstep(0.,.14,p.x)*smoothstep(1.,.86,p.x)*smoothstep(0.,.14,p.z)*smoothstep(1.,.86,p.z);
  float on = smoothstep(aCl-.02, aCl+.13, uCov*1.04);
  vec3 w = vec3((p.x-.5)*${B}.0, uY + (aSeed-.5)*uThick, (p.z-.5)*${B}.0);
  vec4 mv = modelViewMatrix*vec4(w,1.);
  gl_Position = projectionMatrix*mv;
  gl_PointSize = aSize*uScale/-mv.z*(.55+.45*on);
  vA = on*edge*uAlpha; vS = aSeed;
}`;
const CLOUD_F = `
uniform sampler2D uMap; uniform vec3 uColor; varying float vA; varying float vS;
void main(){ vec4 t = texture2D(uMap, gl_PointCoord); gl_FragColor = vec4(uColor*(.82+.18*vS), t.a*vA); if(gl_FragColor.a<.004) discard; }`;

export function createCube(G) {
  const scene = new THREE.Scene(), cam = new THREE.PerspectiveCamera(42, 1, 0.1, 200), root = new THREE.Group(); scene.add(root);
  const controls = new OrbitControls(cam, G.c3dEvents); controls.enableDamping = true; controls.dampingFactor = 0.07; controls.autoRotate = true; controls.autoRotateSpeed = 0.5; controls.minDistance = 8; controls.maxDistance = 40; controls.enabled = false;
  cam.position.set(15.5, 10, 18); controls.target.set(0, 4.2, 0);
  const cloudTex = cloudTexture(); let scaleU = 600;
  const grp = { frame: new THREE.Group(), cloud: new THREE.Group(), wind: new THREE.Group(), vis: new THREE.Group(), precip: new THREE.Group(), apt: new THREE.Group() };
  Object.values(grp).forEach((g) => root.add(g));

  // 큐브 프레임
  { const e = new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(B, B, B)), new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.55 })); e.position.y = HB; grp.frame.add(e);
    const faces = new THREE.Mesh(new THREE.BoxGeometry(B, B, B), new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.025, side: THREE.BackSide, depthWrite: false })); faces.position.y = HB; grp.frame.add(faces);
    const gp = []; for (let i = -HB; i <= HB + 0.01; i += 1) { gp.push(-HB, 0.001, i, HB, 0.001, i, i, 0.001, -HB, i, 0.001, HB); }
    grp.frame.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(gp, 3)), new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.16 })));
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(B, B).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x0a1a24, transparent: true, opacity: 0.8, depthWrite: false })); floor.position.y = -0.002; grp.frame.add(floor);
    const brk = []; const L = 0.9; for (const sx of [-1, 1]) for (const sy of [0, 1]) for (const sz of [-1, 1]) { const x = sx * HB, y = sy * B, z = sz * HB; brk.push(x, y, z, x - sx * L, y, z, x, y, z, x, y - (sy ? L : -L), z, x, y, z, x, y, z - sz * L); }
    grp.frame.add(new THREE.LineSegments(new THREE.BufferGeometry().setAttribute('position', new THREE.Float32BufferAttribute(brk, 3)), new THREE.LineBasicMaterial({ color: 0x7df2ff })));
    for (let ft = 3000; ft <= 12000; ft += 3000) { const l = textSprite(`${ft / 1000}k ft`, { color: '#5d7384', size: 22, scale: 0.008 }); l.position.set(-HB - 0.9, ft * FT, HB); grp.frame.add(l);
      const lp = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-HB, -HB], [HB, -HB], [HB, HB], [-HB, HB]].map(([x, z]) => new THREE.Vector3(x, ft * FT, z))), new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.08 })); grp.frame.add(lp); }
    [['N', 0, -HB - 0.6], ['E', HB + 0.6, 0], ['S', 0, HB + 0.6], ['W', -HB - 0.6, 0]].forEach(([t, x, z]) => { const l = textSprite(t, { color: t === 'N' ? '#ff3b5c' : '#00e5ff', size: 30, scale: 0.012 }); l.position.set(x, 0.1, z); grp.frame.add(l); });
  }
  // 공항 (활주로 + 풍향 화살표)
  let aptBuilt = null, windArrow, windLabel, rwyActive = [];
  function buildAirport() {
    if (aptBuilt) { grp.apt.remove(aptBuilt); dispose(aptBuilt); }
    const g = new THREE.Group(); aptBuilt = g; grp.apt.add(g); rwyActive = [];
    for (const s of G.ap.strips) {
      const len = s.len / 2000, mesh = new THREE.Mesh(new THREE.BoxGeometry(0.1, 0.012, len), new THREE.MeshBasicMaterial({ color: 0x0a3a46, transparent: true, opacity: 0.95 }));
      const ed = new THREE.LineSegments(new THREE.EdgesGeometry(mesh.geometry), new THREE.LineBasicMaterial({ color: 0x00e5ff })); mesh.add(ed);
      const holder = new THREE.Group(); holder.add(mesh); mesh.position.x = s.off / 2000; mesh.position.y = 0.01;
      holder.rotation.y = -rad(s.hdg); g.add(holder);
      for (const [id, sg] of [[s.a, -1], [s.b, 1]]) { const l = textSprite(id, { color: '#7df2ff', size: 24, scale: 0.007 }); l.position.set(s.off / 2000, 0.15, sg * (len / 2 + 0.25)); holder.add(l); l.userData.id = id; rwyActive.push({ l, id }); }
    }
    windArrow = new THREE.Group(); const sh = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.04, 1, 8).translate(0, 0.5, 0).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x00e5ff })); const hd = new THREE.Mesh(new THREE.ConeGeometry(0.14, 0.4, 12).translate(0, 0.2, 0).rotateX(Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x00e5ff }));
    windArrow.add(sh, hd); windArrow.userData = { sh, hd }; windArrow.position.y = 0.12; g.add(windArrow);
    windLabel = textSprite('WIND', { color: '#00e5ff', size: 24, bg: 'rgba(7,11,18,.7)', scale: 0.009 }); windLabel.position.set(0, 0.75, 0); g.add(windLabel);
    const apn = textSprite(`${G.ap.icao} · ${G.ap.name}`, { color: '#eaf8fd', size: 26, scale: 0.011 }); apn.position.set(0, 0.0, HB + 1.5); g.add(apn);
  }
  // 구름 층 4개 (Points + 셰이더)
  const cloud = [];
  for (let k = 0; k < 4; k++) {
    const r = rng(40 + k * 17), pos = [], cl = [], sz = [], sd = [];
    for (let c = 0; c < 70; c++) { const cx = r(), cz = r(), th = r(), n = 8 + Math.floor(r() * 10);
      for (let j = 0; j < n; j++) { pos.push(cx + (r() - 0.5) * 0.18, 0, cz + (r() - 0.5) * 0.18); cl.push(th); sz.push(0.9 + r() * 1.8); sd.push(r()); } }
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3)); geo.setAttribute('aCl', new THREE.Float32BufferAttribute(cl, 1)); geo.setAttribute('aSize', new THREE.Float32BufferAttribute(sz, 1)); geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(sd, 1));
    const mat = new THREE.ShaderMaterial({ vertexShader: CLOUD_V, fragmentShader: CLOUD_F, transparent: true, depthWrite: false, uniforms: { uMap: { value: cloudTex }, uColor: { value: new THREE.Color(LAYER_COL[k]).lerp(new THREE.Color('#ffffff'), 0.55) }, uCov: { value: 0 }, uY: { value: 0 }, uThick: { value: 0.3 }, uScale: { value: 600 }, uAlpha: { value: 0.5 }, uDrift: { value: new THREE.Vector2() } } });
    const pts = new THREE.Points(geo, mat); pts.frustumCulled = false; grp.cloud.add(pts);
    const lab = textSprite('L' + (k + 1), { color: LAYER_COL[k], size: 24, bg: 'rgba(7,11,18,.7)', scale: 0.009 }); lab.position.set(HB, 0, HB); grp.cloud.add(lab);
    const ring = new THREE.LineLoop(new THREE.BufferGeometry().setFromPoints([[-HB, -HB], [HB, -HB], [HB, HB], [-HB, HB]].map(([x, z]) => new THREE.Vector3(x, 0, z))), new THREE.LineBasicMaterial({ color: LAYER_COL[k], transparent: true, opacity: 0.5 })); grp.cloud.add(ring);
    cloud.push({ pts, mat, lab, ring, drift: new THREE.Vector2(Math.random(), Math.random()), k });
  }
  // 바람 유선
  const NS = 280, TL = 14, wPos = new Float32Array(NS * (TL - 1) * 2 * 3), wCol = new Float32Array(NS * (TL - 1) * 2 * 3), streams = [];
  { const r = rng(3); for (let i = 0; i < NS; i++) streams.push({ x: (r() - 0.5) * B, y: 0.3 + r() * 9, z: (r() - 0.5) * B, h: [], ph: r() * 6.28, a: r() });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(wPos, 3)); geo.setAttribute('color', new THREE.BufferAttribute(wCol, 3));
    const ls = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ vertexColors: true, transparent: true, opacity: 0.85, depthWrite: false })); ls.frustumCulled = false; grp.wind.add(ls); grp.wind.userData.geo = geo; }
  // 시정 링
  const visRing = new THREE.Line(new THREE.BufferGeometry().setFromPoints(Array.from({ length: 129 }, (_, i) => new THREE.Vector3(Math.cos((i / 128) * 6.2832), 0.03, Math.sin((i / 128) * 6.2832)))), new THREE.LineDashedMaterial({ color: 0x00e5ff, dashSize: 0.06, gapSize: 0.04 })); visRing.computeLineDistances(); grp.vis.add(visRing);
  const visWall = new THREE.Mesh(new THREE.CylinderGeometry(1, 1, 0.7, 64, 1, true).translate(0, 0.35, 0), new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.07, side: THREE.DoubleSide, depthWrite: false })); grp.vis.add(visWall);
  const sweepM = new THREE.Mesh(new THREE.RingGeometry(0.01, 1, 48, 1, 0, 0.5).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.16, side: THREE.DoubleSide, depthWrite: false })); sweepM.position.y = 0.035; grp.vis.add(sweepM);
  const visLabel = textSprite('VIS', { color: '#00e5ff', size: 24, bg: 'rgba(7,11,18,.75)', scale: 0.009 }); grp.vis.add(visLabel);
  // 강수 (선) + 안개 (층)
  const NR = 1100, rPos = new Float32Array(NR * 6), rain = [];
  { const r = rng(9); for (let i = 0; i < NR; i++) rain.push({ x: (r() - 0.5) * B, z: (r() - 0.5) * B, y: r(), v: 0.7 + r() * 0.6 });
    const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(rPos, 3)); const m = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: 0x9fdcff, transparent: true, opacity: 0.5, depthWrite: false })); m.frustumCulled = false; grp.precip.add(m); grp.precip.userData.rain = m; }
  const fogTex = (() => { const c = document.createElement('canvas'); c.width = 4; c.height = 64; const x = c.getContext('2d'), g = x.createLinearGradient(0, 0, 0, 64); g.addColorStop(0, 'rgba(210,225,235,0)'); g.addColorStop(1, 'rgba(210,225,235,1)'); x.fillStyle = g; x.fillRect(0, 0, 4, 64); return new THREE.CanvasTexture(c); })();
  const fogBox = new THREE.Mesh(new THREE.BoxGeometry(B, 1.1, B).translate(0, 0.55, 0), new THREE.MeshBasicMaterial({ map: fogTex, transparent: true, opacity: 0, depthWrite: false, side: THREE.BackSide })); grp.precip.add(fogBox);
  const fogPts = (() => { const n = 160, p = new Float32Array(n * 3), r = rng(21); for (let i = 0; i < n; i++) { p[i * 3] = (r() - 0.5) * B; p[i * 3 + 1] = r() * 0.8; p[i * 3 + 2] = (r() - 0.5) * B; } const geo = new THREE.BufferGeometry(); geo.setAttribute('position', new THREE.BufferAttribute(p, 3)); const m = new THREE.Points(geo, new THREE.PointsMaterial({ map: softTexture(), size: 2.6, transparent: true, opacity: 0, depthWrite: false, color: 0xcfe0ea })); grp.precip.add(m); return m; })();

  let apRev = null, lastT = 0;
  function enter() { controls.enabled = true; }
  function exit() { controls.enabled = false; }
  function resize(w, h) { cam.aspect = w / h; cam.updateProjectionMatrix(); scaleU = h * 0.5 / Math.tan(rad(21)); }

  function frame(Wx) {
    const { dt, t, ap, layers: L } = G;
    if (apRev !== ap.icao) { buildAirport(); apRev = ap.icao; }
    const to = rad(Wx.wdir + 180), dirE = Math.sin(to), dirN = Math.cos(to), spd = Wx.wspd;
    grp.cloud.visible = L.clouds; grp.wind.visible = L.wind; grp.vis.visible = L.vis; grp.precip.visible = L.precip;
    // 풍향 화살표 (북 = -Z)
    windArrow.rotation.y = Math.atan2(dirE, -dirN); const wl = 0.5 + Math.min(spd, 40) * 0.05; windArrow.userData.sh.scale.z = wl; windArrow.userData.hd.position.z = wl;
    windArrow.position.set(-dirE * wl * 0.5, 0.12, dirN * wl * 0.5);
    const gcol = Wx.gustAdd >= 8 ? 0xff3b5c : Wx.gustAdd > 0.5 ? 0xffb300 : 0x00e5ff; windArrow.userData.sh.material.color.setHex(gcol); windArrow.userData.hd.material.color.setHex(gcol);
    const wt = `${String(Math.round(Wx.wdir) % 360).padStart(3, '0')}°/${Math.round(spd)}KT${Wx.gustAdd > 0.5 ? ' G' + Math.round(Wx.gustSpd) : ''}`; if (windLabel.userData.last !== wt) { windLabel.userData.set(wt, gcol === 0x00e5ff ? '#00e5ff' : gcol === 0xffb300 ? '#ffb300' : '#ff3b5c'); windLabel.userData.last = wt; }
    // 구름
    const wv = new THREE.Vector2(dirE, -dirN).multiplyScalar((spd + 3) * 0.0016);
    for (const c of cloud) {
      const l = Wx.layers[c.k]; const on = l && l.amt > 0.05; c.pts.visible = c.ring.visible = c.lab.visible = !!on; if (!on) continue;
      c.drift.addScaledVector(wv, dt * (1 + c.k * 0.2)); const u = c.mat.uniforms; u.uDrift.value.copy(c.drift);
      u.uCov.value = clamp(l.amt / 8, 0, 1); u.uY.value = l.base * 100 * FT; u.uThick.value = 0.25 + 0.4 * clamp(l.amt / 8, 0, 1); u.uScale.value = scaleU * 0.55; u.uAlpha.value = 0.2 + 0.35 * clamp(l.amt / 8, 0, 1);
      c.ring.position.y = u.uY.value; c.lab.position.set(HB + 0.6, u.uY.value, HB); const tx = `L${c.k + 1} ${OKTA_NAME(l.amt)}${String(Math.round(l.base)).padStart(3, '0')}`; if (c.lab.userData.last !== tx) { c.lab.userData.set(tx); c.lab.userData.last = tx; }
    }
    // 유선
    if (L.wind) {
      const geo = grp.wind.userData.geo, a = geo.attributes.position.array, cl = geo.attributes.color.array, gI = clamp(Wx.gustAdd / 10, 0, 1.2), base = (spd * 0.06 + 0.25);
      let o = 0;
      for (const s of streams) {
        const alt = 1 + s.y * 0.05, pulse = gI > 0 ? clamp(0.5 + 0.5 * Math.sin((s.x * dirE + s.z * dirN) * 1.6 - t * 3 + s.ph), 0, 1) * gI : 0;
        const sp = base * alt * (1 + pulse * 1.2) * (0.8 + 0.4 * s.a);
        s.x += dirE * sp * dt + Math.sin(t + s.ph + s.y) * 0.003; s.z -= dirN * sp * dt; s.y += Math.sin(t * 0.7 + s.ph) * 0.002; // 북 = -Z
        if (Math.abs(s.x) > HB || Math.abs(s.z) > HB) { // 풍상측 재투입
          const r = Math.random(); if (Math.abs(dirE) > Math.abs(dirN) * r) { s.x = dirE > 0 ? -HB : HB; s.z = (Math.random() - 0.5) * B; } else { s.z = dirN > 0 ? HB : -HB; s.x = (Math.random() - 0.5) * B; } s.y = 0.3 + Math.random() * 9; s.h.length = 0; }
        s.h.unshift(s.x, s.y, s.z); if (s.h.length > TL * 3) s.h.length = TL * 3;
        const hot = pulse > 0.55;
        for (let j = 0; j < TL - 1; j++) {
          const i0 = j * 3, i1 = (j + 1) * 3, has = s.h.length > i1 + 2;
          const f0 = 1 - j / TL, f1 = 1 - (j + 1) / TL;
          for (let e = 0; e < 2; e++) { const i = e ? i1 : i0, f = e ? f1 : f0;
            a[o] = has ? s.h[i] : 9999; a[o + 1] = has ? s.h[i + 1] : 9999; a[o + 2] = has ? s.h[i + 2] : 9999;
            cl[o] = hot ? 1 * f : 0; cl[o + 1] = hot ? (pulse > 0.85 ? 0.23 : 0.55) * f : 0.9 * f; cl[o + 2] = hot ? (pulse > 0.85 ? 0.36 : 0.2) * f : 1 * f; o += 3; }
        }
      }
      geo.attributes.position.needsUpdate = true; geo.attributes.color.needsUpdate = true;
    }
    // 시정 링
    if (L.vis) {
      const r = Math.min(Wx.vis / 2000, HB - 0.05), col = Wx.vis < 1600 ? 0xff3b5c : Wx.vis < 5000 ? 0xffb300 : 0x00e5ff;
      visRing.scale.set(r, 1, r); visWall.scale.set(r, 1, r); visRing.material.color.setHex(col); visWall.material.color.setHex(col); visWall.material.opacity = 0.05 + (Wx.vis < 5000 ? 0.08 : 0); sweepM.scale.set(r, 1, r); sweepM.rotation.y = -t * 1.1; sweepM.material.color.setHex(col);
      visLabel.position.set(r * 0.72, 0.5, r * 0.72); const tx = `VIS ${fmtVis(Wx.vis)}`; if (visLabel.userData.last !== tx) { visLabel.userData.set(tx, '#' + col.toString(16).padStart(6, '0')); visLabel.userData.last = tx; }
    }
    // 강수 / 안개
    if (L.precip) {
      const rm = grp.precip.userData.rain, a = rm.geometry.attributes.position.array, n = Math.floor(NR * clamp(Wx.pr / 1.3, 0, 1)), snow = Wx.ps > Wx.pr * 0.5;
      const top = Wx.layers[0] && Wx.layers[0].amt > 2 ? Wx.layers[0].base * 100 * FT : 7, lenS = snow ? 0.05 : 0.35 + Wx.pr * 0.2;
      for (let i = 0; i < NR; i++) { const d = rain[i]; if (i < n) { d.y -= dt * d.v * (snow ? 0.25 : 1.6) * (1 / Math.max(0.4, top)) * 3; if (d.y < 0) d.y += 1; } const y = d.y * top, o = i * 6, sl = dirE * 0.05 * (spd / 10);
        if (i >= n) { a[o] = a[o + 1] = a[o + 2] = a[o + 3] = a[o + 4] = a[o + 5] = 9999; continue; }
        a[o] = d.x; a[o + 1] = y; a[o + 2] = d.z; a[o + 3] = d.x - sl; a[o + 4] = y + lenS; a[o + 5] = d.z; }
      rm.geometry.attributes.position.needsUpdate = true; rm.material.opacity = 0.2 + 0.45 * clamp(Wx.pr, 0, 1); rm.material.color.setHex(snow ? 0xeaf6ff : 0x9fdcff);
      fogBox.material.opacity = clamp(Wx.fog * 0.8, 0, 0.8); fogPts.material.opacity = clamp(Wx.fog * 0.5, 0, 0.5);
      fogBox.scale.y = 0.6 + Wx.fog * 1.2;
    }
    controls.update(); G.renderer.render(scene, cam);
  }
  function click(x, y) { return null; }
  return { id: 'cube', hint: '<b>DRAG</b> 궤도 회전 · <b>WHEEL</b> 줌 · 좌측 스위치로 [구름층][바람 유선][시정 링][강수/안개] ON/OFF', is3d: true, resize, frame, click, enter, exit, controls, cam };
}
