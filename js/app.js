/* UI wiring: parameter form, run loop, result panels. */
(function () {
  'use strict';
  const C = window.CSTR, fmt = C.fmt, $ = (id) => document.getElementById(id);

  const TYPES = Object.entries(C.IMPELLERS).map(([k, v]) => [k, v.label]);
  const NUMERIC_SELECTS = ['res', 'impCount', 'outletCount', 'draftTube', 'draftTube2', 'ringOn'];
  // heights that sit at the liquid level follow it when the liquid height changes
  const LEVEL_LINKED = ['baffleTop', 'out1H', 'out2H', 'dtTop', 'dt2Top'];
  const GROUPS = [
    ['Tank', [
      ['tankD', 'Diameter T', 'm', 0.1, 20, 0.05],
      ['tankH', 'Liquid height H', 'm', 0.1, 40, 0.05],
      ['bottomType', 'Bottom', 'select', [['flat', 'Flat bottom'], ['cone', 'Cone bottom']]],
      ['coneAngle', 'Cone angle from horizontal', '°', 10, 80, 1],
      ['coneOutD', 'Cone bottom opening', 'm', 0.01, 10, 0.01],
    ], 'tank'],
    ['Baffles', [
      ['baffleN', 'Count', '', 0, 8, 1],
      ['baffleW', 'Width', '% T', 2, 20, 0.5],
      ['baffleGap', 'Wall gap', '% T', 0, 5, 0.5],
      ['baffleBot', 'Bottom height', 'm', 0, 40, 0.01],
      ['baffleTop', 'Top height', 'm', 0, 40, 0.01],
    ], 'baffles'],
    ['Draft tube', [
      ['draftTube', 'Draft tube', 'select', [[0, 'None'], [1, 'Draft tube around the shaft']]],
      ['dtD', 'Diameter', 'm', 0.02, 20, 0.01],
      ['dtBot', 'Bottom height', 'm', 0, 40, 0.01],
      ['dtTop', 'Top height', 'm', 0, 40, 0.01],
    ], 'tube'],
    ['Second draft tube', [
      ['draftTube2', 'Second draft tube', 'select', [[0, 'None'], [1, 'Second draft tube, concentric']]],
      ['dt2D', 'Diameter', 'm', 0.02, 20, 0.01],
      ['dt2Bot', 'Bottom height', 'm', 0, 40, 0.01],
      ['dt2Top', 'Top height', 'm', 0, 40, 0.01],
    ], 'tube2'],
    ['Deflector ring', [
      ['ringOn', 'Deflector ring', 'select', [[0, 'None'], [1, 'Bevelled ring on the tank wall']]],
      ['ringH', 'Underside height', 'm', 0, 40, 0.01],
      ['ringW', 'Width from wall', 'm', 0.01, 10, 0.01],
      ['ringAngle', 'Top slope', '°', 0, 75, 1],
    ], 'ring'],
    ['Agitator', [
      ['impCount', 'Impellers on shaft', 'select', [[0, 'No agitator'], [1, 'Single impeller'], [2, 'Dual impellers']]],
      ['speedMode', 'Speed setting', 'select', [['rpm', 'Shaft speed in rpm'], ['njs', 'Ratio to just-suspended speed (N/Njs)']]],
      ['rpm', 'Shaft speed', 'rpm', 1, 3000, 1],
      ['njsRatio', 'N / Njs', '× Njs', 0.1, 10, 0.05],
    ], 'agitator'],
    ['Impeller', [
      ['impType', 'Type', 'select', TYPES],
      ['impD', 'Diameter D', 'm', 0.02, 18, 0.01],
      ['impC', 'Off-bottom clearance', 'm', 0.01, 40, 0.01],
      ['impBlades', 'Blades', '', 1, 12, 1],
      ['impWD', 'Blade width', '× D', 0.05, 0.5, 0.01],
      ['impAngle', 'Blade angle', '°', 10, 90, 1],
      ['impDir', 'Pumping', 'select', [['down', 'Down'], ['up', 'Up']]],
    ], 'lower'],
    ['Upper impeller', [
      ['imp2Type', 'Type', 'select', TYPES],
      ['imp2D', 'Diameter', 'm', 0.02, 18, 0.01],
      ['imp2C', 'Height above bottom', 'm', 0.01, 40, 0.01],
      ['imp2Blades', 'Blades', '', 1, 12, 1],
      ['imp2WD', 'Blade width', '× D', 0.05, 0.5, 0.01],
      ['imp2Angle', 'Blade angle', '°', 10, 90, 1],
      ['imp2Dir', 'Pumping', 'select', [['down', 'Down'], ['up', 'Up']]],
    ], 'upper'],
    ['Fluid', [
      ['mu', 'Viscosity', 'mPa·s', 0.1, 1e6, 0.1],
      ['rho', 'Density', 'kg/m³', 500, 3000, 10],
    ]],
    ['Through-flow', [
      ['flow', 'Flow rate', 'm³/h', 0, 1e5, 0.1],
      ['inletPos', 'Feed radius', '× R', 0, 1, 0.05],
      ['outletCount', 'Discharge points', 'select', [[1, 'One side outlet'], [2, 'Two side outlets']]],
      ['out1Loc', 'Outlet 1 at', 'select', [['side', 'Side wall'], ['cone', 'Cone bottom']]],
      ['out1H', 'Outlet 1 height', 'm', 0, 40, 0.01],
      ['out2Loc', 'Outlet 2 at', 'select', [['side', 'Side wall'], ['cone', 'Cone bottom']]],
      ['out2H', 'Outlet 2 height', 'm', 0, 40, 0.01],
      ['out1Frac', 'Outlet 1 share of flow', '%', 1, 99, 1],
    ], 'flow'],
    ['Solids (inferred settling)', [
      ['psdMode', 'Particle sizes', 'select', [['single', 'Single size'], ['dist', 'Size distribution (up to 5 sizes)']]],
      ['dp', 'Particle size', 'µm', 1, 20000, 1],
      ...[1, 2, 3, 4, 5].flatMap((k) => [['psd' + k + 'd', 'Size ' + k, 'µm', 0, 20000, 1], ['psd' + k + 'w', 'Size ' + k + ' share', '%', 0, 100, 1]]),
      ['rhoS', 'Particle density', 'kg/m³', 500, 20000, 10],
      ['wt', 'Feed solids', 'wt %', 0, 60, 0.5],
      ['repose', 'Angle of repose', '°', 10, 60, 1],
    ], 'solids'],
    ['Numerics', [
      ['res', 'Grid', 'select', [[28, 'Fast (28 radial cells)'], [40, 'Standard (40)'], [56, 'Fine (56, slow)']]],
    ]],
  ];
  const FIELDS = [];

  function buildForm() {
    const host = $('fields');
    for (const [title, fields, key] of GROUPS) {
      const fs = document.createElement('fieldset');
      if (key) fs.id = 'fs_' + key;
      fs.innerHTML = `<legend>${title}</legend>`;
      for (const f of fields) {
        const [id, label, unit] = f, isSel = unit === 'select';
        const d = document.createElement('div');
        d.className = 'fld' + (isSel ? ' wide' : '');
        d.innerHTML = `<label for="p_${id}">${label}</label><div class="ctl">` + (isSel
          ? `<select id="p_${id}">${f[3].map(([v, t]) => `<option value="${v}">${t}</option>`).join('')}</select>`
          : `<input id="p_${id}" type="number" inputmode="decimal" min="${f[3]}" max="${f[4]}" step="${f[5]}">${unit ? `<span class="unit">${unit}</span>` : ''}`) + '</div>';
        fs.appendChild(d);
        FIELDS.push({ id, isSel, min: f[3], max: f[4], label });
      }
      host.appendChild(fs);
    }
    const addHint = (fs, id, text) => { const h = document.createElement('p'); h.className = 'hint'; h.id = id; h.textContent = text; $(fs).appendChild(h); };
    addHint('fs_flow', 'outHint', '');
    addHint('fs_baffles', 'bafHint', 'Heights from the tank floor. A top at the liquid level gives full-height baffles.');
    addHint('fs_agitator', 'speedHint', '');
    addHint('fs_solids', 'psdHint', 'Shares are mass % of the feed solids and are scaled to total 100%. A size with a zero share is left out.');
    addHint('fs_tank', 'coneHint', 'The cone runs from its bottom opening up to the tank wall at this angle. All heights are measured from the bottom of the cone.');
    addHint('fs_tube2', 'tube2Hint', 'A second tube around the same axis, for example a stilling well outside a draft tube. Its diameter must differ from the first tube\'s.');
    addHint('fs_ring', 'ringHint', 'A solid ring on the tank wall. Its flat underside turns the upward wall flow inward. Its top slopes down toward the centre, and solids slide off it when the slope is steeper than their angle of repose.');
    addHint('fs_tube', 'tubeHint', 'A thin tube around the shaft, open at the bottom. Set its top at the liquid level to make a stilling well, or lower to leave a gap for the flow to turn.');
  }
  let prevH = null;
  function setForm(p) { for (const f of FIELDS) $('p_' + f.id).value = p[f.id]; prevH = +p.tankH; syncAngle(); syncDual(); syncOutlets(); syncTube(); syncTube2(); syncRing(); syncSolidsLabel(); syncCone(); syncPsd(); syncSpeed(); }
  // speed setting: show the input in use, and what it means in rpm and N/Njs for the current inputs
  function syncSpeed() {
    const none = $('p_impCount').value === '0', njs = !none && $('p_speedMode').value === 'njs';
    $('p_rpm').closest('.fld').hidden = njs || none;
    $('p_njsRatio').closest('.fld').hidden = !njs;
    if (none) { $('speedHint').textContent = 'Without an agitator, only the feed and discharge move the liquid.'; $('speedHint').hidden = false; return; }
    let text = '';
    try {
      const g = C.derive(readForm()), Njs = g.js.Njs * 60;
      if (Njs > 0) text = njs ? `Njs is ${fmt(Njs)} rpm for these solids and impeller, so the shaft turns at ${fmt(g.rpm)} rpm.` : `Njs is ${fmt(Njs)} rpm for these solids and impeller (N/Njs ${fmt(g.rpm / Njs)}).`;
      else if (njs) text = 'N/Njs needs settling solids: feed solids above zero and particles denser than the liquid.';
    } catch (e) { text = njs ? 'The rpm appears here once the inputs are valid.' : ''; }
    $('speedHint').textContent = text;
    $('speedHint').hidden = !text;
  }
  function syncRing() {
    const on = $('p_ringOn').value === '1';
    for (const id of ['ringH', 'ringW', 'ringAngle']) $('p_' + id).closest('.fld').hidden = !on;
    $('ringHint').hidden = !on;
  }
  function syncPsd() {
    const dist = $('p_psdMode').value === 'dist';
    $('p_dp').closest('.fld').hidden = dist;
    for (let k = 1; k <= 5; k++) for (const x of ['d', 'w']) $('p_psd' + k + x).closest('.fld').hidden = !dist;
    $('psdHint').hidden = !dist;
  }
  function syncCone() {
    const cone = $('p_bottomType').value === 'cone';
    for (const id of ['coneAngle', 'coneOutD']) $('p_' + id).closest('.fld').hidden = !cone;
    $('coneHint').hidden = !cone;
    syncOutlets();
  }
  function syncTube2() {
    const on = $('p_draftTube2').value === '1';
    for (const id of ['dt2D', 'dt2Bot', 'dt2Top']) $('p_' + id).closest('.fld').hidden = !on;
    $('tube2Hint').hidden = !on;
  }
  function syncTube() {
    const on = $('p_draftTube').value === '1';
    for (const id of ['dtD', 'dtBot', 'dtTop']) $('p_' + id).closest('.fld').hidden = !on;
    $('tubeHint').hidden = !on;
  }
  function readForm() {
    const p = {};
    let bad = null;
    for (const f of FIELDS) {
      const el = $('p_' + f.id), wrap = el.closest('.fld');
      wrap.classList.remove('bad');
      if (f.isSel) { p[f.id] = NUMERIC_SELECTS.includes(f.id) ? +el.value : el.value; continue; }
      const v = parseFloat(el.value);
      if (el.closest('fieldset').hidden || wrap.hidden) { p[f.id] = isFinite(v) ? v : C.DEFAULTS[f.id]; continue; }
      if (!isFinite(v) || v < f.min || v > f.max) { wrap.classList.add('bad'); bad = bad || `${f.label} must be between ${f.min} and ${f.max}.`; }
      p[f.id] = v;
    }
    if (bad) throw new Error(bad);
    return p;
  }
  // the pumping direction only matters for pitched blades
  function syncAngle() {
    for (const pre of ['imp', 'imp2']) $(`p_${pre}Dir`).closest('.fld').hidden = +$(`p_${pre}Angle`).value >= 90;
  }
  // with no through-flow the solids input is the tank's loading rather than the feed concentration
  function syncSolidsLabel() {
    $('p_wt').closest('.fld').querySelector('label').textContent = +$('p_flow').value > 0 ? 'Feed solids' : 'Solids loading';
  }
  function syncOutlets() {
    const two = $('p_outletCount').value === '2', f1 = +$('p_out1Frac').value, cone = $('p_bottomType').value === 'cone';
    for (const id of ['out2H', 'out1Frac', 'out2Loc']) $('p_' + id).closest('.fld').hidden = !two;
    // the location choice only exists with a cone; a cone-bottom outlet has no height
    $('p_out1Loc').closest('.fld').hidden = !cone;
    $('p_out2Loc').closest('.fld').hidden = !cone || !two;
    if (cone && $('p_out1Loc').value === 'cone') $('p_out1H').closest('.fld').hidden = true;
    else $('p_out1H').closest('.fld').hidden = false;
    if (cone && two && $('p_out2Loc').value === 'cone') $('p_out2H').closest('.fld').hidden = true;
    $('outHint').textContent = (two && isFinite(f1) ? `Outlet 2 takes the other ${Math.round(100 - f1)}% of the flow. ` : '')
      + 'Heights are to the outlet centre. A height equal to the liquid level is an overflow.';
  }
  function syncDual() {
    const n = +$('p_impCount').value, dual = n === 2;
    $('fs_upper').hidden = !dual;
    $('fs_lower').hidden = n === 0;
    $('fs_lower').querySelector('legend').textContent = dual ? 'Lower impeller' : 'Impeller';
    $('p_speedMode').closest('.fld').hidden = n === 0;
    syncSpeed();
  }

  // ---------- state
  let result = null, running = false, cancel = false, lastParams = null, rerun = false;
  const tip = $('tip');
  function showTip(ev, text) {
    tip.textContent = text; tip.hidden = false;
    const w = tip.offsetWidth, h = tip.offsetHeight;
    tip.style.left = Math.max(4, Math.min(window.innerWidth - w - 4, ev.clientX + 14)) + 'px';
    tip.style.top = Math.max(4, ev.clientY - h - 12) + 'px';
  }
  const hideTip = () => { tip.hidden = true; };
  const fmtTime = (s) => (!isFinite(s) ? '–' : s < 120 ? fmt(s) + ' s' : s < 7200 ? fmt(s / 60) + ' min' : fmt(s / 3600) + ' h');

  // ---------- field maps
  const MAPS = [
    { id: 'speed', title: 'Flow paths and in-plane speed', unit: 'm/s', overlay: 'stream', note: 'Streamlines of the radial–axial flow over speed √(u<sub>r</sub>² + u<sub>z</sub>²).', get: (r) => r.hydro.speed, zero: true },
    { id: 'vec', title: 'Velocity vectors', unit: '', overlay: 'vectors', note: 'Direction of the in-plane flow; arrow length scales with the square root of speed.', get: () => null },
    { id: 'swirl', title: 'Tangential (swirl) velocity', unit: 'm/s', note: 'Rotation about the shaft. Baffles convert it into vertical circulation.', get: (r) => r.flow.v, zero: true, abs: true },
    { id: 'age', title: 'Local mean age', unit: '× τ', note: 'Average time since fluid at each point entered the tank. High values mark slow-exchanging zones.', get: (r) => r.rtd && r.ageRel },
    { id: 'solids', title: 'Solids concentration', unit: '× feed', note: 'Long-term steady state, relative to the feed concentration (or the loading, with no through-flow).', get: (r) => r.solids && r.solRel, zero: true },
  ];
  function buildFigs() {
    const host = $('figs');
    for (const m of MAPS) {
      const fig = document.createElement('figure');
      fig.id = 'fig_' + m.id;
      fig.innerHTML = `<canvas id="cv_${m.id}" role="img" aria-label="${m.title}"></canvas><figcaption><b>${m.title}</b>${m.note}</figcaption>`;
      host.appendChild(fig);
      const cv = fig.querySelector('canvas');
      cv.addEventListener('mousemove', (ev) => {
        if (!result) return;
        const pr = C.tankProbe(cv, ev);
        if (!pr) return hideTip();
        const r = result, c = pr.c;
        if (r.g.solid && r.g.solid[c]) {
          const rg = r.g.ring, i = c % r.g.Nr, j = Math.floor(c / r.g.Nr);
          return showTip(ev, `r ${fmt(pr.r)} m   z ${fmt(pr.z)} m\n${rg && i >= rg.iIn && j >= rg.jLo && j < rg.jTop ? 'deflector ring' : 'cone wall'}`);
        }
        let t = `r ${fmt(pr.r)} m   z ${fmt(pr.z)} m\nradial ${fmt(r.hydro.uc[c], 2)}  axial ${fmt(r.hydro.wc[c], 2)}  swirl ${fmt(r.flow.v[c], 2)} m/s`;
        if (m.id === 'age' && r.rtd) t += `\nmean age ${fmtTime(r.rtd.age[c])} (${fmt(r.ageRel[c], 4)} τ)`;
        if (m.id === 'solids' && r.solids) t += `\nsolids ${fmt(r.solids.cv[c] * 100)} vol %  (${fmt(r.solRel[c])} × ${r.solids.refIsFeed ? 'feed' : 'loading'})`;
        showTip(ev, t);
      });
      cv.addEventListener('mouseleave', hideTip);
    }
  }
  function range(arr, zero, abs, solid) {
    let lo = Infinity, hi = -Infinity;
    for (let q = 0; q < arr.length; q++) { if (solid && solid[q]) continue; const v = abs ? Math.abs(arr[q]) : arr[q]; if (v < lo) lo = v; if (v > hi) hi = v; }
    if (zero) lo = 0;
    if (!(hi > lo)) hi = lo + (Math.abs(lo) || 1) * 1e-3;
    return [lo, hi];
  }
  function drawMaps() {
    if (!result) return;
    for (const m of MAPS) {
      const fig = $('fig_' + m.id), field = m.get(result);
      const show = m.id === 'vec' || !!field;
      fig.hidden = !show;
      if (!show) continue;
      const spec = { overlay: m.overlay, unit: m.unit };
      if (field) {
        const [lo, hi] = range(field, m.zero, m.abs, result.g.solid);
        spec.field = field; spec.min = lo; spec.max = hi;
        if (m.id === 'solids') {
          const so = result.solids;
          spec.unit = so.refIsFeed ? '× feed' : '× loading';
          // with a bed, scale to packing so the bed shows; otherwise keep suspension detail visible
          spec.max = so.bedFraction > 0.001 ? Math.min(hi, so.cPack / so.cRef) : Math.min(hi, 5);
        }
      }
      C.drawTank($('cv_' + m.id), result, spec);
    }
  }
  function drawPreview(solver) {
    const g = solver.g, Nr = g.Nr, Nz = g.Nz, sp = new Float64Array(Nr * Nz);
    let mx = 1e-9;
    for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) {
      const c = j * Nr + i, s = Math.hypot(0.5 * (solver.u[j * (Nr + 1) + i] + solver.u[j * (Nr + 1) + i + 1]), 0.5 * (solver.w[c] + solver.w[c + Nr]));
      sp[c] = s; if (s > mx) mx = s;
    }
    for (const m of MAPS) $('fig_' + m.id).hidden = m.id !== 'speed';
    C.drawTank($('cv_speed'), { g, flow: { bc: solver.bc } }, { field: sp, min: 0, max: mx, unit: 'm/s' });
  }

  // ---------- charts
  const charts = {};
  function chart(id, opt, tipFn) {
    const cv = $(id);
    charts[id] = { opt, tipFn };
    C.drawChart(cv, opt);
    if (!cv._wired) {
      cv._wired = true;
      cv.addEventListener('mousemove', (ev) => {
        const ch = charts[id], h = cv._chart && cv._chart(ev.clientX, ev.clientY);
        C.drawChart(cv, ch.opt, h || undefined);
        if (h) showTip(ev, ch.tipFn(h)); else hideTip();
      });
      cv.addEventListener('mouseleave', () => { C.drawChart(cv, charts[id].opt); hideTip(); });
    }
  }
  const S1 = '--series-1', REF = '--series-ref';

  function renderRtd(r) {
    const sec = $('secRtd'), rt = r.rtd;
    sec.hidden = !rt;
    if (!rt) return;
    const tau = rt.tau, hy = r.hydro, outs = rt.outlets.length > 1 ? rt.outlets : [];
    const OUT_COLORS = ['--series-2', '--series-3'], OUT_CLASS = ['s2', 's3'];
    const mainLabel = outs.length ? 'Combined' : 'Simulated';
    const legend = `<span><i></i>${mainLabel}</span>` + outs.map((o, k) => `<span><i class="${OUT_CLASS[k]}"></i>${o.label}</span>`).join('') + '<span><i class="ref"></i>Ideal CSTR</span>';
    $('legE').innerHTML = legend; $('legF').innerHTML = legend;
    const lbl = (p) => p.label.padEnd(10);
    // E(theta)
    const xi = [], ei = [];
    for (let q = 0; q <= 200; q++) { const th = (4 * q) / 200; xi.push(th); ei.push(Math.exp(-th)); }
    const eMax = Math.min(Math.max(1.05, ...[rt, ...outs].map((c) => c.Epeak * 1.05)), 3);
    chart('chE', { series: [{ x: xi, y: ei, color: REF, dash: [5, 4], width: 1.5, label: 'Ideal' }, ...outs.map((o, k) => ({ x: o.thE, y: o.E, color: OUT_COLORS[k], width: 1.5, label: o.name })), { x: rt.thE, y: rt.E, color: S1, label: mainLabel }], xMin: 0, xMax: 4, yMin: 0, yMax: eMax, xLabel: 'θ = t / τ', yLabel: 'E(θ)', height: 250 },
      (h) => `θ ${fmt(h.xv)}  (${fmtTime(h.xv * tau)})\n` + h.pts.map((p) => `${lbl(p)}E ${fmt(p.y)}`).join('\n'));
    // F(t) log time
    const tLo = Math.max(Math.min(...[rt, ...outs].map((c) => c.tFirst)) * 0.3, tau * 1e-4, rt.t[1]), tHi = 6 * tau, xf = [], ff = [];
    for (let q = 0; q <= 160; q++) { const t = tLo * Math.pow(tHi / tLo, q / 160); xf.push(t); ff.push(1 - Math.exp(-t / tau)); }
    chart('chF', { series: [{ x: xf, y: ff, color: REF, dash: [5, 4], width: 1.5, label: 'Ideal' }, ...outs.map((o, k) => ({ x: rt.t, y: o.F, color: OUT_COLORS[k], width: 1.5, label: o.name })), { x: rt.t, y: rt.F, color: S1, label: mainLabel }], xLog: true, xMin: tLo, xMax: tHi, yMin: 0, yMax: 1, xLabel: 'time since step (s)', yLabel: 'F(t)', height: 250, xFmt: (v) => fmt(v, 1) },
      (h) => `t ${fmtTime(h.xv)}  (θ ${fmt(h.xv / tau)})\n` + h.pts.map((p) => `${lbl(p)}F ${fmt(p.y)}`).join('\n'));
    // early bypass: feed leaving within one circulation time
    const Fat = (F, t) => { for (let q = 1; q < rt.t.length; q++) if (rt.t[q] >= t) return F[q - 1] + ((t - rt.t[q - 1]) / (rt.t[q] - rt.t[q - 1])) * (F[q] - F[q - 1]); return 1; };
    const fEarly = Fat(rt.F, hy.tCirc), fIdeal = 1 - Math.exp(-hy.tCirc / tau);
    r.bypass = Math.max(0, fEarly - fIdeal);
    let verdict;
    const turnovers = tau / hy.tCirc;
    if (rt.Epeak > 1.5 && r.bypass > 0.01) verdict = `Short-circuiting: ${fmt(fEarly * 100, 2)}% of the feed leaves within one circulation time (${fmtTime(hy.tCirc)}), against ${fmt(fIdeal * 100, 2)}% for an ideal CSTR. Move the feed and outlets apart, or raise agitation.`;
    else if (rt.mixedFraction < 0.9) verdict = `The tail decays faster than an ideal CSTR: about ${fmt((1 - rt.mixedFraction) * 100, 2)}% of the volume exchanges slowly with the main flow.`;
    else verdict = `Close to an ideal CSTR. The contents turn over about ${fmt(turnovers, 2)} times per residence time, so feed is blended long before it leaves.`;
    if (outs.length) {
      const off = outs.filter((o) => Math.abs(o.tMean / tau - 1) > 0.05);
      verdict += off.length
        ? ' ' + outs.map((o) => `${o.label} averages ${fmt(o.tMean / tau)} τ`).join(' and ') + `, so the outlets draw fluid of different age; ${off.sort((a, b) => a.tMean - b.tMean)[0].name} is closer to the feed path.`
        : ' Both outlets draw fluid with the same mean residence time (within 5%).';
    }
    $('rtdVerdict').textContent = verdict;
    // one value column per curve: combined, then each outlet
    const curves = [rt, ...outs];
    const row = (name, fn, ideal) => [name, ...curves.map(fn), ideal];
    const rows = [
      row('Share of flow', (c) => fmt((c.frac == null ? 1 : c.frac) * 100) + ' %', '–'),
      row('Mean residence time', (c) => fmtTime(c.tMean), fmtTime(tau) + ' (V/Q)'),
      row('Mean residence time / τ', (c) => fmt(c.tMean / tau), '1'),
      row('Dimensionless variance σ<sub>θ</sub>²', (c) => fmt(c.sigmaTheta2), '1'),
      row('Equivalent tanks in series', (c) => fmt(c.nTanks), '1'),
      row('First tracer at outlet (0.1%)', (c) => fmtTime(c.tFirst), fmtTime(0.001 * tau)),
      row('t<sub>10</sub> / τ', (c) => fmt(c.t10 / tau), '0.105'),
      row('t<sub>50</sub> / τ', (c) => fmt(c.t50 / tau), '0.693'),
      row('t<sub>90</sub> / τ', (c) => fmt(c.t90 / tau), '2.30'),
      row('Peak E(θ)', (c) => `${fmt(c.Epeak)} at θ = ${fmt(c.thPeak, 2)}`, '1 at θ = 0'),
      row('Feed leaving within one circulation time', (c) => fmt(Fat(c.F, hy.tCirc) * 100, 2) + ' %', fmt(fIdeal * 100, 2) + ' %'),
      row('Well-mixed volume fraction (tail fit)', (c) => fmt(c.mixedFraction), '1'),
      ['Local mean age, highest / average', `${fmt(rt.ageMax / tau, 4)} τ / ${fmt(rt.ageAvg / tau, 4)} τ`, ...outs.map(() => ''), '1 τ / 1 τ'],
    ];
    if (!outs.length) rows.shift();
    const head = ['Metric', mainLabel, ...outs.map((o) => o.label), 'Ideal CSTR'];
    $('tblRtd').innerHTML = '<thead><tr>' + head.map((h, q) => `<th${q ? ' class="n"' : ''}>${h}</th>`).join('') + '</tr></thead><tbody>'
      + rows.map((x) => '<tr>' + x.map((v, q) => `<td${q ? ' class="n"' : ''}>${v}</td>`).join('') + '</tr>').join('') + '</tbody>';
  }

  function renderSolids(r) {
    const st = r.settling, so = r.solids, g = r.g, sec = $('secSolids');
    sec.hidden = !st.active;
    if (!st.active) return;
    const sus = r.suspension, cont = g.Q > 0, refName = cont ? 'feed' : 'loading';
    const pct = (x, n) => fmt(x * 100, n || 3) + '%';
    let v = `<span class="pill ${sus.level}">${sus.label}.</span> `;
    if (so) {
      if (!so.converged) {
        v += `The solids balance had not settled after ${so.iters} iterations` + (cont ? `: the discharge was carrying ${pct(so.closure)} of the feed solids and the tank was still ${so.closure < 1 ? 'accumulating' : 'releasing'} solids. Treat the figures below as interim. ` : '. Treat the figures below as interim. ');
      } else if (cont) {
        v += `At long-term steady state the discharge carries all the feed solids (balance within ${fmt(Math.max(Math.abs(so.closure - 1) * 100, 0.01), 1)}%). `;
      } else {
        v += 'With the stated loading in a closed tank, the solids settle into a steady distribution. ';
      }
      if (cont) v += `To get there the tank holds ${fmt(so.accumulation)} × the feed concentration on average (${fmt(so.inventoryKg)} kg of solids, ${fmtTime(so.solidsResTime)} of feed)`;
      if (so.bedFraction > 0.001) {
        v += `${cont ? ', including' : 'It includes'} a settled bed of ${pct(so.bedFraction, 2)} of the tank volume, up to ${fmt(so.bedDepthMax)} m deep.`;
        if (so.bedAtImpeller) v += ' The bed reaches the lower impeller: in practice it would be buried, and this flow field, which does not include the bed, no longer applies.';
        if (so.bedAtOutlets.length) v += ` The bed covers ${so.bedAtOutlets.join(' and ')}, which then draws off bed material.`;
      } else v += `${cont ? ', with' : 'There is'} no settled bed.`;
      if (cont && so.outlets.length > 1) v += ' ' + so.outlets.map((o) => `${o.label} carries ${pct(o.share)} of the solids at ${fmt(o.ratio)} × the feed concentration`).join('; ') + '.';
    }
    if (so && g.ring) {
      const rg = g.ring, ri = so.ring, hy = r.hydro;
      if (ri.deposit) v += ` Solids build up on the deflector ring: its ${fmt(rg.angle)}° top is shallower than the ${fmt(rg.repose)}° angle of repose and the flow over it is too weak to lift them, so a deposit of about ${fmt(ri.depositKg)} kg grows until its surface reaches the angle of repose.`;
      else if (rg.slides) v += ` The deflector ring's ${fmt(rg.angle)}° top is steeper than the ${fmt(rg.repose)}° angle of repose, so solids slide off it and it stays clear.`;
      else if (ri.scoured) v += ` The deflector ring's top is shallower than the angle of repose, but the flow over it is strong enough to lift solids off, so it stays clear.`;
      else v += ' No solids reach the deflector ring\'s top, so it stays clear.';
      v += ` Just above the ring, near the wall, the upward flow is ${fmt(hy.ringUpAbove, 2)} m/s (${fmt(hy.ringUpBelow, 2)} m/s just below) and the solids are ${fmt(ri.wallAbove)} × the ${refName} concentration (${fmt(ri.wallBelow)} × just below).`;
    }
    if (so) so.tubes.forEach((t, k) => { v += ` Inside the ${g.tubes[k].well ? `${g.tubes.length > 1 ? g.tubes[k].name + ' (a stilling well)' : 'stilling well'}` : g.tubes[k].name} the solids average ${fmt(t.mean)} × the ${refName} concentration.`; });
    if (g.cone) {
      const cw = so && so.cone;
      v += g.cone.slides ? ` The ${fmt(g.cone.angle)}° cone is steeper than the ${fmt(g.p.repose)}° angle of repose, so solids slide down it to the bottom.`
        : ` The ${fmt(g.cone.angle)}° cone is shallower than the ${fmt(g.p.repose)}° angle of repose, so solids do not slide down it` + (cw ? (cw.depositFraction > 0.005 ? `, and the flow is too weak to keep them moving over ${fmt(cw.depositFraction * 100, 2)}% of the cone wall, where they build up.` : ', but the flow over it keeps it clear.') : '.');
    }
    if (g.noAgitator) v += ' There is no agitator, so only the feed and discharge flows keep solids moving.';
    if (st.Njs > 0 && !g.noAgitator) v += ` The agitator runs at ${pct(st.ratio)} of the Zwietering just-suspended speed (${fmt(st.Njs * 60)} rpm).`;
    $('solVerdict').innerHTML = v;
    $('chS').closest('figure').hidden = !so;
    if (so) {
      const zs = [], cs = [];
      for (let j = 0; j < g.Nz; j++) { zs.push((j + 0.5) / g.Nz); cs.push(so.profile[j]); }
      const peak = Math.max(...cs) * 1.08;
      const xMax = so.bedFraction > 0.001 ? Math.max(1.5, Math.min(peak, (so.cPack / so.cRef) * 1.05)) : Math.max(1.5, Math.min(6, peak));
      const refText = cont ? 'Feed concentration' : 'Uniform suspension';
      if (st.psd) {
        // one profile per size, each relative to that size's own feed concentration
        const series = so.sizes.map((z, k) => ({ x: Array.from(z.profile), y: zs, color: SIZE_COLORS[k], width: 1.75, label: `${fmt(z.d * 1e6)} µm` }));
        const peakK = Math.max(...series.flatMap((s) => s.x)) * 1.08;
        $('legS').innerHTML = so.sizes.map((z, k) => `<span><i class="${SIZE_CLASS[k]}"></i>${fmt(z.d * 1e6)} µm</span>`).join('') + `<span><i class="ref"></i>${refText}</span>`;
        chart('chS', { series: [{ x: [1, 1], y: [0, 1], color: REF, dash: [5, 4], width: 1.5, label: 'Ref' }, ...series], xMin: 0, xMax: Math.max(1.5, Math.min(6, peakK)), yMin: 0, yMax: 1, xLabel: `concentration / ${refName} concentration of that size`, yLabel: 'height z / H', height: 300, probe: 'y' },
          (h) => `z/H ${fmt(h.yv, 2)}  (${fmt(h.yv * g.H)} m)\n` + h.pts.filter((p) => p.label !== 'Ref').map((p) => `${p.label.padEnd(9)}${fmt(p.x)} × ${refName}`).join('\n'));
      } else {
        $('legS').innerHTML = `<span><i></i>Radially averaged solids</span><span><i class="ref"></i>${refText}</span>`;
        chart('chS', { series: [{ x: [1, 1], y: [0, 1], color: REF, dash: [5, 4], width: 1.5, label: 'Ref' }, { x: cs, y: zs, color: S1, label: 'Solids' }], xMin: 0, xMax, yMin: 0, yMax: 1, xLabel: `concentration / ${refName} concentration`, yLabel: 'height z / H', height: 300, probe: 'y' },
          (h) => `z/H ${fmt(h.yv, 2)}  (${fmt(h.yv * g.H)} m)\n` + h.pts.filter((p) => p.label === 'Solids').map((p) => `${fmt(p.x)} × ${refName}  (${fmt(p.x * so.cRef * 100)} vol %)`).join('\n'));
      }
    }
    // with a size distribution, give the range from the finest to the coarsest size
    const cls = st.classes, fineC = cls[0], coarseC = cls[cls.length - 1];
    const range = (fn, k) => (st.psd ? `${fmt(fn(fineC) * k)}–${fmt(fn(coarseC) * k)}` : fmt(fn(coarseC) * k));
    const rows = [
      ...(st.psd ? [['Particle sizes', `${fmt(fineC.d * 1e6)}–${fmt(coarseC.d * 1e6)} µm, mass-mean ${fmt(st.dMean * 1e6)} µm`]] : []),
      ['Terminal settling velocity (single particle)', range((c) => c.vt, 1000) + ' mm/s'],
      ['Particle Reynolds number', range((c) => c.ReP, 1)],
      [`Hindered settling velocity at ${refName} concentration`, range((c) => c.vHind, 1000) + ' mm/s'],
      ['Richardson–Zaki exponent', range((c) => c.nRZ, 1)],
      [cont ? 'Feed solids' : 'Solids loading', fmt(st.cv * 100) + ' vol %'],
      [cont ? 'Feed slurry density' : 'Slurry density', fmt(st.rhoSlurry) + ' kg/m³'],
      ['Zwietering constant S (estimated)', fmt(st.S)],
      [`Just-suspended speed N<sub>js</sub> (at ${refName} concentration${st.psd ? ', mass-mean size' : ''}${g.cone ? ', flat-bottom correlation' : ''}${g.tubes.length ? ', open-tank correlation' : ''})`, st.Njs > 0 && !g.noAgitator ? fmt(st.Njs * 60) + ' rpm' : '–'],
      ['N / N<sub>js</sub>', st.Njs > 0 ? fmt(st.ratio) : '–'],
      [st.psd ? 'Time to settle if the agitator stops (finest size)' : 'Time to settle if the agitator stops', fmtTime(st.settleTime)],
    ];
    const head = '<thead><tr><th>Settling metric</th><th class="n">Value</th></tr></thead>';
    let html = head + '<tbody>' + rows.map((x) => `<tr><td>${x[0]}</td><td class="n">${x[1]}</td></tr>`).join('') + '</tbody>';
    if (so) {
      const ss = [
        ['Steady state reached', so.converged ? `yes, after ${so.iters} iterations` : `no, interim after ${so.iters} iterations`],
      ];
      if (cont) ss.push(['Solids out / solids in', fmt(so.closure, 4)]);
      ss.push(
        ['Tank-average concentration', `${fmt(so.mean * 100)} vol % (${fmt(so.accumulation)} × ${refName})`],
        ['Solids held in the tank', fmt(so.inventoryKg) + ' kg'],
      );
      if (cont) ss.push(['Solids residence time (inventory ÷ feed rate)', fmtTime(so.solidsResTime)]);
      ss.push(
        ['Settled bed volume', pct(so.bedFraction, 2) + ' of tank'],
        ['Bed depth, average / maximum', `${fmt(so.bedDepthAvg)} / ${fmt(so.bedDepthMax)} m`],
        [`Cloud height (50% of ${refName} concentration)`, fmt(so.cloudHeight * 100, 3) + ' % H'],
        ['Concentration spread about the tank average (RSD)', fmt(so.rsd * 100, 3) + ' %'],
        ['Peak bottom concentration', `${fmt(so.bottomMax * 100)} vol % (${fmt(so.bottomRatio)} × ${refName})`],
        ['Solids in the lowest 10% of height', pct(so.lowMassFraction) + ' of inventory'],
      );
      if (cont) for (const o of so.outlets) ss.push([`${o.label}: concentration / share of solids`, `${fmt(o.ratio)} × feed / ${pct(o.share)}`]);
      if (g.ring) {
        const rg = g.ring, ri = so.ring, hy = r.hydro;
        ss.push(
          ['Deflector ring: upward wall velocity below / above', `${fmt(hy.ringUpBelow, 2)} / ${fmt(hy.ringUpAbove, 2)} m/s`],
          ['Deflector ring: solids near the wall below / above', `${fmt(ri.wallBelow)} / ${fmt(ri.wallAbove)} × ${refName}`],
          ['Deflector ring: top slope / angle of repose', `${fmt(rg.angle)}° / ${fmt(rg.repose)}° (${rg.slides ? 'solids slide off' : 'solids do not slide'})`],
          ['Deflector ring: friction velocity over the top / needed to lift solids', `${fmt(ri.uStarMin, 2)} / ${fmt(ri.uStarCrit, 2)} m/s`],
          ['Deflector ring: top surface', ri.deposit ? `deposit of about ${fmt(ri.depositKg)} kg` : rg.slides ? 'clear: solids slide off' : ri.scoured ? 'clear: the flow lifts solids off' : 'clear: no solids reach it'],
        );
      }
      if (so.cone) ss.push(
        ['Cone wall: angle / angle of repose', `${fmt(g.cone.angle)}° / ${fmt(g.p.repose)}° (${so.cone.slides ? 'solids slide down' : 'solids do not slide'})`],
        ['Cone wall: lowest friction velocity / needed to lift solids', `${fmt(so.cone.uStarMin, 2)} / ${fmt(so.cone.uStarCrit, 2)} m/s`],
        ['Cone wall: area where solids build up', so.cone.slides ? 'none: solids slide off' : pct(so.cone.depositFraction, 2)],
      );
      so.tubes.forEach((t, k) => ss.push([`Solids inside the ${g.tubes[k].name}${g.tubes[k].well ? ' (stilling well)' : ''}`, `${fmt(t.mean)} × ${refName}`]));
      html += '<thead><tr><th>Long-term steady state</th><th class="n"></th></tr></thead><tbody>' + ss.map((x) => `<tr><td>${x[0]}</td><td class="n">${x[1]}</td></tr>`).join('') + '</tbody>';
    }
    $('tblSol').innerHTML = html;
    renderPsd(r);
  }

  // ---------- size classification: partition curve and per-size table
  const SIZE_COLORS = ['--series-1', '--series-2', '--series-3', '--series-4', '--series-5'], SIZE_CLASS = ['', 's2', 's3', 's4', 's5'];
  function renderPsd(r) {
    const st = r.settling, so = r.solids, g = r.g;
    const show = !!so && st.psd;
    $('psdBlock').hidden = !show;
    if (!show) return;
    const pa = so.partition, um = (d) => `${fmt(d * 1e6)} µm`, pct = (x) => (isFinite(x) ? fmt(x * 100, 3) + '%' : '–');
    $('figPart').hidden = !pa;
    let v;
    if (pa) {
      const n = pa.P.length, o = pa.outlet;
      v = `${o.label} takes ${pct(pa.P[n - 1])} of the ${um(pa.sizes[n - 1])} solids and ${pct(pa.P[0])} of the ${um(pa.sizes[0])} solids, against ${pct(pa.Rf)} of the liquid. `;
      v += pa.d50c ? `The corrected cut size d50c is ${um(pa.d50c)}` : pa.Pc.every((x) => x < 0.5) ? 'The corrected cut size is coarser than the largest size' : 'The corrected cut size is finer than the smallest size';
      v += pa.imperfection != null ? `, with an imperfection of ${fmt(pa.imperfection, 2)}.` : '.';
      v += pa.d50 ? ` The uncorrected d50 is ${um(pa.d50)}.` : pa.below ? ` The uncorrected curve stays above 50% at every size because the outlet takes ${pct(pa.Rf)} of the liquid, so its d50 is finer than the smallest size.` : pa.above ? ' The uncorrected curve stays below 50% at every size.' : '';
      // chart: partition, corrected partition, water split
      const xs = pa.sizes.map((d) => d * 1e6), lo = Math.min(...xs) / 1.5, hi = Math.max(...xs) * 1.5;
      $('legP').innerHTML = `<span><i></i>To ${escapeHtml(o.name)}</span><span><i class="s2"></i>Corrected</span><span><i class="ref"></i>Water split, ${pct(pa.Rf)}</span>`;
      chart('chP', { series: [
        { x: [lo, hi], y: [pa.Rf * 100, pa.Rf * 100], color: REF, dash: [5, 4], width: 1.5, label: 'Water split' },
        { x: xs, y: pa.Pc.map((x) => x * 100), color: '--series-2', width: 1.75, markers: true, label: 'Corrected' },
        { x: xs, y: pa.P.map((x) => x * 100), color: S1, markers: true, label: 'Partition' },
      ], xLog: true, xMin: lo, xMax: hi, yMin: 0, yMax: 100, xLabel: 'particle size (µm)', yLabel: `% to ${o.name}`, height: 270, xFmt: (x) => fmt(x, 2) },
      (h) => `${fmt(h.xv, 3)} µm\n` + h.pts.map((p) => `${p.label.padEnd(12)}${fmt(p.y, 3)}%`).join('\n'));
    } else v = g.outlets.length === 1 ? 'With one outlet every size leaves through it; the table shows how much of each size the tank holds up.' : 'With no through-flow there is no partition; the table shows how much of each size the tank holds.';
    $('psdVerdict').textContent = v;
    // table: one row per size
    const outs = g.Q > 0 ? g.outlets : [];
    const prod = outs.map((o, q) => { const tot = so.sizes.reduce((a, z) => a + z.w * z.outlets[q].share, 0); return so.sizes.map((z) => (tot > 0 ? (z.w * z.outlets[q].share) / tot : NaN)); });
    const head = ['Size', 'Feed, % mass', 'Settling, mm/s', 'Held in tank, × feed', ...outs.map((o) => `To ${o.name}`), ...outs.map((o) => `${o.name} product, % mass`), ...(pa ? ['Corrected partition'] : [])];
    const rows = so.sizes.map((z, k) => [um(z.d), fmt(z.w * 100, 3), fmt(z.vt * 1000, 3), fmt(z.accumulation, 3), ...outs.map((o, q) => pct(z.outlets[q].share)), ...prod.map((pq) => pct(pq[k])), ...(pa ? [pct(pa.Pc[k])] : [])]);
    $('tblPsd').innerHTML = '<thead><tr>' + head.map((h, q) => `<th${q ? ' class="n"' : ''}>${h}</th>`).join('') + '</tr></thead><tbody>' + rows.map((row) => '<tr>' + row.map((c, q) => `<td${q ? ' class="n"' : ''}>${c}</td>`).join('') + '</tr>').join('') + '</tbody>';
  }
  const escapeHtml = (t) => String(t).replace(/[&<>"']/g, (ch) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[ch]));

  function renderKpis(r) {
    const g = r.g, hy = r.hydro, sus = r.suspension, ims = hy.impellers;
    const pumpNote = g.noAgitator ? 'no agitator' : g.dual
      ? `sum of both · N<sub>q</sub> ${ims.map((m) => fmt(m.Nq)).join(' / ')} (lower / upper)`
      : `N<sub>q</sub> ${fmt(hy.Nq)} (typical ${ims[0].typNq})`;
    // net flow through each draft tube, or a note when there is none
    const tubeNote = g.tubes.map((t, k) => {
      const q = hy.tubeFlows[k], name = t.well ? (g.tubes.length > 1 ? t.name + ' (stilling well)' : 'stilling well') : t.name;
      return Math.abs(q) < 1e-6 * Math.max(hy.Qimp, g.Q, 1e-9) ? `${name}: no net flow` : `${name} carries ${fmt(Math.abs(q) * 3600)} m³/h ${q < 0 ? 'down' : 'up'}`;
    }).join('; ');
    const tiles = [
      g.noAgitator ? ['Agitator', 'None', 'the feed and discharge are the only flows'] : ['Reynolds number', fmt(g.Re), `${hy.regime}, ${fmt(g.rpm)} rpm${g.speedFromNjs ? ` (${fmt(g.p.njsRatio)} × Njs)` : ''}, tip speed ${fmt(g.tip)} m/s`],
      ['Shaft power', hy.power >= 1000 ? fmt(hy.power / 1000) + ' <small>kW</small>' : fmt(hy.power) + ' <small>W</small>', g.noAgitator ? 'no agitator' : `N<sub>p</sub> ${g.dual ? 'total ' : ''}${fmt(hy.Np)} (typical ${fmt(hy.typNp, 2)}) · ${fmt(hy.pv)} W/m³`],
      ['Impeller pumping', g.noAgitator ? '–' : fmt(hy.Qimp * 3600) + ' <small>m³/h</small>', pumpNote],
      ['Circulation time', fmtTime(hy.tCirc), tubeNote || (hy.blendValid ? `95% blend ≈ ${fmtTime(hy.blend95)} (Grenville${g.dual ? ', approx.' : ''})` : `peak speed ${fmt(hy.speedMax)} m/s`)],
      ['Residence time τ', g.Q > 0 ? fmtTime(g.tau) : 'Batch', g.Q > 0 ? `V ${fmt(g.V)} m³ · ${fmt(g.tau / hy.tCirc, 2)} turnovers` : `V ${fmt(g.V)} m³`],
      ['Solids', `<span class="pill ${sus.level}">${r.settling.Njs > 0 && !g.noAgitator ? 'N/N<sub>js</sub> ' + fmt(r.settling.ratio) : sus.level === 'none' ? 'None' : sus.level === 'good' ? 'OK' : 'Check'}</span>`, sus.label],
    ];
    $('kpis').innerHTML = tiles.map((t) => `<div class="kpi"><span class="k">${t[0]}</span><span class="v">${t[1]}</span><span class="s">${t[2]}</span></div>`).join('');
  }

  function renderImpellers(r) {
    const ims = r.hydro.impellers, pw = (w) => (w >= 1000 ? fmt(w / 1000) + ' kW' : fmt(w) + ' W');
    if (!ims.length) { $('tblImp').innerHTML = '<tbody><tr><td>No agitator: the feed and discharge are the only flows.</td></tr></tbody>'; return; }
    const rows = ims.map((m) => `<tr><td>${m.label}</td><td>${m.typeLabel}</td><td class="n">${fmt(m.D)} m</td><td class="n">${fmt(m.C)} m</td><td class="n">${pw(m.power)}</td><td class="n">${fmt(m.Np)} <span class="muted">(${m.typNp})</span></td><td class="n">${fmt(m.Qimp * 3600)} m³/h</td><td class="n">${fmt(m.Nq)} <span class="muted">(${m.typNq})</span></td></tr>`);
    if (ims.length > 1) {
      const hy = r.hydro;
      rows.push(`<tr><td><b>Shaft total</b></td><td></td><td class="n"></td><td class="n"></td><td class="n"><b>${pw(hy.power)}</b></td><td class="n">${fmt(hy.Np)} <span class="muted">(${fmt(hy.typNp, 2)})</span></td><td class="n"></td><td class="n"></td></tr>`);
    }
    $('tblImp').innerHTML = '<thead><tr><th>Impeller</th><th>Type</th><th class="n">Diameter</th><th class="n">Height</th><th class="n">Power</th><th class="n">N<sub>p</sub> (typical)</th><th class="n">Pumping</th><th class="n">N<sub>q</sub> (typical)</th></tr></thead><tbody>' + rows.join('') + '</tbody>';
  }

  function renderAll() {
    if (!result) return;
    renderKpis(result); drawMaps(); renderImpellers(result); renderRtd(result); renderSolids(result);
  }

  // ---------- run
  function setBusy(b) {
    running = b;
    $('run').textContent = b ? 'Cancel' : 'Run simulation';
    $('run').classList.toggle('primary', !b);
    for (const id of ['kpis', 'secRtd', 'secSolids']) $(id).classList.toggle('dim', b);
    $('bar').hidden = !b;
    renderBatch();
  }
  function prepResult(r) {
    if (r.rtd) r.ageRel = Float64Array.from(r.rtd.age, (a) => a / r.rtd.tau);
    if (r.solids) r.solRel = Float64Array.from(r.solids.cv, (c) => c / r.solids.cRef);
    return r;
  }
  function solvedText(r) {
    const g = r.g;
    return `Solved in ${fmt(r.wallSeconds, 2)} s · ${g.noAgitator ? 'no agitator' : `${fmt(g.rpm)} rpm${g.speedFromNjs ? ` (N/Njs ${fmt(g.p.njsRatio)})` : ''}`} · grid ${g.Nr} × ${g.Nz} · ${r.flow.steps.toLocaleString('en-US')} time steps · `
      + (r.flow.converged ? (r.flow.unsteady ? 'flow statistically steady (oscillating loops, time-averaged)' : 'flow converged') : '<span class="err">flow still drifting at the time limit; results are a time average</span>');
  }
  async function run() {
    if (batch && batch.running) return;
    if (running) { cancel = true; return; }
    let p;
    try { p = readForm(); C.derive(p); } catch (e) { $('statusText').innerHTML = `<span class="err">${e.message}</span>`; return; }
    cancel = false; setBusy(true); $('stale').hidden = true;
    const bar = $('bar').firstElementChild;
    let lastPrev = 0;
    try {
      const r = await C.simulate(p, {
        cancelled: () => cancel,
        progress: (x, text, solver) => {
          bar.style.width = (x * 100).toFixed(1) + '%';
          $('statusText').textContent = `${text}… ${Math.round(x * 100)}%`;
          if (solver && Date.now() - lastPrev > 400) { lastPrev = Date.now(); drawPreview(solver); }
        },
      });
      prepResult(r);
      result = r; lastParams = JSON.stringify(p);
      setBusy(false);
      renderAll();
      $('statusText').innerHTML = solvedText(r);
    } catch (e) {
      setBusy(false);
      if (e.message === 'cancelled') { $('statusText').textContent = 'Run cancelled.'; if (result) drawMaps(); }
      else { $('statusText').innerHTML = `<span class="err">${e.message}</span>`; console.error(e); }
    }
    if (rerun) { rerun = false; run(); }
  }

  // ---------- batch runs from a spreadsheet
  const B = C.batch;
  let batch = null; // { fileName, wb, sheet, parsed, rows: [{values, r}], running, stop }
  const XL = () => window.XLSX;
  function batchMsg(text, bad) { const el = $('bStatus'); el.textContent = text; el.classList.toggle('err', !!bad); }
  // offer a file: through the claude.ai viewer's downloads capability, or an ordinary download elsewhere
  async function offerFile(filename, data) {
    if (window.claude && window.claude.use) {
      const dl = await window.claude.use('downloads');
      if (!dl) throw new Error('Saving files is not available in this view. Open the app in claude.ai, or run the spreadsheet from the command line.');
      try { await dl.save({ filename, data }); return true; } catch (e) {
        if (e && e.code === 'declined') return false;
        if (e && e.code === 'rate_limited') throw new Error('A save is already waiting for confirmation. Finish it, then try again.');
        throw new Error('The file could not be saved here' + (e && e.message ? ': ' + e.message : '.'));
      }
    }
    const url = URL.createObjectURL(new Blob([data], { type: 'application/octet-stream' }));
    const a = document.createElement('a');
    a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 2000);
    return true;
  }
  const xlsxBytes = (wb) => XL().write(wb, { bookType: 'xlsx', type: 'array' });
  const BT_COLS = [['Speed (rpm)', 'rpm'], ['N/Njs', 'N/Njs'], ['Power (W)', 'Power, W'], ['RTD mean / tau', 'RTD mean/tau'], ['Solids out / solids in', 'Solids out/in'], ['Settled bed (% of volume)', 'Bed, %'], ['Suspension state', 'Suspension']];
  const colIdx = (h) => B.RESULTS.findIndex(([x]) => x === h);
  function renderBatch() {
    const has = !!batch, busy = has && batch.running;
    $('bRun').disabled = !has || (running && !busy);
    $('bRun').textContent = busy ? 'Stop' : 'Run all rows';
    $('bRun').classList.toggle('primary', !busy);
    $('bOpen').disabled = busy; $('bTemplate').disabled = busy;
    $('bSave').disabled = !has || busy || !batch.rows.some(Boolean);
    $('run').disabled = busy;
    $('bTableWrap').hidden = !has;
    if (!has) return;
    const t = $('bTable');
    t.textContent = '';
    const thead = t.createTHead().insertRow();
    for (const h of ['No.', 'Row', 'Run', 'Status', ...BT_COLS.map((c) => c[1]), '']) { const th = document.createElement('th'); th.textContent = h; thead.appendChild(th); }
    const tb = t.createTBody();
    batch.parsed.runs.forEach((run, k) => {
      const tr = tb.insertRow(), done = batch.rows[k], vals = done ? done.values : null;
      const cell = (text, num) => { const td = tr.insertCell(); td.textContent = text == null ? '' : String(text); if (num) td.className = 'n'; return td; };
      cell(k + 1, true); cell(run.row + 1, true); cell(run.name);
      const st = cell(batch.current === k ? 'running…' : vals ? (vals[0] === 'error' ? 'Error: ' + vals[1] : vals[0]) : run.error ? 'Error: ' + run.error : 'waiting');
      if (vals && vals[0] === 'error' && batch.current !== k) st.className = 'err';
      for (const [h] of BT_COLS) cell(vals ? vals[colIdx(h)] : '', h !== 'Suspension state');
      // actions: solve just this scenario, copy its inputs into the form, show its results
      const td = tr.insertCell();
      td.className = 'acts';
      const action = (text, title, fn, disabled) => {
        const btn = document.createElement('button');
        btn.type = 'button'; btn.className = 'link'; btn.textContent = text; btn.title = title; btn.disabled = !!disabled;
        btn.addEventListener('click', fn);
        td.appendChild(btn);
      };
      action('Run', `Run scenario ${k + 1} only`, () => runBatch(k), busy || running);
      action('Load inputs', `Put scenario ${k + 1}'s inputs into the form`, () => loadScenario(k), busy);
      if (done && done.r) action('View', `Show scenario ${k + 1}'s results above`, () => showScenario(k), false);
    });
  }
  function showScenario(k) {
    const run = batch.parsed.runs[k], done = batch.rows[k];
    result = done.r; renderAll();
    $('statusText').innerHTML = solvedText(done.r);
    $('statusText').prepend(`Showing scenario ${k + 1}${run.name ? ' (' + run.name + ')' : ''} · `);
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  // copy one scenario's inputs into the form: exactly what Run uses, blank cells from the base case
  function loadScenario(k) {
    const run = B.readRuns(batch.sheet.aoa, batch.base).runs[k];
    if (!run) return;
    setForm(Object.assign({}, C.DEFAULTS, run.params));
    markStale();
    const label = `scenario ${k + 1}${run.name ? ' (' + run.name + ')' : ''}`;
    batchMsg(run.error ? `Loaded ${label} into the form, except cells that could not be read: ${run.error}` : `Loaded ${label} into the form. Change any input, then press Run simulation.`, !!run.error);
    window.scrollTo({ top: 0, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' });
  }
  async function openBatchFile(file) {
    if (!XL()) { batchMsg('The spreadsheet reader did not load. Check the internet connection and reload the page.', true); return; }
    try {
      const wb = XL().read(await file.arrayBuffer(), { type: 'array' });
      const sheet = B.runsSheet(XL(), wb);
      // the base case for blank cells is the form as it stands now, kept fixed for this spreadsheet
      let base, formOk = true;
      try { base = readForm(); C.derive(base); } catch (e) { base = Object.assign({}, C.DEFAULTS); formOk = false; }
      const parsed = B.readRuns(sheet.aoa, base);
      if (!parsed.runs.length) throw new Error('The sheet has a header row but no runs below it.');
      batch = { fileName: file.name, wb, sheet, parsed, base, rows: [], running: false, stop: false, current: -1 };
      batchMsg(`${parsed.runs.length} scenario${parsed.runs.length === 1 ? '' : 's'} in sheet "${sheet.name}" of ${file.name}. Blank cells take ${formOk ? 'the inputs that were in the form when you opened it' : 'the built-in defaults, since the form had an invalid input'}; reopen the file to change that.`);
    } catch (e) { batch = null; batchMsg(e.message, true); }
    renderBatch();
  }
  // run every scenario, or only scenario number only + 1
  async function runBatch(only) {
    if (!batch) return;
    if (batch.running) { batch.stop = true; return; }
    if (running) return;
    const single = Number.isInteger(only);
    batch.parsed = B.readRuns(batch.sheet.aoa, batch.base);
    const runs = batch.parsed.runs, picks = single ? [only] : runs.map((_, k) => k);
    if (!single) batch.rows = [];
    batch.running = true; batch.stop = false; running = true;
    renderBatch();
    let failed = 0, done = 0, last = null;
    for (const k of picks) {
      if (batch.stop) break;
      const run = runs[k], label = single ? `Scenario ${k + 1}${run.name ? ` (${run.name})` : ''}` : `Run ${k + 1} of ${runs.length}${run.name ? ` (${run.name})` : ''}`;
      batch.current = k; renderBatch();
      let values, r = null;
      if (run.error) values = B.summarize(null, run.error);
      else {
        try {
          C.derive(run.params);
          r = prepResult(await C.simulate(run.params, { cancelled: () => batch.stop, progress: (x, text) => batchMsg(`${label}: ${text}… ${Math.round(x * 100)}%`) }));
          values = B.summarize(r);
        } catch (e) {
          if (e.message === 'cancelled') break;
          values = B.summarize(null, e.message);
        }
      }
      if (values[0] === 'error') failed++;
      done++;
      B.writeResults(XL(), batch.sheet.ws, batch.parsed, run, values);
      batch.rows[k] = { values, r };
      last = k;
    }
    const stopped = batch.stop;
    batch.running = false; batch.current = -1; running = false;
    renderBatch();
    if (single) {
      const run = runs[only], v = batch.rows[only] && batch.rows[only].values, label = `scenario ${only + 1}${run.name ? ` (${run.name})` : ''}`;
      if (stopped || last !== only) batchMsg(`Stopped ${label}.`);
      else if (v[0] === 'error') batchMsg(`${label[0].toUpperCase() + label.slice(1)} failed: ${v[1]}`, true);
      else { batchMsg(`Finished ${label}; its results are shown above. Save the spreadsheet to keep them.`); showScenario(only); }
      return;
    }
    batchMsg(`${stopped ? 'Stopped after' : 'Finished'} ${done} of ${runs.length} runs${failed ? `, ${failed} with errors` : ''}. Save the spreadsheet to keep the results.`, false);
  }
  $('bOpen').addEventListener('click', () => $('bFile').click());
  $('bFile').addEventListener('change', () => { const f = $('bFile').files[0]; $('bFile').value = ''; if (f) openBatchFile(f); });
  $('bRun').addEventListener('click', () => runBatch());
  $('bTemplate').addEventListener('click', async () => {
    if (!XL()) { batchMsg('The spreadsheet writer did not load. Check the internet connection and reload the page.', true); return; }
    let base; try { base = readForm(); } catch (e) { base = C.DEFAULTS; }
    try { if (await offerFile('cstr-variability-runs.xlsx', xlsxBytes(B.makeTemplate(XL(), base)))) batchMsg('Template saved. Its example rows use the inputs on the left; edit or add rows, then open it here.'); }
    catch (e) { batchMsg(e.message, true); }
  });
  $('bSave').addEventListener('click', async () => {
    if (!batch) return;
    const name = batch.fileName.replace(/\.(xlsx|xls|csv)$/i, '') + '-results.xlsx';
    try { if (await offerFile(name, xlsxBytes(batch.wb))) batchMsg(`Saved ${name}, with results in the columns from "Status" on.`); }
    catch (e) { batchMsg(e.message, true); }
  });

  // ---------- saved defaults: the viewer's own starting inputs, kept in this browser only
  const STORE_KEY = 'cstr-flow-lab:defaults:v1';
  function savedDefaults() {
    try {
      const raw = localStorage.getItem(STORE_KEY), o = raw && JSON.parse(raw);
      return o && typeof o === 'object' ? o : null;
    } catch (e) { return null; }
  }
  // saved values over the built-in ones; inputs added in later versions keep their built-in value
  function startDefaults() {
    const saved = savedDefaults(), p = Object.assign({}, C.DEFAULTS);
    if (saved) for (const k of Object.keys(C.DEFAULTS)) if (k in saved && typeof saved[k] === typeof C.DEFAULTS[k]) p[k] = saved[k];
    return p;
  }
  function defaultsMsg(text, bad) {
    const el = $('defaultsMsg');
    el.textContent = text; el.hidden = !text; el.classList.toggle('bad', !!bad);
  }
  function syncDefaultsUi() { $('factoryDefaults').hidden = !savedDefaults(); }

  // ---------- boot
  buildForm(); buildFigs(); setForm(startDefaults()); syncDefaultsUi();
  if (savedDefaults()) defaultsMsg('Opened with your saved defaults.');
  $('form').addEventListener('submit', (ev) => { ev.preventDefault(); run(); });
  $('reset').addEventListener('click', () => { setForm(startDefaults()); markStale(); defaultsMsg(''); });
  $('saveDefaults').addEventListener('click', () => {
    let p;
    try { p = readForm(); C.derive(p); } catch (e) { defaultsMsg(`Not saved: ${e.message}`, true); return; }
    try { localStorage.setItem(STORE_KEY, JSON.stringify(p)); } catch (e) { defaultsMsg('Not saved: this browser is blocking site storage for this page.', true); return; }
    syncDefaultsUi();
    defaultsMsg('Saved. The app now opens with these inputs in this browser, and Reset returns to them.');
  });
  $('factoryDefaults').addEventListener('click', () => {
    try { localStorage.removeItem(STORE_KEY); } catch (e) { /* storage unavailable: nothing saved to remove */ }
    setForm(C.DEFAULTS); markStale(); syncDefaultsUi();
    defaultsMsg('Original defaults restored. Run the simulation to see their results.');
  });
  function markStale() { let s = null; try { s = JSON.stringify(readForm()); } catch (e) { s = ''; } $('stale').hidden = running || s === lastParams; }
  $('form').addEventListener('input', markStale);
  $('form').addEventListener('input', syncSpeed);
  $('form').addEventListener('change', syncSpeed);
  for (const pre of ['imp', 'imp2']) {
    $(`p_${pre}Type`).addEventListener('change', () => {
      const im = C.IMPELLERS[$(`p_${pre}Type`).value];
      $(`p_${pre}Blades`).value = im.blades; $(`p_${pre}WD`).value = im.wd; $(`p_${pre}Angle`).value = im.angle;
      syncAngle(); markStale();
    });
    $(`p_${pre}Angle`).addEventListener('input', syncAngle);
  }
  $('p_impCount').addEventListener('change', () => { syncDual(); markStale(); });
  for (const id of ['outletCount', 'out1Frac']) $('p_' + id).addEventListener('input', syncOutlets);
  $('p_draftTube').addEventListener('change', () => { syncTube(); markStale(); });
  $('p_draftTube2').addEventListener('change', () => { syncTube2(); markStale(); });
  $('p_psdMode').addEventListener('change', () => { syncPsd(); markStale(); });
  $('p_bottomType').addEventListener('change', () => {
    // a low side outlet would sit in the cone: move it to the cone's bottom opening
    if ($('p_bottomType').value === 'cone' && $('p_out1Loc').value === 'side' && +$('p_out1H').value < 0.5 * +$('p_tankH').value) $('p_out1Loc').value = 'cone';
    syncCone(); markStale();
  });
  for (const id of ['out1Loc', 'out2Loc']) $('p_' + id).addEventListener('change', syncOutlets);
  $('p_ringOn').addEventListener('change', () => { syncRing(); markStale(); });
  $('p_flow').addEventListener('input', syncSolidsLabel);
  $('p_tankH').addEventListener('change', () => {
    const h = +$('p_tankH').value;
    if (!(h > 0)) return;
    for (const id of LEVEL_LINKED) if (Math.abs(+$('p_' + id).value - prevH) < 1e-9) $('p_' + id).value = h;
    prevH = h; markStale();
  });
  let rz = 0;
  const redraw = () => { clearTimeout(rz); rz = setTimeout(() => { if (result && !running) renderAll(); }, 120); };
  window.addEventListener('resize', redraw);
  if (window.matchMedia) window.matchMedia('(prefers-color-scheme: dark)').addEventListener('change', redraw);
  new MutationObserver(redraw).observe(document.documentElement, { attributes: true, attributeFilter: ['data-theme'] });
  window.addEventListener('scroll', hideTip, { passive: true });
  if (document.fonts && document.fonts.ready) document.fonts.ready.then(redraw);
  run();
})();
