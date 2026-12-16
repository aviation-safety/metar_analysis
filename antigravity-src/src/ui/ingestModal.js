import { parseIngestedData } from '../data/parser.js';

const DEMO_SQUALL_TSV = `공항명	UTC	KST	종류	관측시각 (UTC)	풍향 (˚)	풍속/G (kt)	시정 (m)	일기현상	전운량	1층운	2층운	3층운	4층운	기온 (˚C)	기압 (hPa)	강수량 (㎜)	신적설 (㎝)
사천(RKPS)	10:00	19:00	METAR	151000Z	050	5/-	10,000		2	2/050	-/-	-/-	-/-	12.0	1020.2		
사천(RKPS)	11:00	20:00	METAR	151100Z	070	8/-	9,000		5	3/040	5/080	-/-	-/-	11.0	1018.4		
사천(RKPS)	12:00	21:00	METAR	151200Z	110	12/19	6,000	BR	7	4/025	7/050	-/-	-/-	9.5	1015.8		
사천(RKPS)	12:30	21:30	SPECI	151230Z	140	16/28	2,400	-RA BR	8	5/012	8/028	-/-	-/-	8.0			
사천(RKPS)	13:00	22:00	METAR	151300Z	190	22/35	1,200	RA FG	8	6/006	8/018	-/-	-/-	6.5	1011.5	4.2	
사천(RKPS)	13:20	22:20	SPECI	151320Z	240	25/38	800	+RA FG	8	7/004	8/014	-/-	-/-	6.0			
사천(RKPS)	14:00	23:00	METAR	151400Z	280	18/29	3,200	-RA BR	7	4/010	7/035	-/-	-/-	6.5	1013.2	2.1	
사천(RKPS)	15:00	00:00	METAR	151500Z	310	11/-	7,000	BR	5	2/022	5/060	-/-	-/-	5.5	1016.4		
사천(RKPS)	16:00	01:00	METAR	151600Z	330	7/-	10,000		2	2/045	-/-	-/-	-/-	5.0	1019.0		`;

const SAMPLE_RAW_METAR = `METAR RKPS 160000Z 04008KT 9999 FEW035 SCT070 08/02 Q1026=
SPECI RKPS 160025Z 09014G24KT 4000 -RA BR BKN012 OVC030 07/05 Q1023=
METAR RKPS 160100Z 14018G30KT 1500 RA FG BKN007 OVC018 06/05 Q1019=
METAR RKPS 160200Z 25012KT 8000 FEW025 SCT060 09/03 Q1022=`;

export function initIngestModal(onDatasetLoaded, getActiveIcao) {
  const modal = document.getElementById('ingest-modal');
  const btnOpen = document.getElementById('btn-ingest');
  const btnClose = document.getElementById('btn-close-modal');
  const btnCancel = document.getElementById('btn-cancel-modal');
  const backdrop = document.getElementById('modal-backdrop');
  const dropZone = document.getElementById('drop-zone');
  const fileInput = document.getElementById('file-input');
  const textarea = document.getElementById('ingest-textarea');
  const statusEl = document.getElementById('ingest-status');
  const btnApply = document.getElementById('btn-apply-ingest');
  const btnDemo = document.getElementById('btn-load-storm-demo');
  const btnRaw = document.getElementById('btn-load-raw-sample');

  const open = () => {
    statusEl.textContent = '';
    statusEl.className = 'ingest-status';
    modal.classList.remove('hidden');
  };

  const close = () => {
    modal.classList.add('hidden');
  };

  btnOpen.addEventListener('click', open);
  btnClose.addEventListener('click', close);
  btnCancel.addEventListener('click', close);
  backdrop.addEventListener('click', close);

  btnDemo.addEventListener('click', () => {
    textarea.value = DEMO_SQUALL_TSV;
    statusEl.textContent = 'SQUALL / GUST / FOG SCENARIO READY — CLICK PARSE & INJECT';
    statusEl.className = 'ingest-status';
  });

  btnRaw.addEventListener('click', () => {
    textarea.value = SAMPLE_RAW_METAR;
    statusEl.textContent = 'RAW ICAO METAR SAMPLE READY — CLICK PARSE & INJECT';
    statusEl.className = 'ingest-status';
  });

  const readFile = (file) => {
    const reader = new FileReader();
    reader.onload = () => {
      textarea.value = String(reader.result || '');
      statusEl.textContent = `FILE LOADED: ${file.name} (${file.size} bytes)`;
      statusEl.className = 'ingest-status';
    };
    reader.readAsText(file);
  };

  fileInput.addEventListener('change', (e) => {
    const file = e.target.files?.[0];
    if (file) readFile(file);
  });

  dropZone.addEventListener('dragover', (e) => {
    e.preventDefault();
    dropZone.classList.add('dragover');
  });
  dropZone.addEventListener('dragleave', () => dropZone.classList.remove('dragover'));
  dropZone.addEventListener('drop', (e) => {
    e.preventDefault();
    dropZone.classList.remove('dragover');
    const file = e.dataTransfer?.files?.[0];
    if (file) readFile(file);
  });

  btnApply.addEventListener('click', () => {
    try {
      const payload = parseIngestedData(textarea.value, getActiveIcao());
      onDatasetLoaded(payload);
      close();
    } catch (err) {
      statusEl.textContent = `ERROR: ${err.message}`;
      statusEl.className = 'ingest-status error';
    }
  });
}
