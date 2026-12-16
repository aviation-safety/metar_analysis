# metar_analysis — METAR Tactical Weather Visualizer

항공기상청 METAR/SPECI 전술 HUD + 타임랩스 시각화. 두 가지 구현 버전을 인트로 페이지에서 선택합니다.

| 경로 | 설명 |
|---|---|
| `/` | 인트로 (버전 선택) |
| `/claude/` | Claude 버전 (빌드 결과) · 소스: `claude-src/` |
| `/antigravity/` | Antigravity(Gemini) 버전 (빌드 결과) · 소스: `antigravity-src/` |

## 재빌드
```
cd claude-src && npm install && npx vite build --outDir ../claude --emptyOutDir
cd antigravity-src && npm install && npx vite build --outDir ../antigravity --emptyOutDir
```
## 데이터 갱신
`python3 claude-src/scripts/fetch_metar.py RKPS RKSI RKPC RKSS` → `claude-src/public/data/` 생성 후 재빌드
(antigravity 쪽은 `antigravity-src/public/data/` 로 복사 후 재빌드)
