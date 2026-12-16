import {
  analyzeRunwayWinds,
  analyzeSynoptic,
  getFlightCategory,
} from '../data/analytics.js';

function oktaGlyphs(okta) {
  const filled = Math.max(0, Math.min(8, Math.round(okta)));
  return '█'.repeat(filled) + '░'.repeat(8 - filled);
}

export function renderInspector(panelEl, titleEl, kickerEl, bodyEl, state) {
  const { selectedNode, frame, records, airport } = state;
  if (!selectedNode || !frame) {
    panelEl.classList.remove('open');
    return;
  }

  panelEl.classList.add('open');

  const fltCat = getFlightCategory(frame.ceilingFt, frame.visibility);
  const rwyAnalysis = analyzeRunwayWinds(
    frame.windDir,
    frame.windSpeed,
    frame.windGust,
    airport
  );
  const syn = analyzeSynoptic(records, frame.index);

  if (selectedNode === 'wind') {
    kickerEl.textContent = 'ONTOLOGY // WIND VECTOR & RUNWAY MATRIX';
    titleEl.textContent = `${airport.icao} WIND DECOMPOSITION`;

    const recEnd = rwyAnalysis.recommended;
    const rowsHtml = rwyAnalysis.ends
      .map((e) => {
        const isRec = recEnd && e.end === recEnd.end;
        const hwLabel =
          e.headwind >= 0
            ? `<span style="color:var(--green)">+${e.headwind.toFixed(1)} HW</span>`
            : `<span style="color:var(--red)">${e.headwind.toFixed(1)} TW</span>`;
        const cwColor = e.crosswind >= 15 ? 'var(--red)' : e.crosswind >= 10 ? 'var(--amber)' : 'var(--cyan)';
        return `
          <tr class="${isRec ? 'rwy-row-rec' : ''}">
            <td><strong>${e.end}</strong> (${String(e.heading).padStart(3, '0')}°)</td>
            <td>${hwLabel}</td>
            <td style="color:${cwColor}">${e.crosswind.toFixed(1)}kt ${e.crossDir}</td>
            <td>${isRec ? '<span style="color:var(--cyan);font-weight:700">REC</span>' : '—'}</td>
          </tr>
        `;
      })
      .join('');

    const dirText = frame.windVariable
      ? 'VRB'
      : frame.windDir !== null
        ? `${String(Math.round(frame.windDir)).padStart(3, '0')}°`
        : 'CALM';
    const spdText = `${Math.round(frame.windSpeed)} kt`;
    const gustText = frame.windGust ? `${Math.round(frame.windGust)} kt` : 'NONE';

    bodyEl.innerHTML = `
      <div class="insp-card">
        <div class="insp-card-title">SURFACE WIND TELEMETRY</div>
        <div class="insp-kv-grid">
          <div class="insp-kv">
            <div class="insp-k">DIRECTION</div>
            <div class="insp-v cyan">${dirText}</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">SUSTAINED / GUST</div>
            <div class="insp-v ${frame.windGust ? 'red' : ''}">${spdText} / ${gustText}</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">RECOMMENDED RWY</div>
            <div class="insp-v green">${recEnd ? `RWY ${recEnd.end} (${recEnd.runwayId})` : 'N/A'}</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">GUST SPREAD</div>
            <div class="insp-v amber">${frame.windGust ? `+${Math.round(frame.windGust - frame.windSpeed)} kt` : '0 kt'}</div>
          </div>
        </div>
      </div>

      <div class="insp-card">
        <div class="insp-card-title">RUNWAY HEADWIND / CROSSWIND MATRIX</div>
        <table class="rwy-table">
          <thead>
            <tr>
              <th>RWY END</th>
              <th>HEAD/TAIL</th>
              <th>CROSSWIND</th>
              <th>OPT</th>
            </tr>
          </thead>
          <tbody>${rowsHtml}</tbody>
        </table>
      </div>
    `;
    return;
  }

  if (selectedNode === 'vis' || selectedNode === 'cloud') {
    kickerEl.textContent = 'ONTOLOGY // CEILING & VISIBILITY';
    titleEl.textContent = `${airport.icao} FLIGHT CATEGORY: ${fltCat.cat}`;

    const layersHtml = (frame.layers || []).length
      ? frame.layers
          .map(
            (ly, idx) => `
          <tr>
            <td>L${idx + 1}</td>
            <td>${ly.okta.toFixed(1)}/8 <span style="color:var(--cyan)">${oktaGlyphs(ly.okta)}</span></td>
            <td>${Math.round(ly.heightFt).toLocaleString()} ft</td>
            <td>${ly.okta >= 5 ? '<span style="color:var(--amber)">CEILING</span>' : 'SCATTERED'}</td>
          </tr>
        `
          )
          .join('')
      : '<tr><td colspan="4" style="color:var(--text-dim)">NO SIGNIFICANT CLOUD LAYERS (SKC/CLR)</td></tr>';

    const catClass =
      fltCat.cat === 'VFR' ? 'green' : fltCat.cat === 'MVFR' ? 'amber' : 'red';

    bodyEl.innerHTML = `
      <div class="insp-card">
        <div class="insp-card-title">FLIGHT OPERATIONS CLASSIFICATION</div>
        <div class="insp-kv-grid">
          <div class="insp-kv">
            <div class="insp-k">FLIGHT CATEGORY</div>
            <div class="insp-v ${catClass}">${fltCat.cat} · ${fltCat.label}</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">VISIBILITY</div>
            <div class="insp-v ${frame.visibility < 4800 ? 'red' : frame.visibility <= 8000 ? 'amber' : 'cyan'}">${Math.round(frame.visibility).toLocaleString()} m</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">CEILING (BKN/OVC)</div>
            <div class="insp-v ${frame.ceilingFt && frame.ceilingFt < 1000 ? 'red' : 'cyan'}">${frame.ceilingFt ? Math.round(frame.ceilingFt).toLocaleString() + ' ft' : 'UNLIMITED'}</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">PRESENT WX</div>
            <div class="insp-v ${frame.wx ? 'amber' : ''}">${frame.wx || 'NSW (NONE)'}</div>
          </div>
        </div>
        <div style="margin-top:8px;font-size:10px;color:var(--text-dim)">
          LIMITING FACTOR: <span style="color:var(--text-main)">${fltCat.reason}</span>
        </div>
      </div>

      <div class="insp-card">
        <div class="insp-card-title">CLOUD STRATA PROFILE (TOTAL: ${(frame.totalCloud ?? 0).toFixed(1)}/8)</div>
        <table class="rwy-table">
          <thead>
            <tr>
              <th>LAYER</th>
              <th>OKTA</th>
              <th>BASE (AGL)</th>
              <th>ROLE</th>
            </tr>
          </thead>
          <tbody>${layersHtml}</tbody>
        </table>
      </div>
    `;
    return;
  }

  if (selectedNode === 'baro') {
    kickerEl.textContent = 'ONTOLOGY // SYNOPTIC BARO & THERMO';
    titleEl.textContent = `${airport.icao} SYNOPTIC TENDENCY`;

    const tagsHtml = syn.tags
      .map((t) => `<span class="syn-tag ${t.level}">${t.label}</span>`)
      .join('');

    bodyEl.innerHTML = `
      <div class="insp-card">
        <div class="insp-card-title">BAROMETRIC &amp; THERMAL STATE</div>
        <div class="insp-kv-grid">
          <div class="insp-kv">
            <div class="insp-k">QNH PRESSURE</div>
            <div class="insp-v cyan">${frame.pressureHpa !== null ? frame.pressureHpa.toFixed(1) + ' hPa' : '---'}${frame.pressureInterpolated ? ' <span style="font-size:9px;color:var(--amber)">[FFILL]</span>' : ''}</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">TEMPERATURE</div>
            <div class="insp-v">${frame.tempC !== null ? frame.tempC.toFixed(1) + ' °C' : '---'}</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">ΔP (1-STEP / 3-STEP)</div>
            <div class="insp-v ${syn.dP < 0 ? 'amber' : 'green'}">${syn.dP >= 0 ? '+' : ''}${syn.dP} / ${syn.dP3h >= 0 ? '+' : ''}${syn.dP3h} hPa</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">ΔT (1-STEP)</div>
            <div class="insp-v">${syn.dT >= 0 ? '+' : ''}${syn.dT} °C</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">PRECIPITATION</div>
            <div class="insp-v ${frame.precipMm > 0 ? 'cyan' : ''}">${frame.precipMm.toFixed(1)} mm</div>
          </div>
          <div class="insp-kv">
            <div class="insp-k">NEW SNOW</div>
            <div class="insp-v">${frame.snowCm.toFixed(1)} cm</div>
          </div>
        </div>
      </div>

      <div class="insp-card">
        <div class="insp-card-title">DERIVED SYNOPTIC TAGS</div>
        <div class="tag-list">${tagsHtml}</div>
      </div>
    `;
    return;
  }

  // Default: RUNWAY OPS
  kickerEl.textContent = 'ONTOLOGY // AERODROME OPS SUMMARY';
  titleEl.textContent = `${airport.icao} · ${airport.nameKo}`;
  const rec = rwyAnalysis.recommended;
  const catClass =
    fltCat.cat === 'VFR' ? 'green' : fltCat.cat === 'MVFR' ? 'amber' : 'red';

  bodyEl.innerHTML = `
    <div class="insp-card">
      <div class="insp-card-title">AERODROME TACTICAL STATUS</div>
      <div class="insp-kv-grid">
        <div class="insp-kv">
          <div class="insp-k">FLIGHT CATEGORY</div>
          <div class="insp-v ${catClass}">${fltCat.cat}</div>
        </div>
        <div class="insp-kv">
          <div class="insp-k">ACTIVE RUNWAY</div>
          <div class="insp-v cyan">${rec ? `RWY ${rec.end}` : 'ANY'}</div>
        </div>
        <div class="insp-kv">
          <div class="insp-k">ELEVATION</div>
          <div class="insp-v">${airport.elevFt} ft MSL</div>
        </div>
        <div class="insp-kv">
          <div class="insp-k">REPORT KIND</div>
          <div class="insp-v ${frame.kind === 'SPECI' ? 'amber' : ''}">${frame.kind}</div>
        </div>
      </div>
    </div>

    <div class="insp-card">
      <div class="insp-card-title">SYNOPTIC &amp; HAZARD SIGNALS</div>
      <div class="tag-list">
        ${syn.tags.map((t) => `<span class="syn-tag ${t.level}">${t.label}</span>`).join('')}
      </div>
    </div>
  `;
}
