/**
 * Tactical meteorological analytics:
 * - Frame interpolation for smooth timelapse transitions
 * - Runway headwind/crosswind component decomposition & recommendation
 * - Flight Category (VFR/MVFR/IFR/LIFR) classification
 * - Synoptic tendency & pressure/temp rate tags
 * - Smart event pins (GUST, -RA/RA, BR/FG, SPECI, WIND SHIFT)
 */

export function lerp(a, b, t) {
  return a + (b - a) * t;
}

export function lerpAngle(a, b, t) {
  if (a === null && b === null) return null;
  if (a === null) return b;
  if (b === null) return a;
  let diff = ((b - a + 540) % 360) - 180;
  return (a + diff * t + 360) % 360;
}

export function angularDiff(a, b) {
  if (a === null || b === null) return 0;
  return Math.abs(((b - a + 540) % 360) - 180);
}

export function parseKstHours(rec) {
  if (rec.isoKst) {
    const m = rec.isoKst.match(/T(\d{2}):(\d{2})/);
    if (m) return parseInt(m[1], 10) + parseInt(m[2], 10) / 60;
  }
  if (rec.kst) {
    const m = rec.kst.match(/(\d{2}):(\d{2})/);
    if (m) return parseInt(m[1], 10) + parseInt(m[2], 10) / 60;
  }
  return 12;
}

export function interpolateFrame(records, cursor) {
  if (!records || !records.length) return null;
  const clamped = Math.max(0, Math.min(records.length - 1, cursor));
  const i0 = Math.floor(clamped);
  const i1 = Math.min(records.length - 1, i0 + 1);
  const t = clamped - i0;
  const a = records[i0];
  const b = records[i1];

  if (i0 === i1 || t < 0.001) {
    return {
      ...a,
      index: i0,
      floatIndex: clamped,
      kstHour: parseKstHours(a),
    };
  }

  const maxLayers = Math.max(a.layers?.length || 0, b.layers?.length || 0);
  const layers = [];
  for (let i = 0; i < maxLayers; i += 1) {
    const la = a.layers?.[i];
    const lb = b.layers?.[i];
    if (la && lb) {
      layers.push({
        okta: lerp(la.okta, lb.okta, t),
        heightFt: lerp(la.heightFt, lb.heightFt, t),
        raw: t < 0.5 ? la.raw : lb.raw,
      });
    } else if (la) {
      layers.push({ okta: la.okta * (1 - t), heightFt: la.heightFt, raw: la.raw });
    } else if (lb) {
      layers.push({ okta: lb.okta * t, heightFt: lb.heightFt, raw: lb.raw });
    }
  }

  let kstA = parseKstHours(a);
  let kstB = parseKstHours(b);
  if (kstB < kstA - 12) kstB += 24;
  const kstHour = lerp(kstA, kstB, t) % 24;

  const gustA = a.windGust ?? a.windSpeed;
  const gustB = b.windGust ?? b.windSpeed;
  const hasGust = a.windGust !== null || b.windGust !== null;

  const ceilA = a.ceilingFt ?? 12000;
  const ceilB = b.ceilingFt ?? 12000;
  const ceilingFt =
    a.ceilingFt === null && b.ceilingFt === null ? null : Math.round(lerp(ceilA, ceilB, t));

  return {
    ...(t < 0.5 ? a : b),
    index: Math.round(clamped),
    floatIndex: clamped,
    kstHour,
    windDir: lerpAngle(a.windDir, b.windDir, t),
    windSpeed: lerp(a.windSpeed ?? 0, b.windSpeed ?? 0, t),
    windGust: hasGust ? lerp(gustA, gustB, t) : null,
    visibility: lerp(a.visibility ?? 10000, b.visibility ?? 10000, t),
    totalCloud: lerp(a.totalCloud ?? 0, b.totalCloud ?? 0, t),
    tempC:
      a.tempC !== null && b.tempC !== null
        ? lerp(a.tempC, b.tempC, t)
        : a.tempC ?? b.tempC,
    pressureHpa:
      a.pressureHpa !== null && b.pressureHpa !== null
        ? lerp(a.pressureHpa, b.pressureHpa, t)
        : a.pressureHpa ?? b.pressureHpa,
    precipMm: lerp(a.precipMm ?? 0, b.precipMm ?? 0, t),
    snowCm: lerp(a.snowCm ?? 0, b.snowCm ?? 0, t),
    ceilingFt,
    layers: layers.filter((l) => l.okta > 0.15),
  };
}

export function getFlightCategory(ceilingFt, visibilityM) {
  const ceil = ceilingFt ?? 99999;
  const vis = visibilityM ?? 10000;

  if (ceil < 500 || vis < 1600) {
    return {
      cat: 'LIFR',
      label: 'LOW IFR',
      color: '#ff3b5c',
      reason: ceil < 500 ? `Ceiling ${Math.round(ceil)}ft (<500ft)` : `Vis ${Math.round(vis)}m (<1600m)`,
    };
  }
  if (ceil < 1000 || vis < 4800) {
    return {
      cat: 'IFR',
      label: 'INSTRUMENT',
      color: '#ff3b5c',
      reason: ceil < 1000 ? `Ceiling ${Math.round(ceil)}ft (<1000ft)` : `Vis ${Math.round(vis)}m (<4800m)`,
    };
  }
  if (ceil <= 3000 || vis <= 8000) {
    return {
      cat: 'MVFR',
      label: 'MARGINAL VFR',
      color: '#ffb300',
      reason: ceil <= 3000 ? `Ceiling ${Math.round(ceil)}ft (≤3000ft)` : `Vis ${Math.round(vis)}m (≤8000m)`,
    };
  }
  return {
    cat: 'VFR',
    label: 'VISUAL OPS',
    color: '#00e676',
    reason: `Ceiling ${ceilingFt ? Math.round(ceilingFt) + 'ft' : 'UNL'} · Vis ${Math.round(vis)}m`,
  };
}

export function analyzeRunwayWinds(windDir, windSpeed, windGust, airport) {
  const spd = windSpeed ?? 0;
  const gst = windGust ?? spd;
  const dir = windDir;

  const ends = [];
  for (const rwy of airport.runways) {
    for (const [endName, hdg] of [
      [rwy.endA, rwy.hdgA],
      [rwy.endB, rwy.hdgB],
    ]) {
      if (dir === null || spd === 0) {
        ends.push({
          runwayId: rwy.id,
          end: endName,
          heading: hdg,
          headwind: 0,
          crosswind: 0,
          crossDir: 'CALM',
          gustCrosswind: 0,
          score: 0,
        });
        continue;
      }
      const diffRad = ((dir - hdg) * Math.PI) / 180;
      const headwind = Math.cos(diffRad) * spd;
      const crossSigned = Math.sin(diffRad) * spd;
      const gustCross = Math.abs(Math.sin(diffRad) * gst);
      ends.push({
        runwayId: rwy.id,
        end: endName,
        heading: hdg,
        headwind,
        crosswind: Math.abs(crossSigned),
        crossDir: crossSigned > 0.3 ? 'R' : crossSigned < -0.3 ? 'L' : 'ALIGNED',
        gustCrosswind: gustCross,
        // Higher headwind & lower crosswind = better score
        score: headwind * 1.5 - Math.abs(crossSigned) * 1.1,
      });
    }
  }

  ends.sort((a, b) => b.score - a.score);
  return {
    recommended: ends[0] || null,
    ends,
  };
}

export function analyzeSynoptic(records, idx) {
  if (!records || !records.length) {
    return { dP: 0, dP3h: 0, dT: 0, tags: [] };
  }
  const cur = records[idx];
  const prev = records[Math.max(0, idx - 1)];
  const prev3 = records[Math.max(0, idx - 3)];

  const dP =
    cur.pressureHpa !== null && prev.pressureHpa !== null
      ? Number((cur.pressureHpa - prev.pressureHpa).toFixed(1))
      : 0;
  const dP3h =
    cur.pressureHpa !== null && prev3.pressureHpa !== null
      ? Number((cur.pressureHpa - prev3.pressureHpa).toFixed(1))
      : 0;
  const dT =
    cur.tempC !== null && prev.tempC !== null ? Number((cur.tempC - prev.tempC).toFixed(1)) : 0;

  const tags = [];
  if (dP3h <= -1.5 || dP <= -0.8) {
    tags.push({ label: 'PRESSURE FALLING // TROUGH APPROACH', level: 'warn' });
  } else if (dP3h >= 1.5 || dP >= 0.8) {
    tags.push({ label: 'PRESSURE RISING // RIDGE BUILDING', level: 'info' });
  } else {
    tags.push({ label: 'BAROMETRIC QUASI-STEADY', level: 'ok' });
  }

  if (/RA|DZ|TS/.test(cur.wx || '') && dT < 0) {
    tags.push({ label: 'EVAPORATIVE RAIN COOLING', level: 'warn' });
  } else if (dT >= 1.5) {
    tags.push({ label: 'BOUNDARY LAYER WARMING', level: 'info' });
  } else if (dT <= -1.5) {
    tags.push({ label: 'RADIATIONAL / ADVECTION COOLING', level: 'info' });
  }

  if (/BR|FG/.test(cur.wx || '') || (cur.visibility ?? 10000) <= 5000) {
    tags.push({ label: 'BOUNDARY MOISTURE / OBSCURATION', level: 'warn' });
  }

  if (cur.windGust && cur.windGust >= 18) {
    tags.push({ label: 'TURBULENT GUST REGIME', level: 'alert' });
  }

  if ((cur.pressureHpa ?? 1013) >= 1024 && !/RA|TS/.test(cur.wx || '')) {
    tags.push({ label: 'CONTINENTAL HIGH DOMINANCE', level: 'ok' });
  }

  return { dP, dP3h, dT, tags };
}

export function extractSmartPins(records) {
  if (!records || !records.length) return [];
  const pins = [];

  for (let i = 0; i < records.length; i += 1) {
    const r = records[i];
    const prev = i > 0 ? records[i - 1] : null;
    const wx = (r.wx || '').toUpperCase();

    if (r.kind === 'SPECI') {
      pins.push({
        index: i,
        type: 'SPECI',
        label: `SPECI ${r.kst}`,
        detail: `${r.wx || 'CEILING/VIS CHANGE'}`,
        color: '#ffb300',
      });
    }

    if (r.windGust && r.windGust >= 15) {
      pins.push({
        index: i,
        type: 'GUST',
        label: `GUST ${r.windGust}KT`,
        detail: `${r.windDirRaw}/${r.windSpeed}G${r.windGust}kt`,
        color: '#ff3b5c',
      });
    }

    if (/RA|DZ|SN|TS/.test(wx)) {
      pins.push({
        index: i,
        type: 'PRECIP',
        label: wx.trim(),
        detail: r.precipMm ? `${r.precipMm}mm` : wx.trim(),
        color: '#00e5ff',
      });
    }

    if (/BR|FG|HZ/.test(wx) || (r.visibility ?? 10000) < 5000) {
      pins.push({
        index: i,
        type: 'VIS',
        label: /FG/.test(wx) ? 'FG' : /BR/.test(wx) ? 'BR' : `VIS ${r.visibility}m`,
        detail: `Vis ${r.visibility}m ${wx}`,
        color: '#ffb300',
      });
    }

    if (prev) {
      const dirShift = angularDiff(prev.windDir, r.windDir);
      const spdDelta = Math.abs((r.windSpeed ?? 0) - (prev.windSpeed ?? 0));
      if ((dirShift >= 35 && (r.windSpeed ?? 0) >= 3) || spdDelta >= 6) {
        pins.push({
          index: i,
          type: 'WIND SHIFT',
          label: `SHIFT ${Math.round(dirShift)}°`,
          detail: `${prev.windDirRaw}->${r.windDirRaw} (${prev.windSpeed}->${r.windSpeed}kt)`,
          color: '#a78bfa',
        });
      }
    }
  }

  return pins;
}
