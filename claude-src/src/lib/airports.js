// 활주로 방위는 RKPS(055°)·RKSI(15/33, 16/34)는 요구사항 기준, 그 외는 공개 활주로 번호 기준의 근사치(표시용).
// strip = 평행/교차 활주로 1본. off = 공항 중심에서 활주로 축 직각 방향 오프셋(m, 표시용).
const S = (a, b, hdg, len, off = 0) => ({ a, b, hdg, len, off });
export const AIRPORTS = {
  RKPS: { name: 'SACHEON', kr: '사천', lat: 35.0886, lon: 128.0704, strips: [S('06L', '24R', 55, 2700, -120), S('06R', '24L', 55, 2700, 120)] },
  RKSI: { name: 'INCHEON', kr: '인천', lat: 37.4691, lon: 126.4505, strips: [S('15', '33', 150, 3750, -260), S('16', '34', 160, 3750, 260)] },
  RKPC: { name: 'JEJU', kr: '제주', lat: 33.5113, lon: 126.4930, strips: [S('07', '25', 70, 3180, 0), S('13', '31', 130, 1900, 0)] },
  RKSS: { name: 'GIMPO', kr: '김포', lat: 37.5583, lon: 126.7906, strips: [S('14L', '32R', 140, 3200, -180), S('14R', '32L', 140, 3600, 180)] },
  RKPK: { name: 'GIMHAE', kr: '김해', lat: 35.1795, lon: 128.9382, strips: [S('18L', '36R', 180, 2743, -200), S('18R', '36L', 180, 3200, 200)] },
};

export function airportInfo(icao) {
  if (AIRPORTS[icao]) return { icao, ...AIRPORTS[icao] };
  return { icao, name: icao, kr: icao, lat: 36, lon: 127.5, strips: [S('09', '27', 90, 3000, 0)] };
}

/** 활주로 끝(end) 목록: [{id, hdg, strip}] */
export function runwayEnds(ap) {
  const out = [];
  for (const s of ap.strips) {
    out.push({ id: s.a, hdg: s.hdg % 360, strip: s });
    out.push({ id: s.b, hdg: (s.hdg + 180) % 360, strip: s });
  }
  return out;
}
