#!/usr/bin/env python3
"""항공기상청(global.amo.go.kr) METAR/SPECI 수집기 (표준 라이브러리만 사용).

사용법:  python3 scripts/fetch_metar.py [ICAO ...] [--since YYYY-MM-DD] [--out DIR]
출력:    public/data/metar_<icao>.json  (오래된 → 최신 오름차순)
"""
import argparse, html, json, re, sys, time, urllib.parse, urllib.request
from datetime import datetime, timedelta, timezone
from html.parser import HTMLParser
from pathlib import Path

URL = "https://global.amo.go.kr/control/metar-metreport-dep1.do?stnCd={}"
OUT = Path(__file__).resolve().parent.parent / "public" / "data"


class TableParser(HTMLParser):
    """tbody 안의 <tr> 별 <td> 텍스트를 수집."""
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.rows, self._row, self._cell, self._in_body = [], None, None, False

    def handle_starttag(self, tag, attrs):
        if tag == "tbody": self._in_body = True
        elif tag == "tr" and self._in_body: self._row = []
        elif tag == "td" and self._row is not None: self._cell = []

    def handle_endtag(self, tag):
        if tag == "td" and self._cell is not None:
            self._row.append(re.sub(r"\s+", " ", "".join(self._cell)).strip()); self._cell = None
        elif tag == "tr" and self._row is not None:
            if self._row: self.rows.append(self._row)
            self._row = None
        elif tag == "tbody": self._in_body = False

    def handle_data(self, data):
        if self._cell is not None: self._cell.append(data)


def download(icao, tm=None):
    """tm=None → 최신 24시간(GET). tm(KST) 지정 → 그 시각 직전 24시간(POST)."""
    for attempt in range(3):
        try:
            if tm is None:
                req = urllib.request.Request(URL.format(icao), headers={"User-Agent": "Mozilla/5.0"})
            else:
                body = urllib.parse.urlencode({"stnCd": icao, "tm": tm.strftime("%Y.%m.%d %H:%M")}).encode()
                req = urllib.request.Request(URL.split("?")[0], data=body, headers={"User-Agent": "Mozilla/5.0"})
            raw = urllib.request.urlopen(req, timeout=30).read()
            break
        except Exception:
            if attempt == 2: raise
            time.sleep(2 * (attempt + 1))
    for enc in ("utf-8", "euc-kr", "cp949"):
        try: return raw.decode(enc)
        except UnicodeDecodeError: pass
    return raw.decode("utf-8", "replace")


def num(s, cast=float):
    s = (s or "").replace(",", "").strip()
    if s in ("", "-", "/"): return None
    try: return cast(s)
    except ValueError: return None


def split_pair(s):
    """'5/-' → (5,None) ; '10/G22' → (10,22) ; '2/030' → (2,30)"""
    a, _, b = (s or "").partition("/")
    return a.strip(), b.strip()


def parse_wind(dir_s, spd_s):
    spd, gust = split_pair(spd_s)
    d = num(dir_s, int)
    return (d, dir_s.strip().upper() == "VRB" or d is None,
            num(spd, int), num(gust.lstrip("G"), int))


def resolve_times(rows, now):
    """관측시각 'DDHHMMZ'는 월·연이 없다. 표가 최신→과거 순이므로
    현재 시각 이하의 가장 가까운 달로 앵커링한 뒤, 일(日)이 증가하면 이전 달로 이동."""
    out, y, m, prev_day = [], now.year, now.month, None
    for r in rows:
        dd = int(r["_obs"][:2])
        if prev_day is None:
            cand = datetime(y, m, dd, int(r["_obs"][2:4]), int(r["_obs"][4:6]), tzinfo=timezone.utc) if dd <= 31 else None
            if cand and cand > now + timedelta(hours=2):  # 월초 직후 전월 보고서
                m -= 1
                if m == 0: y, m = y - 1, 12
        elif dd > prev_day:
            m -= 1
            if m == 0: y, m = y - 1, 12
        prev_day = dd
        r["_t"] = datetime(y, m, dd, int(r["_obs"][2:4]), int(r["_obs"][4:6]), tzinfo=timezone.utc)
    return rows


def fetch(icao, tm=None):
    """한 번의 조회(24h) → 기록 리스트. qnh 는 원본(결측=None)."""
    p = TableParser(); p.feed(download(icao, tm))
    raw = [c for c in p.rows if len(c) >= 18 and re.fullmatch(r"\d{6}Z", c[4])]
    if not raw: return None, []
    seen, rows = set(), []
    for c in raw:                                  # 1) (관측시각, 종류) 중복 제거
        key = (c[4], c[3].strip().upper())
        if key in seen: continue
        seen.add(key); rows.append({"_c": c, "_obs": c[4]})
    anchor = datetime.now(timezone.utc) if tm is None else (tm - timedelta(hours=9)).replace(tzinfo=timezone.utc)
    resolve_times(rows, anchor)
    recs = []
    for r in rows:
        c = r["_c"]
        d, vrb, spd, gust = parse_wind(c[5], c[6])
        layers = []
        for cell in c[10:14]:
            amt, h = split_pair(cell)
            layers.append({"amt": num(amt, int), "base": num(h, int)} if num(amt, int) is not None or num(h, int) is not None else None)
        recs.append({
            "t": r["_t"].strftime("%Y-%m-%dT%H:%MZ"),
            "kst": (r["_t"] + timedelta(hours=9)).strftime("%Y-%m-%dT%H:%M"),
            "type": c[3].strip().upper(),
            "wdir": d, "vrb": vrb, "wspd": spd, "gust": gust,
            "vis": num(c[7], int),
            "wx": c[8].split(),
            "cover": num(c[9], int),
            "layers": layers,
            "temp": num(c[14]), "qnh": num(c[15]), "qnhFilled": False,
            "precip": num(c[16]), "snow": num(c[17]),
        })
    return raw[0][0], recs


def merge(old, new):
    """(t,type) 기준 병합(새 값 우선) → 오름차순 → SPECI 기압 ffill."""
    by = {}
    for r in old + new:
        r = dict(r)
        if r.get("qnhFilled"): r["qnh"] = None          # 이전 ffill 값은 원본으로 되돌린 뒤 다시 채움
        by[(r["t"], r["type"])] = r
    recs = sorted(by.values(), key=lambda r: (r["t"], r["type"] == "SPECI"))
    last = None
    for r in recs:
        r["qnhFilled"] = False
        if r["qnh"] is None and last is not None: r["qnh"], r["qnhFilled"] = last, True
        elif r["qnh"] is not None: last = r["qnh"]
    return recs


def main():
    ap = argparse.ArgumentParser(description="항공기상청 METAR/SPECI 수집 (기존 JSON 에 병합)")
    ap.add_argument("icao", nargs="*", default=["RKPS"])
    ap.add_argument("--since", help="이 날짜(KST, YYYY-MM-DD)부터 현재까지 24시간 단위로 거슬러 올라가며 백필")
    ap.add_argument("--out", action="append", help="출력 디렉터리(여러 번 지정 가능). 기본: public/data")
    a = ap.parse_args()
    outs = [Path(o) for o in a.out] if a.out else [OUT]
    now_kst = datetime.now(timezone.utc).replace(tzinfo=None) + timedelta(hours=9)
    tms = [None]
    if a.since:
        t, lim = now_kst.replace(minute=0, second=0, microsecond=0), datetime.strptime(a.since, "%Y-%m-%d")
        while t > lim:
            t -= timedelta(hours=24); tms.append(t)
    for icao in [x.upper() for x in a.icao]:
        old, name = [], icao
        for o in outs:
            f = o / f"metar_{icao.lower()}.json"
            if f.exists():
                j = json.loads(f.read_text(encoding="utf-8")); old = j["records"] + old; name = j.get("name", name)
        got = []
        for tm in tms:
            n, recs = fetch(icao, tm)
            if n: name = n
            got += recs
            if len(tms) > 1: time.sleep(0.4)
        recs = merge(old, got)
        if not recs: raise SystemExit(f"{icao}: 수집된 기록이 없습니다 (페이지 구조 변경?)")
        if old and recs == merge(old, []) and all((o / f"metar_{icao.lower()}.json").exists() for o in outs):
            print(f"{icao}: 새 관측 없음 (총 {len(recs)}건, 최신 {recs[-1]['kst']} KST) — 파일 변경 없음"); continue
        data = {"icao": icao, "name": name, "source": URL.format(icao),
                "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "records": recs}
        for o in outs:
            o.mkdir(parents=True, exist_ok=True)
            f = o / f"metar_{icao.lower()}.json"
            f.write_text(json.dumps(data, ensure_ascii=False, separators=(",", ":")), encoding="utf-8")
        print(f"{icao}: 신규 {len(got)}건 조회 → 총 {len(recs)}건 ({recs[0]['kst']} → {recs[-1]['kst']} KST), SPECI {sum(r['type']=='SPECI' for r in recs)}건")


if __name__ == "__main__":
    main()
