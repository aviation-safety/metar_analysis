#!/usr/bin/env python3
"""항공기상청(global.amo.go.kr) METAR/SPECI 수집기 (표준 라이브러리만 사용).

사용법:  python3 scripts/fetch_metar.py [ICAO ...]      (기본: RKPS)
출력:    public/data/metar_<icao>.json  (오래된 → 최신 오름차순)
"""
import html, json, re, sys, urllib.request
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


def download(icao):
    req = urllib.request.Request(URL.format(icao), headers={"User-Agent": "Mozilla/5.0"})
    raw = urllib.request.urlopen(req, timeout=30).read()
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


def fetch(icao):
    p = TableParser(); p.feed(download(icao))
    raw = [c for c in p.rows if len(c) >= 18 and re.fullmatch(r"\d{6}Z", c[4])]
    if not raw: raise SystemExit(f"{icao}: 파싱 가능한 행이 없습니다 (페이지 구조 변경?)")
    seen, rows = set(), []
    for c in raw:                                  # 1) (관측시각, 종류) 중복 제거
        key = (c[4], c[3].strip().upper())
        if key in seen: continue
        seen.add(key); rows.append({"_c": c, "_obs": c[4]})
    resolve_times(rows, datetime.now(timezone.utc))
    rows.sort(key=lambda r: (r["_t"], r["_c"][3] == "SPECI"))   # 3) 오름차순
    recs, last_p = [], None
    for r in rows:
        c = r["_c"]
        d, vrb, spd, gust = parse_wind(c[5], c[6])
        layers = []
        for cell in c[10:14]:
            amt, h = split_pair(cell)
            layers.append({"amt": num(amt, int), "base": num(h, int)} if num(amt, int) is not None or num(h, int) is not None else None)
        p_hpa = num(c[15])
        filled = p_hpa is None and last_p is not None
        if p_hpa is None: p_hpa = last_p                 # 2) 기압 ffill
        else: last_p = p_hpa
        recs.append({
            "t": r["_t"].strftime("%Y-%m-%dT%H:%MZ"),
            "kst": (r["_t"] + timedelta(hours=9)).strftime("%Y-%m-%dT%H:%M"),
            "type": c[3].strip().upper(),
            "wdir": d, "vrb": vrb, "wspd": spd, "gust": gust,
            "vis": num(c[7], int),
            "wx": c[8].split(),
            "cover": num(c[9], int),
            "layers": layers,
            "temp": num(c[14]), "qnh": p_hpa, "qnhFilled": filled,
            "precip": num(c[16]), "snow": num(c[17]),
        })
    return {"icao": icao, "name": raw[0][0], "source": URL.format(icao),
            "fetchedAt": datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%MZ"), "records": recs}


def main():
    OUT.mkdir(parents=True, exist_ok=True)
    for icao in [a.upper() for a in sys.argv[1:]] or ["RKPS"]:
        data = fetch(icao)
        f = OUT / f"metar_{icao.lower()}.json"
        f.write_text(json.dumps(data, ensure_ascii=False, indent=1), encoding="utf-8")
        n = data["records"]
        print(f"{icao}: {len(n)}건 ({n[0]['t']} → {n[-1]['t']}), SPECI {sum(r['type']=='SPECI' for r in n)}건 → {f}")


if __name__ == "__main__":
    main()
