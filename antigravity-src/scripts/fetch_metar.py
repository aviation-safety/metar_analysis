#!/usr/bin/env python3
"""Fetch and parse METAR/SPECI observation tables from global.amo.go.kr."""

from __future__ import annotations

import argparse
import datetime as dt
import json
import re
import sys
import urllib.error
import urllib.request
from pathlib import Path
from typing import Any

from bs4 import BeautifulSoup

BASE_URL = "https://global.amo.go.kr/control/metar-metreport-dep1.do?stnCd={icao}"
KST = dt.timezone(dt.timedelta(hours=9))
UTC = dt.timezone.utc

HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
        "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120.0.0.0 Safari/537.36"
    ),
    "Referer": "https://global.amo.go.kr/",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "ko-KR,ko;q=0.9,en-US;q=0.8,en;q=0.7",
}


def fetch_html(icao: str, timeout: int = 20) -> str:
    url = BASE_URL.format(icao=icao.upper())
    req = urllib.request.Request(url, headers=HEADERS)
    with urllib.request.urlopen(req, timeout=timeout) as resp:
        raw = resp.read()
    for enc in ("utf-8", "cp949", "euc-kr"):
        try:
            text = raw.decode(enc)
            if "공항명" in text or "METAR" in text or "SPECI" in text or "<table" in text:
                return text
        except UnicodeDecodeError:
            continue
    return raw.decode("utf-8", errors="replace")


def parse_float(val: str) -> float | None:
    s = val.strip().replace(",", "")
    if not s or s in {"-", "-/-", "///", "null", "N/A"}:
        return None
    try:
        return float(s)
    except ValueError:
        return None


def parse_int(val: str) -> int | None:
    s = val.strip().replace(",", "")
    if not s or s in {"-", "-/-", "///", "null", "N/A"}:
        return None
    try:
        return int(float(s))
    except ValueError:
        return None


def parse_wind_dir(val: str) -> tuple[int | None, bool, str]:
    s = val.strip().upper()
    if not s or s in {"-", "///"}:
        return None, False, s
    if s == "VRB":
        return None, True, "VRB"
    m = re.match(r"^(\d{1,3})", s)
    if m:
        return int(m.group(1)) % 360, False, s
    return None, False, s


def parse_wind_speed(val: str) -> tuple[int | None, int | None, str]:
    s = val.strip().upper()
    if not s or s in {"-", "-/-", "///"}:
        return None, None, s
    # Supports "5/-", "12/22", "12G22", "12"
    m = re.match(r"^(\d+)(?:[/G](\d+|-))?$", s)
    if m:
        spd = int(m.group(1))
        gust_raw = m.group(2)
        gust = int(gust_raw) if gust_raw and gust_raw.isdigit() else None
        return spd, gust, s
    return None, None, s


def parse_cloud_layer(val: str) -> dict[str, Any] | None:
    s = val.strip().upper()
    if not s or s in {"-", "-/-", "///"}:
        return None
    m = re.match(r"^(\d)/(\d{1,3})$", s)
    if m:
        okta = int(m.group(1))
        height_ft = int(m.group(2)) * 100
        return {"okta": okta, "heightFt": height_ft, "raw": s}
    # Also support ICAO style like FEW030, SCT050, BKN070, OVC080
    m2 = re.match(r"^(FEW|SCT|BKN|OVC|VV)(\d{3})", s)
    if m2:
        code_map = {"FEW": 2, "SCT": 4, "BKN": 6, "OVC": 8, "VV": 8}
        return {"okta": code_map[m2.group(1)], "heightFt": int(m2.group(2)) * 100, "raw": s}
    return None


def resolve_obs_datetime(obs_time: str, utc_hm: str, ref_utc: dt.datetime) -> dt.datetime | None:
    m = re.match(r"^(\d{2})(\d{2})(\d{2})Z?$", obs_time.strip().upper())
    if m:
        dd, hh, mm = int(m.group(1)), int(m.group(2)), int(m.group(3))
        for back in range(0, 35):
            cand_date = (ref_utc - dt.timedelta(days=back)).date()
            if cand_date.day == dd:
                try:
                    return dt.datetime(cand_date.year, cand_date.month, dd, hh, mm, tzinfo=UTC)
                except ValueError:
                    continue
    m_hm = re.match(r"^(\d{2}):(\d{2})$", utc_hm.strip())
    if m_hm:
        hh, mm = int(m_hm.group(1)), int(m_hm.group(2))
        cand = dt.datetime(ref_utc.year, ref_utc.month, ref_utc.day, hh, mm, tzinfo=UTC)
        if cand > ref_utc + dt.timedelta(hours=2):
            cand -= dt.timedelta(days=1)
        return cand
    return None


def parse_metar_html(html: str, icao: str) -> dict[str, Any]:
    soup = BeautifulSoup(html, "html.parser")

    # Query timestamp from hidden input id="tm" (e.g. "2026.12.16 09:00")
    ref_kst = dt.datetime.now(KST)
    tm_input = soup.find("input", {"id": "tm"}) or soup.find("input", {"name": "tm"})
    if tm_input and tm_input.get("value"):
        raw_tm = tm_input["value"].strip()
        for fmt in ("%Y.%m.%d %H:%M", "%Y-%m-%d %H:%M"):
            try:
                ref_kst = dt.datetime.strptime(raw_tm, fmt).replace(tzinfo=KST)
                break
            except ValueError:
                pass
    ref_utc = ref_kst.astimezone(UTC)

    table = soup.find("table")
    if not table:
        raise RuntimeError(f"No observation table found in HTML for {icao}")

    dedup: dict[tuple[str, str], dict[str, Any]] = {}
    station_label = icao.upper()

    for tr in table.find_all("tr"):
        tds = tr.find_all("td")
        if not tds or len(tds) < 17:
            continue
        cells = [td.get_text(" ", strip=True) for td in tds]
        station, utc_hm, kst_hm, kind, obs_time = cells[0], cells[1], cells[2], cells[3], cells[4]
        if not obs_time or not kind:
            continue

        station_label = station or station_label
        wind_dir, wind_var, wind_dir_raw = parse_wind_dir(cells[5])
        wind_spd, wind_gust, wind_raw = parse_wind_speed(cells[6])
        vis = parse_int(cells[7])
        wx = cells[8].strip()
        total_cloud = parse_int(cells[9])

        layers: list[dict[str, Any]] = []
        for idx in range(10, 14):
            layer = parse_cloud_layer(cells[idx])
            if layer:
                layers.append(layer)

        ceiling_candidates = [ly["heightFt"] for ly in layers if ly["okta"] >= 5]
        ceiling_ft = min(ceiling_candidates) if ceiling_candidates else None

        temp_c = parse_float(cells[14])
        pressure_hpa = parse_float(cells[15])
        precip_raw = cells[16].strip()
        snow_raw = cells[17].strip() if len(cells) > 17 else ""
        precip_mm = parse_float(precip_raw) or 0.0
        snow_cm = parse_float(snow_raw) or 0.0

        obs_dt_utc = resolve_obs_datetime(obs_time, utc_hm, ref_utc)
        if obs_dt_utc is None:
            continue
        obs_dt_kst = obs_dt_utc.astimezone(KST)

        record = {
            "station": station,
            "utc": utc_hm,
            "kst": kst_hm,
            "kind": kind.upper(),
            "obsTime": obs_time.upper(),
            "isoUtc": obs_dt_utc.isoformat().replace("+00:00", "Z"),
            "isoKst": obs_dt_kst.isoformat(),
            "windDir": wind_dir,
            "windDirRaw": wind_dir_raw,
            "windVariable": wind_var,
            "windSpeed": wind_spd if wind_spd is not None else 0,
            "windGust": wind_gust,
            "windRaw": wind_raw,
            "visibility": vis if vis is not None else 10000,
            "wx": wx,
            "totalCloud": total_cloud,
            "layers": layers,
            "ceilingFt": ceiling_ft,
            "tempC": temp_c,
            "pressureHpa": pressure_hpa,
            "pressureInterpolated": False,
            "precipMm": precip_mm,
            "precipRaw": precip_raw,
            "snowCm": snow_cm,
            "snowRaw": snow_raw,
        }

        key = (record["obsTime"], record["kind"])
        if key not in dedup:
            dedup[key] = record
        else:
            # Prefer row with richer weather phenomena or non-null pressure
            prev = dedup[key]
            if len(record["wx"]) > len(prev["wx"]) or (
                prev["pressureHpa"] is None and record["pressureHpa"] is not None
            ):
                dedup[key] = record

    kind_priority = {"METAR": 0, "METARCOR": 1, "METARSCIAL": 2, "SPECI": 3}
    records = sorted(
        dedup.values(),
        key=lambda r: (r["isoUtc"], kind_priority.get(r["kind"], 9), r["kind"]),
    )

    # Forward-fill pressure (chronological order: oldest -> newest), especially for SPECI
    last_p: float | None = None
    for r in records:
        if r["pressureHpa"] is not None:
            last_p = r["pressureHpa"]
        elif last_p is not None:
            r["pressureHpa"] = last_p
            r["pressureInterpolated"] = True

    # Backfill leading records if oldest record was SPECI without pressure
    next_p: float | None = None
    for r in reversed(records):
        if r["pressureHpa"] is not None and not r["pressureInterpolated"]:
            next_p = r["pressureHpa"]
        elif r["pressureHpa"] is None and next_p is not None:
            r["pressureHpa"] = next_p
            r["pressureInterpolated"] = True

    return {
        "icao": icao.upper(),
        "stationName": station_label,
        "fetchedAtKst": ref_kst.isoformat(),
        "count": len(records),
        "records": records,
    }


def main() -> int:
    parser = argparse.ArgumentParser(description="Fetch AMO METAR/SPECI table to JSON")
    parser.add_argument("icao", nargs="?", default="RKPS", help="Airport ICAO code (default: RKPS)")
    parser.add_argument("-o", "--output", help="Output JSON path (default: public/data/metar_<icao>.json)")
    args = parser.parse_args()

    icao = args.icao.strip().upper()
    out_path = Path(args.output) if args.output else Path("public") / "data" / f"metar_{icao.lower()}.json"

    try:
        html = fetch_html(icao)
        payload = parse_metar_html(html, icao)
    except urllib.error.URLError as exc:
        print(f"[ERROR] Failed to fetch {icao}: {exc}", file=sys.stderr)
        return 1
    except Exception as exc:
        print(f"[ERROR] Failed to parse {icao}: {exc}", file=sys.stderr)
        return 1

    out_path.parent.mkdir(parents=True, exist_ok=True)
    out_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    print(f"[OK] {icao}: saved {payload['count']} deduplicated records (oldest->newest) to {out_path}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
