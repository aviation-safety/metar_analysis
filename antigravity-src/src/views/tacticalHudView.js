import { analyzeRunwayWinds, getFlightCategory } from '../data/analytics.js';

export class TacticalHudView {
  constructor(container, onSelectNode) {
    this.container = container;
    this.onSelectNode = onSelectNode;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.container.appendChild(this.canvas);

    this.hitZones = [];
    this.particles = Array.from({ length: 1100 }, (_, i) => ({
      x: Math.random(),
      y: Math.random(),
      age: Math.random(),
      gustSlot: i % 5 === 0,
    }));

    this.handleResize = this.resize.bind(this);
    this.handleClick = this.onClick.bind(this);
    window.addEventListener('resize', this.handleResize);
    this.canvas.addEventListener('click', this.handleClick);
    this.resize();
  }

  resize() {
    const rect = this.container.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.width = Math.max(300, rect.width);
    this.height = Math.max(200, rect.height);
    this.canvas.width = this.width * dpr;
    this.canvas.height = this.height * dpr;
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  }

  onClick(ev) {
    const rect = this.canvas.getBoundingClientRect();
    const x = ev.clientX - rect.left;
    const y = ev.clientY - rect.top;

    for (let i = this.hitZones.length - 1; i >= 0; i -= 1) {
      const z = this.hitZones[i];
      if (z.type === 'rect') {
        if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) {
          this.onSelectNode(z.node);
          return;
        }
      } else if (z.type === 'circle') {
        const d = Math.hypot(x - z.cx, y - z.cy);
        if (d <= z.r) {
          this.onSelectNode(z.node);
          return;
        }
      }
    }
  }

  render(state, timeSec, dtSec) {
    const { frame, airport, layersVisible, selectedNode } = state;
    if (!frame) return;

    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const cx = W * 0.5;
    const cy = H * 0.5;
    const maxR = Math.min(W, H) * 0.41;
    this.hitZones = [];

    ctx.clearRect(0, 0, W, H);
    ctx.fillStyle = '#070b12';
    ctx.fillRect(0, 0, W, H);

    // 1. Tactical Compass & Range Rings
    const ranges = [0.25, 0.5, 0.75, 1.0];
    ranges.forEach((frac, idx) => {
      const r = maxR * frac;
      ctx.strokeStyle =
        idx === ranges.length - 1 ? 'rgba(0, 229, 255, 0.35)' : 'rgba(0, 229, 255, 0.12)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.arc(cx, cy, r, 0, Math.PI * 2);
      ctx.stroke();

      ctx.fillStyle = 'rgba(111, 135, 163, 0.75)';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText(`${((idx + 1) * 2.5).toFixed(1)} KM`, cx + 6, cy - r + 12);
    });

    // Azimuth ticks
    for (let deg = 0; deg < 360; deg += 5) {
      const rad = ((deg - 90) * Math.PI) / 180;
      const major = deg % 30 === 0;
      const mid = deg % 10 === 0;
      const r1 = maxR;
      const r2 = maxR - (major ? 12 : mid ? 7 : 3);
      ctx.strokeStyle = major ? 'rgba(0, 229, 255, 0.55)' : 'rgba(0, 229, 255, 0.2)';
      ctx.beginPath();
      ctx.moveTo(cx + Math.cos(rad) * r1, cy + Math.sin(rad) * r1);
      ctx.lineTo(cx + Math.cos(rad) * r2, cy + Math.sin(rad) * r2);
      ctx.stroke();

      if (major) {
        const tx = cx + Math.cos(rad) * (maxR + 16);
        const ty = cy + Math.sin(rad) * (maxR + 16);
        ctx.fillStyle = deg === 0 ? '#00e5ff' : '#6f87a3';
        ctx.font = '600 10px "JetBrains Mono", monospace';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(String(deg).padStart(3, '0'), tx, ty);
      }
    }
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';

    // Radar sweep line
    const sweepAng = (timeSec * 0.55) % (Math.PI * 2);
    const sweepGrad = ctx.createRadialGradient(cx, cy, 0, cx, cy, maxR);
    sweepGrad.addColorStop(0, 'rgba(0, 229, 255, 0.02)');
    sweepGrad.addColorStop(1, 'rgba(0, 229, 255, 0.14)');
    ctx.fillStyle = sweepGrad;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.arc(cx, cy, maxR, sweepAng - 0.35, sweepAng);
    ctx.closePath();
    ctx.fill();

    // 2. Visibility Ring (scaled 0..10,000m)
    const vis = Math.min(10000, Math.max(200, frame.visibility ?? 10000));
    const visR = (vis / 10000) * maxR;
    const fltCat = getFlightCategory(frame.ceilingFt, frame.visibility);
    if (layersVisible.visRing) {
      ctx.save();
      ctx.strokeStyle = fltCat.color;
      ctx.lineWidth = selectedNode === 'vis' ? 2.5 : 1.5;
      ctx.setLineDash([6, 4]);
      ctx.beginPath();
      ctx.arc(cx, cy, visR, 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    // 3. Wind Particles Stream (thousands of particles)
    if (layersVisible.wind) {
      const windFromDeg = frame.windDir ?? 0;
      // Wind blows FROM windFromDeg TOWARD windFromDeg + 180
      const flowRad = ((windFromDeg + 180 - 90) * Math.PI) / 180;
      const baseSpd = Math.max(1.5, frame.windSpeed ?? 0);
      const gustSpd = frame.windGust ?? baseSpd;
      const hasGust = frame.windGust !== null && frame.windGust >= 12;
      const dt = Math.min(0.05, dtSec || 0.016);

      const vx = Math.cos(flowRad);
      const vy = Math.sin(flowRad);

      for (let i = 0; i < this.particles.length; i += 1) {
        const p = this.particles[i];
        const isGustParticle = hasGust && p.gustSlot;
        const speedFactor = (isGustParticle ? gustSpd : baseSpd) * 0.0085;
        const jitter = frame.windVariable ? Math.sin(timeSec * 2 + i) * 0.003 : 0;

        p.x = (p.x + (vx * speedFactor + jitter) * dt + 1) % 1;
        p.y = (p.y + (vy * speedFactor + jitter) * dt + 1) % 1;
        p.age = (p.age + dt * 0.45) % 1;

        const px = cx + (p.x - 0.5) * maxR * 2.05;
        const py = cy + (p.y - 0.5) * maxR * 2.05;
        if (Math.hypot(px - cx, py - cy) > maxR) continue;

        const len = 5 + (isGustParticle ? gustSpd : baseSpd) * 0.65;
        ctx.strokeStyle = isGustParticle
          ? `rgba(255, 59, 92, ${0.45 + 0.45 * Math.sin(p.age * Math.PI)})`
          : `rgba(0, 229, 255, ${0.22 + 0.4 * Math.sin(p.age * Math.PI)})`;
        ctx.lineWidth = isGustParticle ? 1.5 : 1;
        ctx.beginPath();
        ctx.moveTo(px, py);
        ctx.lineTo(px + vx * len, py + vy * len);
        ctx.stroke();
      }
    }

    // 4. Airport Runways at Real Headings
    const rwyAnalysis = analyzeRunwayWinds(
      frame.windDir,
      frame.windSpeed,
      frame.windGust,
      airport
    );
    const recEnd = rwyAnalysis.recommended?.end;

    ctx.save();
    for (const rwy of airport.runways) {
      const hdgRad = ((rwy.hdgA - 90) * Math.PI) / 180;
      const perpRad = hdgRad + Math.PI / 2;
      const halfLen = (rwy.lengthM / 4000) * (maxR * 0.46);
      const offsetPx = (rwy.offsetM / 280) * 34;

      const rx = cx + Math.cos(perpRad) * offsetPx;
      const ry = cy + Math.sin(perpRad) * offsetPx;
      const x1 = rx - Math.cos(hdgRad) * halfLen;
      const y1 = ry - Math.sin(hdgRad) * halfLen;
      const x2 = rx + Math.cos(hdgRad) * halfLen;
      const y2 = ry + Math.sin(hdgRad) * halfLen;

      // Runway asphalt strip
      ctx.strokeStyle = '#182436';
      ctx.lineWidth = 12;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // Runway centerline & edge highlight
      const isActiveRwy = recEnd === rwy.endA || recEnd === rwy.endB;
      ctx.strokeStyle = isActiveRwy ? '#00e5ff' : 'rgba(216, 230, 243, 0.5)';
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.moveTo(x1, y1);
      ctx.lineTo(x2, y2);
      ctx.stroke();

      // End labels
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillStyle = recEnd === rwy.endB ? '#00e676' : '#d8e6f3';
      ctx.fillText(rwy.endB, x1 - Math.cos(hdgRad) * 16, y1 - Math.sin(hdgRad) * 16);
      ctx.fillStyle = recEnd === rwy.endA ? '#00e676' : '#d8e6f3';
      ctx.fillText(rwy.endA, x2 + Math.cos(hdgRad) * 16, y2 + Math.sin(hdgRad) * 16);
    }
    ctx.restore();

    // 5. Wind Vector Indicator Arrow on Compass Ring
    if (frame.windDir !== null) {
      const fromRad = ((frame.windDir - 90) * Math.PI) / 180;
      const ax1 = cx + Math.cos(fromRad) * (maxR - 4);
      const ay1 = cy + Math.sin(fromRad) * (maxR - 4);
      const ax2 = cx + Math.cos(fromRad) * (maxR * 0.56);
      const ay2 = cy + Math.sin(fromRad) * (maxR * 0.56);

      ctx.strokeStyle = frame.windGust ? '#ff3b5c' : '#ffb300';
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.moveTo(ax1, ay1);
      ctx.lineTo(ax2, ay2);
      ctx.stroke();

      // Arrowhead pointing inward toward aerodrome center
      const headAng = fromRad + Math.PI;
      ctx.fillStyle = frame.windGust ? '#ff3b5c' : '#ffb300';
      ctx.beginPath();
      ctx.moveTo(ax2, ay2);
      ctx.lineTo(ax2 - Math.cos(headAng - 0.35) * 10, ay2 - Math.sin(headAng - 0.35) * 10);
      ctx.lineTo(ax2 - Math.cos(headAng + 0.35) * 10, ay2 - Math.sin(headAng + 0.35) * 10);
      ctx.closePath();
      ctx.fill();
    }

    // Center hitzone -> wind/runway inspection
    this.hitZones.push({ type: 'circle', cx, cy, r: maxR * 0.45, node: 'wind' });

    // 6. Four Corner Tactical Callout Boxes (clickable for Inspector)
    const drawScopeBox = (x, y, w, h, title, l1, l2, color, nodeKey) => {
      ctx.save();
      ctx.fillStyle = selectedNode === nodeKey ? 'rgba(0, 229, 255, 0.14)' : 'rgba(10, 16, 26, 0.86)';
      ctx.fillRect(x, y, w, h);
      ctx.strokeStyle = selectedNode === nodeKey ? '#00e5ff' : color;
      ctx.lineWidth = selectedNode === nodeKey ? 2 : 1;
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = color;
      ctx.font = '700 10px "JetBrains Mono", monospace';
      ctx.fillText(title, x + 8, y + 14);
      ctx.fillStyle = '#d8e6f3';
      ctx.font = '600 12px "JetBrains Mono", monospace';
      ctx.fillText(l1, x + 8, y + 31);
      ctx.fillStyle = '#6f87a3';
      ctx.font = '10px "JetBrains Mono", monospace';
      ctx.fillText(l2, x + 8, y + 46);
      ctx.restore();
      this.hitZones.push({ type: 'rect', x, y, w, h, node: nodeKey });
    };

    const dirTxt = frame.windVariable
      ? 'VRB'
      : frame.windDir !== null
        ? `${String(Math.round(frame.windDir)).padStart(3, '0')}°`
        : 'CALM';
    const gustTxt = frame.windGust ? `G${Math.round(frame.windGust)}` : '';

    drawScopeBox(
      18,
      46,
      205,
      56,
      '01 // WIND & RWY VECTOR',
      `${dirTxt} / ${Math.round(frame.windSpeed)}${gustTxt} KT`,
      `REC RWY: ${recEnd || 'N/A'} · CLICK TO INSPECT`,
      frame.windGust ? '#ff3b5c' : '#00e5ff',
      'wind'
    );

    drawScopeBox(
      W - 223,
      46,
      205,
      56,
      '02 // VIS & FLIGHT CAT',
      `${Math.round(vis).toLocaleString()} M · ${fltCat.cat}`,
      `WX: ${frame.wx || 'NSW'} · CLICK TO INSPECT`,
      fltCat.color,
      'vis'
    );

    drawScopeBox(
      18,
      H - 72,
      205,
      56,
      '03 // CLOUD CEILING',
      `${(frame.totalCloud ?? 0).toFixed(1)}/8 · ${frame.ceilingFt ? Math.round(frame.ceilingFt) + ' FT' : 'UNL'}`,
      `${(frame.layers || []).length} ACTIVE LAYERS`,
      frame.ceilingFt && frame.ceilingFt < 1000 ? '#ffb300' : '#00e5ff',
      'cloud'
    );

    drawScopeBox(
      W - 223,
      H - 72,
      205,
      56,
      '04 // BARO & THERMO',
      `${frame.pressureHpa !== null ? frame.pressureHpa.toFixed(1) + ' hPa' : '---'} · ${frame.tempC !== null ? frame.tempC.toFixed(1) + '°C' : '--'}`,
      `PRECIP ${frame.precipMm.toFixed(1)}mm · SYNOPTIC`,
      '#00e5ff',
      'baro'
    );
  }

  destroy() {
    window.removeEventListener('resize', this.handleResize);
    this.canvas.removeEventListener('click', this.handleClick);
    this.canvas.remove();
  }
}
