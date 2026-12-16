/**
 * Universal METAR/SPECI data parser supporting:
 * 1) JSON payloads (fetch_metar.py schema)
 * 2) TSV / CSV table copy-paste from global.amo.go.kr
 * 3) Raw ICAO METAR / SPECI text lines
 */

function parseNum(val) {
  if (val === null || val === undefined) return null;
  const s = String(val).trim().replace(/,/g, '');
  if (!s || s === '-' || s === '-/-' || s === '///' || s === 'null') return null;
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function parseWindSpeedRaw(val) {
  const s = String(val || '').trim().toUpperCase();
  if (!s || s === '-' || s === '-/-' || s === '///') {
    return { windSpeed: 0, windGust: null, windRaw: s };
  }
  const m = s.match(/^(\d+)(?:[/G](\d+|-))?$/);
  if (m) {
    const spd = parseInt(m[1], 10);
    const gust = m[2] && /^\d+$/.test(m[2]) ? parseInt(m[2], 10) : null;
    return { windSpeed: spd, windGust: gust, windRaw: s };
  }
  return { windSpeed: 0, windGust: null, windRaw: s };
}

function parseCloudLayerToken(val) {
  const s = String(val || '').trim().toUpperCase();
  if (!s || s === '-' || s === '-/-' || s === '///') return null;
  const m1 = s.match(/^(\d)\/(\d{1,3})$/);
  if (m1) {
    return { okta: parseInt(m1[1], 10), heightFt: parseInt(m1[2], 10) * 100, raw: s };
  }
  const m2 = s.match(/^(FEW|SCT|BKN|OVC|VV)(\d{3})/);
  if (m2) {
    const map = { FEW: 2, SCT: 4, BKN: 6, OVC: 8, VV: 8 };
    return { okta: map[m2[1]], heightFt: parseInt(m2[2], 10) * 100, raw: s };
  }
  return null;
}

function resolveUtcFromObsTime(obsTime, utcHm, refDate = new Date()) {
  const m = String(obsTime || '').trim().toUpperCase().match(/^(\d{2})(\d{2})(\d{2})Z?$/);
  if (m) {
    const dd = parseInt(m[1], 10);
    const hh = parseInt(m[2], 10);
    const mm = parseInt(m[3], 10);
    for (let back = 0; back < 35; back += 1) {
      const cand = new Date(refDate.getTime() - back * 86400000);
      if (cand.getUTCDate() === dd) {
        return new Date(Date.UTC(cand.getUTCFullYear(), cand.getUTCMonth(), dd, hh, mm, 0));
      }
    }
  }
  const hm = String(utcHm || '').trim().match(/^(\d{2}):(\d{2})$/);
  if (hm) {
    const hh = parseInt(hm[1], 10);
    const mm = parseInt(hm[2], 10);
    const cand = new Date(Date.UTC(refDate.getUTCFullYear(), refDate.getUTCMonth(), refDate.getUTCDate(), hh, mm, 0));
    if (cand.getTime() > refDate.getTime() + 7200000) {
      cand.setUTCDate(cand.getUTCDate() - 1);
    }
    return cand;
  }
  return new Date(refDate.getTime());
}

function formatHm(dateObj, offsetHours = 0) {
  const d = new Date(dateObj.getTime() + offsetHours * 3600000);
  const hh = String(d.getUTCHours()).padStart(2, '0');
  const mm = String(d.getUTCMinutes()).padStart(2, '0');
  return `${hh}:${mm}`;
}

function toKstIso(utcDate) {
  const d = new Date(utcDate.getTime() + 9 * 3600000);
  return d.toISOString().replace('Z', '+09:00');
}

function splitCsvLine(line) {
  const out = [];
  let cur = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i += 1) {
    const ch = line[i];
    if (ch === '"') {
      inQuotes = !inQuotes;
    } else if (ch === ',' && !inQuotes) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  out.push(cur.trim());
  return out;
}

export function finalizeRecords(rawRecords, fallbackIcao = 'RKPS') {
  const dedup = new Map();
  let detectedIcao = fallbackIcao;
  let stationName = fallbackIcao;

  for (const r of rawRecords) {
    if (!r) continue;
    const key = `${r.obsTime}|${r.kind}`;
    if (!dedup.has(key)) {
      dedup.set(key, r);
    } else {
      const prev = dedup.get(key);
      if ((r.wx || '').length > (prev.wx || '').length || (prev.pressureHpa == null && r.pressureHpa != null)) {
        dedup.set(key, r);
      }
    }
    if (r.station) {
      stationName = r.station;
      const m = r.station.match(/\(([A-Z]{4})\)/);
      if (m) detectedIcao = m[1];
    }
  }

  const kindOrder = { METAR: 0, METARCOR: 1, METARSCIAL: 2, SPECI: 3 };
  const records = Array.from(dedup.values()).sort((a, b) => {
    if (a.isoUtc !== b.isoUtc) return a.isoUtc.localeCompare(b.isoUtc);
    return (kindOrder[a.kind] ?? 9) - (kindOrder[b.kind] ?? 9);
  });

  // Forward-fill pressure (oldest -> newest)
  let lastP = null;
  for (const r of records) {
    if (r.pressureHpa !== null && r.pressureHpa !== undefined) {
      lastP = r.pressureHpa;
    } else if (lastP !== null) {
      r.pressureHpa = lastP;
      r.pressureInterpolated = true;
    }
  }
  // Backfill leading missing pressure if needed
  let nextP = null;
  for (let i = records.length - 1; i >= 0; i -= 1) {
    const r = records[i];
    if (r.pressureHpa !== null && !r.pressureInterpolated) {
      nextP = r.pressureHpa;
    } else if (r.pressureHpa === null && nextP !== null) {
      r.pressureHpa = nextP;
      r.pressureInterpolated = true;
    }
  }

  return {
    icao: detectedIcao,
    stationName,
    count: records.length,
    records,
  };
}

function parseTableLines(lines, fallbackIcao) {
  const refNow = new Date();
  const parsed = [];

  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line) continue;
    if (line.includes('공항명') || line.includes('전운량') || line.startsWith('station,')) continue;

    const cells = line.includes('\t') ? line.split('\t').map((c) => c.trim()) : splitCsvLine(line);
    if (cells.length < 15) continue;

    const [station, utcHm, kstHm, kindRaw, obsTimeRaw, dirRaw, spdRaw, visRaw, wxRaw, totalRaw] = cells;
    const obsTime = (obsTimeRaw || '').toUpperCase();
    const kind = (kindRaw || 'METAR').toUpperCase();
    if (!obsTime) continue;

    const dirUpper = (dirRaw || '').toUpperCase();
    const windVariable = dirUpper === 'VRB';
    const windDir = !windVariable && /^\d{1,3}$/.test(dirUpper) ? parseInt(dirUpper, 10) % 360 : null;
    const { windSpeed, windGust, windRaw } = parseWindSpeedRaw(spdRaw);
    const visibility = parseNum(visRaw) ?? 10000;
    const wx = (wxRaw || '').trim();
    const totalCloud = parseNum(totalRaw);

    const layers = [];
    for (let i = 10; i <= 13; i += 1) {
      const ly = parseCloudLayerToken(cells[i]);
      if (ly) layers.push(ly);
    }
    const ceilingCandidates = layers.filter((l) => l.okta >= 5).map((l) => l.heightFt);
    const ceilingFt = ceilingCandidates.length ? Math.min(...ceilingCandidates) : null;

    const tempC = parseNum(cells[14]);
    const pressureHpa = parseNum(cells[15]);
    const precipRaw = (cells[16] || '').trim();
    const snowRaw = (cells[17] || '').trim();
    const precipMm = parseNum(precipRaw) ?? 0;
    const snowCm = parseNum(snowRaw) ?? 0;

    const dtUtc = resolveUtcFromObsTime(obsTime, utcHm, refNow);

    parsed.push({
      station: station || fallbackIcao,
      utc: utcHm || formatHm(dtUtc, 0),
      kst: kstHm || formatHm(dtUtc, 9),
      kind,
      obsTime,
      isoUtc: dtUtc.toISOString(),
      isoKst: toKstIso(dtUtc),
      windDir,
      windDirRaw: dirUpper,
      windVariable,
      windSpeed,
      windGust,
      windRaw,
      visibility,
      wx,
      totalCloud,
      layers,
      ceilingFt,
      tempC,
      pressureHpa,
      pressureInterpolated: false,
      precipMm,
      precipRaw,
      snowCm,
      snowRaw,
    });
  }

  return finalizeRecords(parsed, fallbackIcao);
}

function parseRawMetarLines(text, fallbackIcao) {
  const refNow = new Date();
  const chunks = text
    .replace(/\r/g, '\n')
    .split(/=|\n+/)
    .map((s) => s.trim())
    .filter(Boolean);

  const parsed = [];
  let detectedIcao = fallbackIcao;

  for (const line of chunks) {
    const tokens = line.split(/\s+/);
    if (tokens.length < 3) continue;

    let idx = 0;
    let kind = 'METAR';
    if (/^(METAR|SPECI)$/i.test(tokens[0])) {
      kind = tokens[0].toUpperCase();
      idx = 1;
    }
    if (tokens[idx] && /^COR$/i.test(tokens[idx])) {
      kind = kind === 'METAR' ? 'METARCOR' : kind;
      idx += 1;
    }

    let station = fallbackIcao;
    if (tokens[idx] && /^[A-Z]{4}$/i.test(tokens[idx])) {
      station = tokens[idx].toUpperCase();
      detectedIcao = station;
      idx += 1;
    }

    let obsTime = '';
    if (tokens[idx] && /^\d{6}Z$/i.test(tokens[idx])) {
      obsTime = tokens[idx].toUpperCase();
      idx += 1;
    } else {
      continue;
    }

    if (tokens[idx] && /^(AUTO|COR)$/i.test(tokens[idx])) {
      idx += 1;
    }

    let windDir = null;
    let windDirRaw = '000';
    let windVariable = false;
    let windSpeed = 0;
    let windGust = null;
    let windRaw = '0/-';

    if (tokens[idx] && /^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/i.test(tokens[idx])) {
      const wm = tokens[idx].match(/^(VRB|\d{3})(\d{2,3})(?:G(\d{2,3}))?(KT|MPS)$/i);
      windDirRaw = wm[1].toUpperCase();
      windVariable = windDirRaw === 'VRB';
      windDir = windVariable ? null : parseInt(windDirRaw, 10) % 360;
      const mult = wm[4].toUpperCase() === 'MPS' ? 1.94384 : 1;
      windSpeed = Math.round(parseInt(wm[2], 10) * mult);
      windGust = wm[3] ? Math.round(parseInt(wm[3], 10) * mult) : null;
      windRaw = `${windSpeed}/${windGust ?? '-'}`;
      idx += 1;
    }
    if (tokens[idx] && /^\d{3}V\d{3}$/i.test(tokens[idx])) {
      idx += 1;
    }

    let visibility = 10000;
    if (tokens[idx] === 'CAVOK') {
      visibility = 10000;
      idx += 1;
    } else if (tokens[idx] && /^\d{4}$/.test(tokens[idx])) {
      const v = parseInt(tokens[idx], 10);
      visibility = v === 9999 ? 10000 : v;
      idx += 1;
    }

    const wxTokens = [];
    const layers = [];
    let tempC = null;
    let pressureHpa = null;

    for (let i = idx; i < tokens.length; i += 1) {
      const t = tokens[i].toUpperCase();
      if (/^(RMK|NOSIG|BECMG|TEMPO)$/.test(t)) break;
      const cl = parseCloudLayerToken(t);
      if (cl) {
        layers.push(cl);
        continue;
      }
      if (/^(SKC|CLR|NSC|NCD)$/.test(t)) continue;
      const tm = t.match(/^(M?\d{2})\/(M?\d{2}|\/\/)$/);
      if (tm) {
        tempC = tm[1].startsWith('M') ? -parseInt(tm[1].slice(1), 10) : parseInt(tm[1], 10);
        continue;
      }
      const pm = t.match(/^Q(\d{4})$/);
      if (pm) {
        pressureHpa = parseInt(pm[1], 10);
        continue;
      }
      const am = t.match(/^A(\d{4})$/);
      if (am) {
        pressureHpa = Number(((parseInt(am[1], 10) / 100) * 33.8639).toFixed(1));
        continue;
      }
      if (/^[+-]?(VC)?(MI|PR|BC|DR|BL|SH|TS|FZ)?(DZ|RA|SN|SG|IC|PL|GR|GS|UP|BR|FG|FU|VA|DU|SA|HZ|PO|SQ|FC|SS|DS)+$/.test(t)) {
        wxTokens.push(tokens[i]);
      }
    }

    const totalCloud = layers.length ? Math.max(...layers.map((l) => l.okta)) : 0;
    const ceilingCandidates = layers.filter((l) => l.okta >= 5).map((l) => l.heightFt);
    const ceilingFt = ceilingCandidates.length ? Math.min(...ceilingCandidates) : null;
    const dtUtc = resolveUtcFromObsTime(obsTime, '', refNow);
    const wx = wxTokens.join(' ');
    const precipMm = /RA|DZ|TS/.test(wx) ? (/^\+/.test(wx) ? 3.0 : /^-/.test(wx) ? 0.5 : 1.5) : 0;

    parsed.push({
      station,
      utc: formatHm(dtUtc, 0),
      kst: formatHm(dtUtc, 9),
      kind,
      obsTime,
      isoUtc: dtUtc.toISOString(),
      isoKst: toKstIso(dtUtc),
      windDir,
      windDirRaw,
      windVariable,
      windSpeed,
      windGust,
      windRaw,
      visibility,
      wx,
      totalCloud,
      layers,
      ceilingFt,
      tempC,
      pressureHpa,
      pressureInterpolated: false,
      precipMm,
      precipRaw: precipMm ? String(precipMm) : '',
      snowCm: 0,
      snowRaw: '',
    });
  }

  return finalizeRecords(parsed, detectedIcao);
}

export function parseIngestedData(rawText, fallbackIcao = 'RKPS') {
  const text = (rawText || '').trim();
  if (!text) throw new Error('입력된 데이터가 비어 있습니다.');

  // 1) JSON
  if (text.startsWith('{') || text.startsWith('[')) {
    const parsed = JSON.parse(text);
    const arr = Array.isArray(parsed) ? parsed : parsed.records;
    if (!Array.isArray(arr) || !arr.length) {
      throw new Error('JSON에 유효한 records 배열이 없습니다.');
    }
    return {
      icao: parsed.icao || fallbackIcao,
      stationName: parsed.stationName || parsed.icao || fallbackIcao,
      count: arr.length,
      records: arr,
    };
  }

  // 2) TSV / CSV Table (from global.amo.go.kr or CSV)
  const lines = text.split(/\r?\n/).filter((l) => l.trim().length > 0);
  const firstData = lines.find((l) => !l.includes('공항명') && !l.includes('전운량'));
  if (firstData && (firstData.includes('\t') || firstData.split(',').length >= 14)) {
    const res = parseTableLines(lines, fallbackIcao);
    if (res.records.length > 0) return res;
  }

  // 3) Raw METAR / SPECI text
  const rawRes = parseRawMetarLines(text, fallbackIcao);
  if (rawRes.records.length > 0) return rawRes;

  throw new Error('인식할 수 없는 데이터 형식입니다. (웹 표 TSV, CSV, JSON, 또는 METAR 원문 지원)');
}
