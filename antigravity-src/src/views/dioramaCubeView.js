import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { analyzeRunwayWinds, getFlightCategory } from '../data/analytics.js';

export class DioramaCubeView {
  constructor(container, onSelectNode) {
    this.container = container;
    this.onSelectNode = onSelectNode;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x070b12);

    const rect = container.getBoundingClientRect();
    const w = Math.max(300, rect.width);
    const h = Math.max(200, rect.height);

    this.camera = new THREE.PerspectiveCamera(45, w / h, 0.1, 160);
    this.camera.position.set(16, 13, 18);

    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setSize(w, h);
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    this.container.appendChild(this.renderer.domElement);

    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 5, 0);

    this.overlay = document.createElement('div');
    this.overlay.style.cssText =
      'position:absolute;bottom:14px;left:16px;pointer-events:none;font-size:10px;color:#6f87a3;background:rgba(7,11,18,0.78);border:1px solid rgba(0,229,255,0.2);padding:6px 10px;z-index:6;line-height:1.5;';
    this.overlay.innerHTML =
      '<div style="color:#00e5ff;font-weight:700">DIORAMA CUBE // 12×12×12 KM AIRSPACE</div><div>TOGGLE LEFT LAYER SWITCHES TO ISOLATE CLOUD / WIND / VIS / PRECIP</div>';
    this.container.appendChild(this.overlay);

    this.cubeSize = 12;
    this.buildCubeFrame();

    this.runwayGroup = new THREE.Group();
    this.cloudGroup = new THREE.Group();
    this.windGroup = new THREE.Group();
    this.visGroup = new THREE.Group();
    this.precipGroup = new THREE.Group();

    this.scene.add(
      this.runwayGroup,
      this.cloudGroup,
      this.windGroup,
      this.visGroup,
      this.precipGroup
    );

    this.initWindStreams();
    this.initVisRing();
    this.initPrecipSystem();

    this.builtAirportIcao = '';

    this.handleResize = this.resize.bind(this);
    window.addEventListener('resize', this.handleResize);
  }

  buildCubeFrame() {
    const S = this.cubeSize;
    const boxGeo = new THREE.BoxGeometry(S, S, S);
    const edges = new THREE.EdgesGeometry(boxGeo);
    const wire = new THREE.LineSegments(
      edges,
      new THREE.LineBasicMaterial({ color: 0x00e5ff, transparent: true, opacity: 0.42 })
    );
    wire.position.y = S / 2;
    this.scene.add(wire);

    const floorGrid = new THREE.GridHelper(S, 12, 0x00e5ff, 0x102236);
    floorGrid.material.transparent = true;
    floorGrid.material.opacity = 0.45;
    this.scene.add(floorGrid);
  }

  rebuildRunways(airport, recEnd) {
    while (this.runwayGroup.children.length > 0) {
      const c = this.runwayGroup.children[0];
      this.runwayGroup.remove(c);
      c.geometry?.dispose();
      c.material?.dispose();
    }

    for (const rwy of airport.runways) {
      const len = (rwy.lengthM / 4000) * 8.0;
      const geo = new THREE.BoxGeometry(0.42, 0.06, len);
      const isRec = recEnd === rwy.endA || recEnd === rwy.endB;
      const mat = new THREE.MeshBasicMaterial({
        color: isRec ? 0x00e5ff : 0x29405c,
      });
      const mesh = new THREE.Mesh(geo, mat);
      // Heading: 0 deg = North (-Z), 90 deg = East (+X)
      const rad = (rwy.hdgA * Math.PI) / 180;
      mesh.rotation.y = -rad;
      const perpRad = rad + Math.PI / 2;
      const off = (rwy.offsetM / 280) * 1.1;
      mesh.position.set(Math.sin(perpRad) * off, 0.05, -Math.cos(perpRad) * off);
      this.runwayGroup.add(mesh);
    }
  }

  initWindStreams() {
    this.windParticles = [];
    const geo = new THREE.BoxGeometry(0.08, 0.08, 0.9);
    for (let i = 0; i < 110; i += 1) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0x00e5ff,
        transparent: true,
        opacity: 0.72,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const p = {
        mesh,
        x: (Math.random() - 0.5) * 11,
        y: 0.6 + Math.random() * 10.5,
        z: (Math.random() - 0.5) * 11,
        spdMult: 0.7 + Math.random() * 0.6,
        isGust: i % 5 === 0,
      };
      mesh.position.set(p.x, p.y, p.z);
      this.windGroup.add(mesh);
      this.windParticles.push(p);
    }
  }

  initVisRing() {
    const ringGeo = new THREE.RingGeometry(0.96, 1.0, 64);
    ringGeo.rotateX(-Math.PI / 2);
    this.visRingMat = new THREE.MeshBasicMaterial({
      color: 0x00e676,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.8,
    });
    this.visRingMesh = new THREE.Mesh(ringGeo, this.visRingMat);
    this.visRingMesh.position.y = 0.08;
    this.visGroup.add(this.visRingMesh);

    const discGeo = new THREE.CircleGeometry(1.0, 64);
    discGeo.rotateX(-Math.PI / 2);
    this.visDiscMat = new THREE.MeshBasicMaterial({
      color: 0x00e676,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.08,
    });
    this.visDiscMesh = new THREE.Mesh(discGeo, this.visDiscMat);
    this.visDiscMesh.position.y = 0.06;
    this.visGroup.add(this.visDiscMesh);
  }

  initPrecipSystem() {
    const count = 320;
    const positions = new Float32Array(count * 3);
    for (let i = 0; i < count; i += 1) {
      positions[i * 3] = (Math.random() - 0.5) * 11;
      positions[i * 3 + 1] = Math.random() * 11;
      positions[i * 3 + 2] = (Math.random() - 0.5) * 11;
    }
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.rainMat = new THREE.PointsMaterial({
      color: 0x00e5ff,
      size: 0.16,
      transparent: true,
      opacity: 0.75,
    });
    this.rainPoints = new THREE.Points(geo, this.rainMat);
    this.precipGroup.add(this.rainPoints);

    // Ground fog volume slab
    const fogGeo = new THREE.BoxGeometry(11.6, 1.4, 11.6);
    this.fogMat = new THREE.MeshBasicMaterial({
      color: 0x94a3b8,
      transparent: true,
      opacity: 0,
      depthWrite: false,
    });
    this.fogSlab = new THREE.Mesh(fogGeo, this.fogMat);
    this.fogSlab.position.y = 0.7;
    this.precipGroup.add(this.fogSlab);
  }

  updateCloudLayers(layers) {
    while (this.cloudGroup.children.length > 0) {
      const c = this.cloudGroup.children[0];
      this.cloudGroup.remove(c);
      c.geometry?.dispose();
      c.material?.dispose();
    }

    if (!layers || !layers.length) return;

    layers.forEach((ly) => {
      const y = Math.min(11.4, Math.max(0.4, (ly.heightFt / 12000) * 11.2));
      const scaleXZ = 3.5 + (ly.okta / 8) * 8.0;
      const geo = new THREE.BoxGeometry(scaleXZ, 0.35, scaleXZ);
      const isCeiling = ly.okta >= 5;
      const mat = new THREE.MeshBasicMaterial({
        color: isCeiling ? 0xffb300 : 0x00e5ff,
        transparent: true,
        opacity: 0.12 + (ly.okta / 8) * 0.24,
        depthWrite: false,
      });
      const slab = new THREE.Mesh(geo, mat);
      slab.position.y = y;
      this.cloudGroup.add(slab);

      const wire = new THREE.LineSegments(
        new THREE.EdgesGeometry(geo),
        new THREE.LineBasicMaterial({
          color: isCeiling ? 0xffb300 : 0x00e5ff,
          transparent: true,
          opacity: 0.55,
        })
      );
      wire.position.y = y;
      this.cloudGroup.add(wire);
    });
  }

  resize() {
    const rect = this.container.getBoundingClientRect();
    const w = Math.max(300, rect.width);
    const h = Math.max(200, rect.height);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(w, h);
  }

  render(state, timeSec, dtSec) {
    const { frame, airport, layersVisible } = state;
    if (!frame) return;

    const rwyAnalysis = analyzeRunwayWinds(
      frame.windDir,
      frame.windSpeed,
      frame.windGust,
      airport
    );
    const recEnd = rwyAnalysis.recommended?.end || '';
    const rwySig = `${airport.icao}_${recEnd}`;
    if (rwySig !== this.builtAirportIcao) {
      this.builtAirportIcao = rwySig;
      this.rebuildRunways(airport, recEnd);
    }

    // 1. Cloud decks
    this.cloudGroup.visible = layersVisible.clouds;
    if (layersVisible.clouds) {
      this.updateCloudLayers(frame.layers);
    }

    // 2. Wind streamlines
    this.windGroup.visible = layersVisible.wind;
    if (layersVisible.wind) {
      const dt = Math.min(0.05, dtSec || 0.016);
      const dir = frame.windDir ?? 0;
      const flowRad = ((dir + 180) * Math.PI) / 180; // 0 deg = North (-Z)
      const vx = Math.sin(flowRad);
      const vz = -Math.cos(flowRad);
      const baseSpd = Math.max(1.2, (frame.windSpeed ?? 2) * 0.45);
      const hasGust = frame.windGust !== null && frame.windGust >= 12;

      for (const p of this.windParticles) {
        const mult = hasGust && p.isGust ? 1.65 : 1.0;
        p.x += vx * baseSpd * p.spdMult * mult * dt;
        p.z += vz * baseSpd * p.spdMult * mult * dt;
        if (p.x > 5.5) p.x = -5.5;
        if (p.x < -5.5) p.x = 5.5;
        if (p.z > 5.5) p.z = -5.5;
        if (p.z < -5.5) p.z = 5.5;
        p.mesh.position.set(p.x, p.y, p.z);
        p.mesh.rotation.y = -flowRad;
        p.mesh.material.color.setHex(hasGust && p.isGust ? 0xff3b5c : 0x00e5ff);
      }
    }

    // 3. Visibility ring
    this.visGroup.visible = layersVisible.visRing;
    if (layersVisible.visRing) {
      const visNorm = Math.min(1, Math.max(0.08, (frame.visibility ?? 10000) / 10000));
      const rScale = visNorm * 5.6;
      this.visRingMesh.scale.set(rScale, 1, rScale);
      this.visDiscMesh.scale.set(rScale, 1, rScale);
      const fltCat = getFlightCategory(frame.ceilingFt, frame.visibility);
      this.visRingMat.color.set(fltCat.color);
      this.visDiscMat.color.set(fltCat.color);
    }

    // 4. Precipitation & Fog
    this.precipGroup.visible = layersVisible.precip;
    if (layersVisible.precip) {
      const hasRain = /RA|DZ|TS|SN/.test(frame.wx || '') || (frame.precipMm ?? 0) > 0;
      this.rainPoints.visible = hasRain;
      if (hasRain) {
        const dt = Math.min(0.05, dtSec || 0.016);
        const arr = this.rainPoints.geometry.attributes.position.array;
        const isSnow = /SN/.test(frame.wx || '');
        this.rainMat.color.setHex(isSnow ? 0xffffff : 0x00e5ff);
        const fallSpd = isSnow ? 2.5 : 11.0;
        for (let i = 0; i < arr.length; i += 3) {
          arr[i + 1] -= fallSpd * dt;
          if (arr[i + 1] < 0) arr[i + 1] = 11;
        }
        this.rainPoints.geometry.attributes.position.needsUpdate = true;
      }

      const vis = frame.visibility ?? 10000;
      const hasFog = /FG/.test(frame.wx || '');
      const hasMist = /BR|HZ/.test(frame.wx || '');
      let fogAlpha = Math.max(0, (1 - vis / 10000) * 0.35);
      if (hasFog) fogAlpha = Math.max(fogAlpha, 0.38);
      else if (hasMist) fogAlpha = Math.max(fogAlpha, 0.18);
      this.fogSlab.visible = fogAlpha > 0.02;
      this.fogMat.opacity = fogAlpha;
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);
  }

  destroy() {
    window.removeEventListener('resize', this.handleResize);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
    this.overlay.remove();
  }
}
