import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';

export class Strata3DView {
  constructor(container, onSelectNode) {
    this.container = container;
    this.onSelectNode = onSelectNode;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070b12);
    this.scene.fog = new THREE.FogExp2(0x070b12, 0.012);

    const rect = container.getBoundingClientRect();
    const w = Math.max(300, rect.width);
    const h = Math.max(200, rect.height);

    this.camera = new THREE.PerspectiveCamera(48, w / h, 0.1, 200);
    this.camera.position.set(22, 13, 24);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.07;
    this.controls.target.set(0, 4.5, 0);

    // Floating HUD axis overlay
    this.overlay = document.createElement('div');
    this.overlay.style.cssText =
      'position:absolute;bottom:14px;left:16px;pointer-events:none;font-size:10px;color:#6f87a3;background:rgba(7,11,18,0.78);border:1px solid rgba(0,229,255,0.2);padding:6px 10px;z-index:6;line-height:1.5;';
    this.overlay.innerHTML =
      '<div style="color:#00e5ff;font-weight:700">3D STRATA // Z=TIME · Y=ALT(0-12,000FT)</div><div>DRAG: ORBIT · SCROLL: ZOOM · CYAN SLICE: ACTIVE FRAME</div>';
    this.container.appendChild(this.overlay);

    this.dataGroup = new THREE.Group();
    this.scene.add(this.dataGroup);

    this.cursorPlane = this.createCursorPlane();
    this.scene.add(this.cursorPlane);

    this.builtSignature = '';
    this.tunnelLen = 32;

    this.handleResize = this.resize.bind(this);
    window.addEventListener('resize', this.handleResize);
  }

  createCursorPlane() {
    const group = new THREE.Group();
    const geo = new THREE.PlaneGeometry(16, 12.5);
    const mat = new THREE.MeshBasicMaterial({
      color: 0x00e5ff,
      transparent: true,
      opacity: 0.11,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(geo, mat);
    mesh.position.y = 6;
    group.add(mesh);

    const edges = new THREE.EdgesGeometry(geo);
    const line = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.85 })
    );
    line.position.y = 6;
    group.add(line);
    return group;
  }

  resize() {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(300, rect.width);
    const h = Math.max(200, rect.height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  clearDataGroup() {
    while (this.dataGroup.children.length > 0) {
      const child = this.dataGroup.children[0];
      this.dataGroup.remove(child);
      if (child.geometry) child.geometry.dispose();
      if (child.material) {
        if (Array.isArray(child.material)) child.material.forEach((m) => m.dispose());
        else child.material.dispose();
      }
    }
  }

  rebuildTunnel(records) {
    this.clearDataGroup();
    const n = records.length;
    if (n < 2) return;

    const L = 32;
    this.tunnelLen = L;
    const halfL = L / 2;

    // 1. Floor tactical grid & altitude wall frames
    const grid = new THREE.GridHelper(L, 16, 0x00e5ff, 0x102236);
    grid.material.transparent = true;
    grid.material.opacity = 0.4;
    this.dataGroup.add(grid);

    // Altitude rungs at 3000, 6000, 9000, 12000 ft (Y = heightFt / 1000)
    [3, 6, 9, 12].forEach((alt) => {
      const pts = [
        new THREE.Vector3(-8, alt, -halfL),
        new THREE.Vector3(-8, alt, halfL),
        new THREE.Vector3(8, alt, -halfL),
        new THREE.Vector3(8, alt, halfL),
      ];
      const geo = new THREE.BufferGeometry().setFromPoints(pts);
      const lines = new THREE.LineSegments(
        geo,
        new THREE.LineBasicMaterial({ color: 0x1a3b5c, transparent: true, opacity: 0.5 })
      );
      this.dataGroup.add(lines);
    });

    // 2. Build 1~4 Cloud Layer 3D Strata Ribbons
    const layerColors = [0x00e5ff, 0x38bdf8, 0xffb300, 0xa78bfa];

    for (let layerIdx = 0; layerIdx < 4; layerIdx += 1) {
      const ribbonPts = [];
      const edgeLeft = [];
      const edgeRight = [];

      for (let i = 0; i < n; i += 1) {
        const rec = records[i];
        const z = -halfL + (i / (n - 1)) * L;
        const ly = rec.layers?.[layerIdx];
        if (!ly) {
          // Break segment if missing
          if (ribbonPts.length >= 2) {
            this.addRibbonMesh(ribbonPts, edgeLeft, edgeRight, layerColors[layerIdx]);
            ribbonPts.length = 0;
            edgeLeft.length = 0;
            edgeRight.length = 0;
          }
          continue;
        }
        const y = Math.min(12, Math.max(0.2, ly.heightFt / 1000));
        const halfW = 1.5 + (ly.okta / 8) * 5.2;
        ribbonPts.push({ z, y, halfW });
        edgeLeft.push(new THREE.Vector3(-halfW, y, z));
        edgeRight.push(new THREE.Vector3(halfW, y, z));
      }
      if (ribbonPts.length >= 2) {
        this.addRibbonMesh(ribbonPts, edgeLeft, edgeRight, layerColors[layerIdx]);
      }
    }

    // 3. Floor Temperature Ribbon & Precipitation / SPECI Pillars
    const temps = records.map((r) => r.tempC).filter((t) => t !== null);
    const minT = temps.length ? Math.min(...temps) : 0;
    const maxT = temps.length ? Math.max(...temps) : 20;
    const spanT = Math.max(1, maxT - minT);

    const tempLinePts = [];
    for (let i = 0; i < n; i += 1) {
      const rec = records[i];
      const z = -halfL + (i / (n - 1)) * L;
      const tNorm = rec.tempC !== null ? (rec.tempC - minT) / spanT : 0.5;
      tempLinePts.push(new THREE.Vector3(-6 + tNorm * 12, 0.08, z));

      // Rain / Precip columns
      const hasRain = /RA|DZ|SN|TS/.test(rec.wx || '') || (rec.precipMm ?? 0) > 0;
      if (hasRain) {
        const barH = Math.max(0.8, Math.min(3.5, 0.8 + (rec.precipMm ?? 0.5) * 0.7));
        const barGeo = new THREE.BoxGeometry(0.45, barH, 0.45);
        const barMat = new THREE.MeshBasicMaterial({
          color: 0x00e5ff,
          transparent: true,
          opacity: 0.55,
        });
        const bar = new THREE.Mesh(barGeo, barMat);
        bar.position.set(0, barH / 2, z);
        this.dataGroup.add(bar);
      }

      // SPECI / Gust marker spike
      if (rec.kind === 'SPECI' || (rec.windGust && rec.windGust >= 15)) {
        const spikeGeo = new THREE.BoxGeometry(0.22, 2.2, 0.22);
        const spikeMat = new THREE.MeshBasicMaterial({
          color: rec.windGust ? 0xff3b5c : 0xffb300,
          transparent: true,
          opacity: 0.75,
        });
        const spike = new THREE.Mesh(spikeGeo, spikeMat);
        spike.position.set(6.8, 1.1, z);
        this.dataGroup.add(spike);
      }
    }

    if (tempLinePts.length >= 2) {
      const tGeo = new THREE.BufferGeometry().setFromPoints(tempLinePts);
      const tLine = new THREE.Line(
        tGeo,
        new THREE.LineBasicMaterial({ color: 0xffb300 })
      );
      this.dataGroup.add(tLine);
    }
  }

  addRibbonMesh(pts, edgeLeft, edgeRight, colorHex) {
    const positions = [];
    const indices = [];
    for (let i = 0; i < pts.length; i += 1) {
      const p = pts[i];
      positions.push(-p.halfW, p.y, p.z);
      positions.push(p.halfW, p.y, p.z);
      if (i > 0) {
        const b = (i - 1) * 2;
        indices.push(b, b + 1, b + 2, b + 1, b + 3, b + 2);
      }
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.24,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this.dataGroup.add(new THREE.Mesh(geo, mat));

    const lineMat = new THREE.LineBasicMaterial({
      color: colorHex,
      transparent: true,
      opacity: 0.75,
    });
    this.dataGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(edgeLeft), lineMat));
    this.dataGroup.add(new THREE.Line(new THREE.BufferGeometry().setFromPoints(edgeRight), lineMat));
  }

  render(state) {
    const { records, frame, layersVisible } = state;
    if (!records || !records.length || !frame) return;

    const sig = `${state.icao}_${records.length}_${records[0].obsTime}_${records[records.length - 1].obsTime}`;
    if (sig !== this.builtSignature) {
      this.builtSignature = sig;
      this.rebuildTunnel(records);
    }

    this.dataGroup.visible = layersVisible.clouds || layersVisible.precip;

    const denom = Math.max(1, records.length - 1);
    const frac = frame.floatIndex / denom;
    const zPos = -this.tunnelLen / 2 + frac * this.tunnelLen;
    this.cursorPlane.position.z = zPos;

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    window.removeEventListener('resize', this.handleResize);
    this.clearDataGroup();
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }
}
