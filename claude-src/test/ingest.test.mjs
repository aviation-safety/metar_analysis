import test from 'node:test';
import assert from 'node:assert/strict';
import { parseAny, assignDates } from '../src/lib/ingest.js';
import { prepareRecords, sampleAt, flightCategory, runwayWinds, detectPins, sunPos } from '../src/lib/weather.js';
import { airportInfo } from '../src/lib/airports.js';

const ANCHOR = new Date(Date.UTC(2026, 11, 16, 3, 0));
test('TSV 웹 표', () => {
  const tsv = ['사천(RKPS)\t00:00\t09:00\tMETAR\t160000Z\t040\t5/-\t10,000\t  \t8\t2/030\t8/060\t-/-\t-/-\t7.0\t1027.5\t\t',
    '사천(RKPS)\t23:00\t08:00\tSPECI\t152300Z\t050\t12/G25\t3,000\t-RA BR\t8\t2/030\t8/060\t-/-\t-/-\t6.0\t\t\t'].join('\n');
  const r = parseAny(tsv, { anchor: ANCHOR });
  assert.equal(r.format, 'TSV (웹 표)'); assert.equal(r.icao, 'RKPS'); assert.equal(r.records.length, 2);
  assert.equal(r.records[0].ms, Date.UTC(2026, 11, 16)); assert.equal(r.records[1].ms, Date.UTC(2026, 11, 15, 23));
  assert.equal(r.records[1].gust, 25); assert.deepEqual(r.records[1].wx, ['-RA', 'BR']); assert.equal(r.records[1].type, 'SPECI');
  const p = prepareRecords(r.records); assert.equal(p[0].ms < p[1].ms, true); assert.equal(p[0].qnh, 1027.5); // ffill(맨 앞은 뒤 값으로)
});
test('CSV 따옴표/천단위', () => {
  const r = parseAny('RKSI,00:00,09:00,METAR,010000Z,320,"12/G20","10,000",,3,1/040,-/-,-/-,-/-,2.0,1020.0,,', { anchor: ANCHOR });
  assert.equal(r.records[0].vis, 10000); assert.equal(r.records[0].gust, 20); assert.equal(r.records[0].ms, Date.UTC(2026, 11, 1));
});
test('METAR 원문', () => {
  const r = parseAny('METAR RKPS 160000Z 04005KT 9999 FEW030 BKN060 07/03 Q1027 NOSIG=\nSPECI RKPS 151225Z VRB03KT 4000 -RA BR OVC010 08/07 A3039=', { anchor: ANCHOR });
  assert.equal(r.records.length, 2); assert.equal(r.records[0].layers[1].amt, 6);
  assert.equal(r.records[1].vrb, true); assert.equal(r.records[1].vis, 4000); assert.equal(r.records[1].qnh, 1029.1); 
});
test('월 경계 복원', () => {
  const it = [{ obs: '010100Z' }, { obs: '312300Z' }, { obs: '312200Z' }];
  assignDates(it, new Date(Date.UTC(2026, 0, 1, 2)));
  assert.equal(it[1].ms, Date.UTC(2025, 11, 31, 23));
});
test('보간 · 등급 · 활주로 · 핀 · 태양', () => {
  const recs = prepareRecords([
    { t: '2026-12-15T00:00Z', type: 'METAR', wdir: 350, wspd: 10, vis: 10000, wx: [], layers: [{ amt: 2, base: 30 }], temp: 5, qnh: 1020 },
    { t: '2026-12-15T01:00Z', type: 'METAR', wdir: 10, wspd: 20, gust: 30, vis: 2000, wx: ['-RA', 'BR'], layers: [{ amt: 8, base: 8 }], temp: 6, qnh: 1018 }]);
  const W = sampleAt(recs, recs[0].ms + 1800e3);
  assert.ok(Math.abs(W.wdir - 0) < 1e-6 || Math.abs(W.wdir - 360) < 1e-6); assert.equal(W.wspd, 15);
  assert.equal(flightCategory(2000, 800).name, 'IFR'); assert.equal(flightCategory(10000, null).name, 'VFR'); assert.equal(flightCategory(5000, 2000).name, 'MVFR');
  const rw = runwayWinds(airportInfo('RKPS'), 55, 20, 20).find((e) => e.id === '06L'); assert.ok(Math.abs(rw.hw - 20) < 1e-6 && Math.abs(rw.xw) < 1e-6);
  assert.ok(detectPins(recs).some((p) => p.kind === 'GUST') && detectPins(recs).some((p) => p.kind === 'PRECIP'));
  const noon = sunPos(Date.UTC(2026, 5, 21, 3), 35, 128); assert.ok(noon.el > 70, 'summer noon el=' + noon.el);
  const dec = sunPos(Date.UTC(2026, 11, 15, 3, 20), 35.09, 128.07); assert.ok(dec.el > 25 && dec.el < 35 && Math.abs(dec.az - 180) < 10, JSON.stringify(dec));
});
