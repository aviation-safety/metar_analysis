/**
 * Airport runway geometry & station metadata for Tactical HUD & 3D Views.
 * Headings are magnetic/runway-aligned degrees true for display accuracy.
 */
export const AIRPORTS = {
  RKPS: {
    icao: 'RKPS',
    nameKo: '사천공항',
    nameEn: 'SACHEON AB',
    elevFt: 25,
    lat: 35.0886,
    lon: 128.0703,
    runways: [
      { id: '06L/24R', endA: '06L', hdgA: 55, endB: '24R', hdgB: 235, lengthM: 2743, widthM: 45, offsetM: -95 },
      { id: '06R/24L', endA: '06R', hdgA: 55, endB: '24L', hdgB: 235, lengthM: 2743, widthM: 45, offsetM: 95 },
    ],
  },
  RKSI: {
    icao: 'RKSI',
    nameKo: '인천국제공항',
    nameEn: 'INCHEON INTL',
    elevFt: 23,
    lat: 37.4691,
    lon: 126.4505,
    runways: [
      { id: '15L/33R', endA: '15L', hdgA: 152, endB: '33R', hdgB: 332, lengthM: 3750, widthM: 60, offsetM: -260 },
      { id: '15R/33L', endA: '15R', hdgA: 152, endB: '33L', hdgB: 332, lengthM: 3750, widthM: 60, offsetM: -110 },
      { id: '16L/34R', endA: '16L', hdgA: 160, endB: '34R', hdgB: 340, lengthM: 4000, widthM: 60, offsetM: 130 },
      { id: '16R/34L', endA: '16R', hdgA: 160, endB: '34L', hdgB: 340, lengthM: 3750, widthM: 60, offsetM: 280 },
    ],
  },
  RKPC: {
    icao: 'RKPC',
    nameKo: '제주국제공항',
    nameEn: 'JEJU INTL',
    elevFt: 118,
    lat: 33.5113,
    lon: 126.4930,
    runways: [
      { id: '07/25', endA: '07', hdgA: 68, endB: '25', hdgB: 248, lengthM: 3180, widthM: 45, offsetM: 0 },
      { id: '13/31', endA: '13', hdgA: 130, endB: '31', hdgB: 310, lengthM: 1900, widthM: 45, offsetM: 150 },
    ],
  },
  RKSS: {
    icao: 'RKSS',
    nameKo: '김포국제공항',
    nameEn: 'GIMPO INTL',
    elevFt: 59,
    lat: 37.5583,
    lon: 126.7906,
    runways: [
      { id: '14L/32R', endA: '14L', hdgA: 143, endB: '32R', hdgB: 323, lengthM: 3600, widthM: 45, offsetM: -90 },
      { id: '14R/32L', endA: '14R', hdgA: 143, endB: '32L', hdgB: 323, lengthM: 3200, widthM: 60, offsetM: 90 },
    ],
  },
};

export function getAirportConfig(icao) {
  const code = (icao || 'RKPS').toUpperCase();
  if (AIRPORTS[code]) return AIRPORTS[code];
  return {
    icao: code,
    nameKo: code,
    nameEn: `${code} AERODROME`,
    elevFt: 50,
    lat: 36.5,
    lon: 127.5,
    runways: [
      { id: '09/27', endA: '09', hdgA: 90, endB: '27', hdgB: 270, lengthM: 2800, widthM: 45, offsetM: 0 },
    ],
  };
}
