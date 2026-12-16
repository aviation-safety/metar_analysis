import { analyzeRunwayWinds, getFlightCategory } from '../data/analytics.js';

function lerpColor(c1, c2, t) {
  const r = Math.round(c1[0] + (c2[0] - c1[0]) * t);
  const g = Math.round(c1[1] + (c2[1] - c1[1]) * t);
  const b = Math.round(c1[2] + (c2[2] - c1[2]) * t);
  return `rgb(${r},${g},${b})`;
}

function getSkyPalette(kstHour, overcastFrac) {
  // Keyframe palettes [top, horizon, ground]
  const night = [[4, 8, 16], [10, 20, 38], [6, 10, 18]];
  const dawn = [[14, 24, 52], [110, 74, 82], [12, 16, 26]];
  const day = [[12, 34, 68], [32, 74, 118], [10, 16, 26]];
  const dusk = [[16, 20, 44], [126, 62, 54], [10, 14, 22]];

  let palA = night;
  let palB = night;
  let t = 0;

  if (kstHour >= 4.5 && kstHour < 7.0) {
    palA = night; palB = dawn; t = (kstHour - 4.5) / 2.5;
  } else if (kstHour >= 7.0 && kstHour < 9.5) {
    palA = dawn; palB = day; t = (kstHour - 7.0) / 2.5;
  } else if (kstHour >= 9.5 && kstHour < 16.5) {
    palA = day; palB = day; t = 0;
  } else if (kstHour >= 16.5 && kstHour < 19.0) {
    palA = day; palB = dusk; t = (kstHour - 16.5) / 2.5;
  } else if (kstHour >= 19.0 && kstHour < 21.0) {
    palA = dusk; palB = night; t = (kstHour - 19.0) / 2.0;
  }

  // Darken/desaturate slightly under heavy overcast
  const dim = 1 - overcastFrac * 0.35;
  const applyDim = (c) => [Math.round(c[0] * dim), Math.round(c[1] * dim), Math.round(c[2] * dim)];

  return {
    top: lerpColor(applyDim(palA[0]), applyDim(palB[0]), t),
    horizon: lerpColor(applyDim(palA[1]), applyDim(palB[1]), t),
    ground: lerpColor(palA[2], palB[2], t),
    isNight: kstHour < 5.5 || kstHour > 19.5,
  };
}

export class TowerArView {
  constructor(container, onSelectNode) {
    this.container = container;
    this.onSelectNode = onSelectNode;
    this.canvas = document.createElement('canvas');
    this.ctx = this.canvas.getContext('2d');
    this.container.appendChild(this.canvas);

    this.hitZones = [];
    this.rainParticles = Array.from({ length: 240 }, () => ({
      x: Math.random(),
      y: Math.random(),
      len: 10 + Math.random() * 18,
      spd: 0.6 + Math.random() * 0.8,
    }));
    this.cloudSeeds = Array.from({ length: 48 }, (_, i) => ({
      x: (i * 0.173) % 1.2 - 0.1,
      w: 0.14 + ((i * 37) % 10) * 0.018,
      seed: i * 1.7,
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
      if (x >= z.x && x <= z.x + z.w && y >= z.y && y <= z.y + z.h) {
        this.onSelectNode(z.node);
        return;
      }
    }
  }

  drawLeaderTag(x1, y1, x2, y2, title, sub, color, nodeKey) {
    const ctx = this.ctx;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.arc(x1, y1, 3, 0, Math.PI * 2);
    ctx.fillStyle = color;
    ctx.fill();

    const elbowX = x2 > x1 ? x2 - 14 : x2 + 14;
    ctx.beginPath();
    ctx.moveTo(x1, y1);
    ctx.lineTo(elbowX, y2);
    ctx.lineTo(x2, y2);
    ctx.stroke();

    ctx.font = '600 11px "JetBrains Mono", monospace';
    const w = Math.max(ctx.measureText(title).width, ctx.measureText(sub).width) + 16;
    const h = 34;
    const boxX = x2 >= x1 ? x2 : x2 - w;
    const boxY = y2 - h / 2;

    ctx.fillStyle = 'rgba(7, 11, 18, 0.82)';
    ctx.fillRect(boxX, boxY, w, h);
    ctx.strokeStyle = color;
    ctx.strokeRect(boxX, boxY, w, h);

    ctx.fillStyle = color;
    ctx.fillText(title, boxX + 8, boxY + 13);
    ctx.fillStyle = '#d8e6f3';
    ctx.font = '400 10px "JetBrains Mono", monospace';
    ctx.fillText(sub, boxX + 8, boxY + 27);
    ctx.restore();

    this.hitZones.push({ x: boxX, y: boxY, w, h, node: nodeKey });
  }

  render(state, timeSec) {
    const { frame, airport, layersVisible } = state;
    if (!frame) return;

    const ctx = this.ctx;
    const W = this.width;
    const H = this.height;
    const horizonY = H * 0.56;
    this.hitZones = [];

    const overcastFrac = Math.min(1, (frame.totalCloud ?? 0) / 8);
    const sky = getSkyPalette(frame.kstHour ?? 12, overcastFrac);

    // 1. Sky gradient
    const skyGrad = ctx.createLinearGradient(0, 0, 0, horizonY);
    skyGrad.addColorStop(0, sky.top);
    skyGrad.addColorStop(1, sky.horizon);
    ctx.fillStyle = skyGrad;
    ctx.fillRect(0, 0, W, horizonY);

    // Subtle stars at night when sky isn't completely overcast
    if (sky.isNight && overcastFrac < 0.85) {
      ctx.fillStyle = `rgba(216, 230, 243, ${(1 - overcastFrac) * 0.55})`;
      for (let i = 0; i < 45; i += 1) {
        const sx = ((i * 197.3) % 1) * W;
        const sy = ((i * 89.7) % 1) * (horizonY * 0.78);
        ctx.fillRect(sx, sy, 1.5, 1.5);
      }
    }

    // 2. Distant mountain ridge silhouette
    ctx.fillStyle = 'rgba(10, 18, 30, 0.88)';
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    for (let x = 0; x <= W; x += 24) {
      const ridge =
        Math.sin(x * 0.008) * 16 + Math.cos(x * 0.021) * 9 + Math.sin(x * 0.003) * 14;
      ctx.lineTo(x, horizonY - 12 - Math.abs(ridge));
    }
    ctx.lineTo(W, horizonY);
    ctx.closePath();
    ctx.fill();

    // 3. Ground & tactical terrain grid
    ctx.fillStyle = sky.ground;
    ctx.fillRect(0, horizonY, W, H - horizonY);

    ctx.strokeStyle = 'rgba(0, 229, 255, 0.1)';
    ctx.lineWidth = 1;
    for (let i = 1; i <= 10; i += 1) {
      const p = Math.pow(i / 10, 1.8);
      const y = horizonY + p * (H - horizonY);
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(W, y);
      ctx.stroke();
    }

    // 4. Perspective Runway
    const cx = W * 0.5;
    const rwyTopW = 28;
    const rwyBotW = Math.min(W * 0.42, 420);
    ctx.fillStyle = '#0d1420';
    ctx.beginPath();
    ctx.moveTo(cx - rwyTopW / 2, horizonY);
    ctx.lineTo(cx + rwyTopW / 2, horizonY);
    ctx.lineTo(cx + rwyBotW / 2, H);
    ctx.lineTo(cx - rwyBotW / 2, H);
    ctx.closePath();
    ctx.fill();

    ctx.strokeStyle = 'rgba(0, 229, 255, 0.45)';
    ctx.beginPath();
    ctx.moveTo(cx - rwyTopW / 2, horizonY);
    ctx.lineTo(cx - rwyBotW / 2, H);
    ctx.moveTo(cx + rwyTopW / 2, horizonY);
    ctx.lineTo(cx + rwyBotW / 2, H);
    ctx.stroke();

    // Centerline & pulsing edge lights
    for (let i = 1; i <= 14; i += 1) {
      const t0 = Math.pow(i / 14, 1.7);
      const t1 = Math.pow((i - 0.5) / 14, 1.7);
      const y0 = horizonY + t0 * (H - horizonY);
      const y1 = horizonY + t1 * (H - horizonY);
      const w0 = rwyTopW + t0 * (rwyBotW - rwyTopW);
      ctx.strokeStyle = 'rgba(216, 230, 243, 0.55)';
      ctx.lineWidth = 1 + t0 * 2.5;
      ctx.beginPath();
      ctx.moveTo(cx, y1);
      ctx.lineTo(cx, y0);
      ctx.stroke();

      const pulse = 0.55 + 0.45 * Math.sin(timeSec * 3 - i * 0.5);
      ctx.fillStyle = `rgba(0, 229, 255, ${pulse})`;
      ctx.fillRect(cx - w0 / 2 - 2, y0 - 2, 3, 3);
      ctx.fillRect(cx + w0 / 2 - 1, y0 - 2, 3, 3);
    }

    const rwyAnalysis = analyzeRunwayWinds(
      frame.windDir,
      frame.windSpeed,
      frame.windGust,
      airport
    );
    const recEnd = rwyAnalysis.recommended?.end || airport.runways[0].endA;

    // 5. Multi-layer Cloud Decks (1~4 layers)
    const cloudAnchorPoints = [];
    if (layersVisible.clouds && frame.layers?.length) {
      const sortedLayers = [...frame.layers].sort((a, b) => b.heightFt - a.heightFt);
      const windDrift = ((frame.windSpeed ?? 3) * 0.008 + 0.015) * timeSec;

      sortedLayers.forEach((ly, idx) => {
        const hNorm = Math.min(1, Math.max(0.03, ly.heightFt / 12000));
        const yBase = horizonY - hNorm * (horizonY * 0.82) - 18;
        const count = Math.max(2, Math.round(ly.okta * 2.2));
        const alpha = 0.16 + (ly.okta / 8) * 0.48;
        const isDark = /RA|TS/.test(frame.wx || '');

        ctx.save();
        for (let c = 0; c < count; c += 1) {
          const seed = this.cloudSeeds[(idx * 11 + c) % this.cloudSeeds.length];
          const xFrac = ((seed.x + windDrift * (1.2 - hNorm * 0.5)) % 1.3) - 0.15;
          const cw = seed.w * W * (0.7 + ly.okta * 0.08);
          const ch = 16 + (1 - hNorm) * 20;
          const px = xFrac * W;

          const grad = ctx.createLinearGradient(px, yBase - ch, px, yBase + 4);
          grad.addColorStop(0, isDark ? `rgba(82, 102, 128, ${alpha})` : `rgba(195, 220, 245, ${alpha})`);
          grad.addColorStop(1, isDark ? `rgba(28, 38, 56, ${alpha * 0.9})` : `rgba(74, 102, 134, ${alpha * 0.75})`);
          ctx.fillStyle = grad;
          ctx.beginPath();
          ctx.roundRect ? ctx.rect(px, yBase - ch * 0.6, cw, ch * 0.75) : ctx.rect(px, yBase - ch * 0.6, cw, ch * 0.75);
          ctx.fill();

          // Thin tactical base line on cloud bottom
          ctx.strokeStyle = ly.okta >= 5 ? 'rgba(255, 179, 0, 0.35)' : 'rgba(0, 229, 255, 0.28)';
          ctx.lineWidth = 1;
          ctx.beginPath();
          ctx.moveTo(px, yBase + ch * 0.15);
          ctx.lineTo(px + cw, yBase + ch * 0.15);
          ctx.stroke();
        }
        ctx.restore();

        cloudAnchorPoints.push({
          layer: ly,
          x: W * (0.22 + (idx % 2) * 0.42),
          y: yBase,
          idx,
        });
      });
    }

    // 6. Visibility / BR / FG Shader Veil over distant runway & horizon
    const vis = frame.visibility ?? 10000;
    const hasFog = /FG/.test(frame.wx || '');
    const hasMist = /BR|HZ/.test(frame.wx || '');
    let fogIntensity = Math.max(0, 1 - vis / 10000);
    if (hasFog) fogIntensity = Math.max(fogIntensity, 0.78);
    else if (hasMist) fogIntensity = Math.max(fogIntensity, 0.38);

    if (layersVisible.precip && fogIntensity > 0.04) {
      const fogTop = horizonY - 90 - fogIntensity * 70;
      const fogBot = horizonY + 80 + fogIntensity * (H - horizonY) * 0.75;
      const fogGrad = ctx.createLinearGradient(0, fogTop, 0, fogBot);
      fogGrad.addColorStop(0, 'rgba(130, 158, 185, 0)');
      fogGrad.addColorStop(0.45, `rgba(148, 174, 198, ${(fogIntensity * 0.88).toFixed(3)})`);
      fogGrad.addColorStop(1, 'rgba(130, 158, 185, 0)');
      ctx.fillStyle = fogGrad;
      ctx.fillRect(0, fogTop, W, fogBot - fogTop);
    }

    // 7. Rain / Snow Particles
    const hasRain = /RA|DZ|TS/.test(frame.wx || '') || (frame.precipMm ?? 0) > 0;
    const hasSnow = /SN/.test(frame.wx || '') || (frame.snowCm ?? 0) > 0;
    if (layersVisible.precip && (hasRain || hasSnow)) {
      const heavy = /\+RA|\+SN/.test(frame.wx || '') ? 1.0 : /-RA/.test(frame.wx || '') ? 0.55 : 0.75;
      const count = Math.round(this.rainParticles.length * heavy);
      const windTilt = ((frame.windSpeed ?? 5) / 25) * 0.35;

      ctx.save();
      ctx.strokeStyle = hasSnow ? 'rgba(230, 245, 255, 0.8)' : 'rgba(0, 229, 255, 0.55)';
      ctx.lineWidth = hasSnow ? 2 : 1;
      for (let i = 0; i < count; i += 1) {
        const p = this.rainParticles[i];
        const px = ((p.x + timeSec * windTilt * p.spd) % 1) * W;
        const py = ((p.y + timeSec * (hasSnow ? 0.25 : 1.15) * p.spd) % 1) * H;
        ctx.beginPath();
        ctx.moveTo(px, py);
        if (hasSnow) {
          ctx.arc(px, py, 1.8, 0, Math.PI * 2);
        } else {
          ctx.lineTo(px + windTilt * 18, py + p.len);
        }
        ctx.stroke();
      }
      ctx.restore();
    }

    // 8. Horizon reticle & AR Leader Tags
    ctx.strokeStyle = 'rgba(0, 229, 255, 0.35)';
    ctx.lineWidth = 1;
    ctx.setLineDash([4, 6]);
    ctx.beginPath();
    ctx.moveTo(0, horizonY);
    ctx.lineTo(W, horizonY);
    ctx.stroke();
    ctx.setLineDash([]);

    if (layersVisible.arTags) {
      const fltCat = getFlightCategory(frame.ceilingFt, frame.visibility);

      // Cloud leader tags
      cloudAnchorPoints.slice(0, 3).forEach((cp, idx) => {
        const tagX = idx % 2 === 0 ? Math.max(24, cp.x - 160) : Math.min(W - 24, cp.x + 150);
        const tagY = Math.max(54, cp.y - 14);
        this.drawLeaderTag(
          cp.x,
          cp.y,
          tagX,
          tagY,
          `CLOUD L${cp.idx + 1} · ${Math.round(cp.layer.heightFt).toLocaleString()} FT`,
          `${cp.layer.okta.toFixed(1)}/8 OKTA · ${cp.layer.okta >= 5 ? 'CEILING' : 'SCATTERED'}`,
          cp.layer.okta >= 5 ? '#ffb300' : '#00e5ff',
          'cloud'
        );
      });

      // Visibility horizon tag
      this.drawLeaderTag(
        W * 0.72,
        horizonY,
        W * 0.78,
        horizonY - 46,
        `VIS ${Math.round(vis).toLocaleString()} M · ${fltCat.cat}`,
        `WX: ${frame.wx || 'NSW'} · BARO ${(frame.pressureHpa ?? 1013).toFixed(1)} hPa`,
        fltCat.color,
        'vis'
      );

      // Runway Wind tag
      const dirTxt = frame.windVariable
        ? 'VRB'
        : frame.windDir !== null
          ? `${String(Math.round(frame.windDir)).padStart(3, '0')}°`
          : 'CALM';
      const gustTxt = frame.windGust ? `G${Math.round(frame.windGust)}` : '';
      this.drawLeaderTag(
        cx,
        H * 0.78,
        cx - 190,
        H * 0.72,
        `RWY ${recEnd} · ${dirTxt}/${Math.round(frame.windSpeed)}${gustTxt}KT`,
        `HEADING ${airport.runways[0].hdgA}°/${airport.runways[0].hdgB}° · CLICK FOR XWIND`,
        frame.windGust ? '#ff3b5c' : '#00e5ff',
        'wind'
      );
    }
  }

  destroy() {
    window.removeEventListener('resize', this.handleResize);
    this.canvas.removeEventListener('click', this.handleClick);
    this.canvas.remove();
  }
}
