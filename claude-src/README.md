# METAR // TACTICAL

항공기상청 METAR/SPECI 전술 HUD + 타임랩스 (Vite + Three.js).

    python3 scripts/fetch_metar.py RKPS [RKSI RKPC RKSS ...]   # public/data/metar_<icao>.json 생성
    npm install && npm run dev                                 # 개발 서버
    node --test test/                                          # 파서/계산 테스트

단축키: `1-4` 모드, `Space` 재생, `←/→` 관측 단위 이동, `[ ]` 이전/다음 이벤트, `Esc` 닫기
