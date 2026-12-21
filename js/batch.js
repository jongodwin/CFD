/*
 * Spreadsheet batch runs, shared by the app and the command-line runner (batch/run-batch.js).
 * A "Runs" sheet has one header row: a Run name column, one column per input, then result columns.
 * Each row below is one run; blank input cells take the base case. Results are written into the
 * result columns of the same row. Workbook I/O uses SheetJS (the XLSX global, or require('xlsx')).
 */
(function (G) {
  'use strict';
  const CSTR = (G.CSTR = G.CSTR || {});

  const YES = ['yes', 'y', 'on', 'true', '1'], NO = ['no', 'n', 'off', 'false', '0', 'none'];
  const yesNo = (key) => ({ key, choices: [[1, 'yes'], [0, 'no']], parse: (v) => (YES.includes(v) ? 1 : NO.includes(v) ? 0 : undefined) });
  const IMP = Object.keys(CSTR.IMPELLERS);
  const impChoices = IMP.map((k) => [k, k]);
  const impParse = (v) => {
    const alias = { 'pitched blade': 'pbt', pitched: 'pbt', 'pitched-blade': 'pbt', 'rushton turbine': 'rushton', foil: 'hydrofoil', 'flat paddle': 'paddle' };
    if (IMP.includes(v)) return v;
    if (alias[v]) return alias[v];
    return IMP.find((k) => CSTR.IMPELLERS[k].label.toLowerCase().startsWith(v));
  };
  const dirChoice = (key) => ({ key, choices: [['down', 'down'], ['up', 'up']] });

  /** Input columns in sheet order: [key, header, unit or allowed values, extra]. */
  const INPUTS = [
    ['tankD', 'Tank diameter (m)'], ['tankH', 'Liquid height (m)'],
    ['bottomType', 'Tank bottom (flat/cone)', { choices: [['flat', 'flat'], ['cone', 'cone']] }],
    ['coneAngle', 'Cone angle from horizontal (deg)'], ['coneOutD', 'Cone bottom opening diameter (m)'],
    ['baffleN', 'Baffle count'], ['baffleW', 'Baffle width (% of T)'], ['baffleGap', 'Baffle wall gap (% of T)'],
    ['baffleBot', 'Baffle bottom height (m)'], ['baffleTop', 'Baffle top height (m)'],
    ['draftTube', 'Draft tube (yes/no)', yesNo('draftTube')], ['dtD', 'Draft tube diameter (m)'], ['dtBot', 'Draft tube bottom height (m)'], ['dtTop', 'Draft tube top height (m)'],
    ['draftTube2', 'Second draft tube (yes/no)', yesNo('draftTube2')], ['dt2D', 'Second draft tube diameter (m)'], ['dt2Bot', 'Second draft tube bottom height (m)'], ['dt2Top', 'Second draft tube top height (m)'],
    ['ringOn', 'Deflector ring (yes/no)', yesNo('ringOn')], ['ringH', 'Ring underside height (m)'], ['ringW', 'Ring width from wall (m)'], ['ringAngle', 'Ring top slope (deg)'],
    ['impCount', 'Impellers on shaft (0/1/2)', { aliases: ['Impellers on shaft (1/2)'], choices: [[0, '0'], [1, '1'], [2, '2']], parse: (v) => (['0', 'none', 'no', 'no agitator'].includes(v) ? 0 : v === '1' || v === 'single' ? 1 : v === '2' || v === 'dual' ? 2 : undefined) }],
    ['speedMode', 'Speed setting (rpm or N/Njs)', { choices: [['rpm', 'rpm'], ['njs', 'N/Njs']], parse: (v) => (v === 'rpm' ? 'rpm' : ['n/njs', 'njs', 'ratio', 'n/n js'].includes(v) ? 'njs' : undefined) }],
    ['rpm', 'Shaft speed (rpm)'], ['njsRatio', 'N/Njs ratio'],
    ['impType', 'Impeller type', { choices: impChoices, parse: impParse }], ['impD', 'Impeller diameter (m)'], ['impC', 'Impeller clearance (m)'],
    ['impBlades', 'Impeller blades'], ['impWD', 'Impeller blade width (x D)'], ['impAngle', 'Impeller blade angle (deg)'], ['impDir', 'Impeller pumping (down/up)', dirChoice('impDir')],
    ['imp2Type', 'Upper impeller type', { choices: impChoices, parse: impParse }], ['imp2D', 'Upper impeller diameter (m)'], ['imp2C', 'Upper impeller height (m)'],
    ['imp2Blades', 'Upper impeller blades'], ['imp2WD', 'Upper impeller blade width (x D)'], ['imp2Angle', 'Upper impeller blade angle (deg)'], ['imp2Dir', 'Upper impeller pumping (down/up)', dirChoice('imp2Dir')],
    ['mu', 'Viscosity (mPa.s)'], ['rho', 'Liquid density (kg/m3)'],
    ['flow', 'Flow rate (m3/h)'], ['inletPos', 'Feed radius (x R)'], ['outletCount', 'Outlets (1/2)', { choices: [[1, '1'], [2, '2']], parse: (v) => (v === '1' ? 1 : v === '2' ? 2 : undefined) }],
    ['out1Loc', 'Outlet 1 location (side/cone)', { choices: [['side', 'side'], ['cone', 'cone']], parse: (v) => (v.startsWith('side') ? 'side' : v.startsWith('cone') || v === 'bottom' ? 'cone' : undefined) }],
    ['out1H', 'Outlet 1 height (m)'],
    ['out2Loc', 'Outlet 2 location (side/cone)', { choices: [['side', 'side'], ['cone', 'cone']], parse: (v) => (v.startsWith('side') ? 'side' : v.startsWith('cone') || v === 'bottom' ? 'cone' : undefined) }],
    ['out2H', 'Outlet 2 height (m)'], ['out1Frac', 'Outlet 1 share of flow (%)'],
    ['psdMode', 'Particle sizes (single/distribution)', { choices: [['single', 'single'], ['dist', 'distribution']], parse: (v) => (v.startsWith('single') || v === '1' ? 'single' : v.startsWith('dist') || v === 'psd' ? 'dist' : undefined) }],
    ['dp', 'Particle size (um)'],
    ...[1, 2, 3, 4, 5].flatMap((k) => [['psd' + k + 'd', `Size ${k} (um)`], ['psd' + k + 'w', `Size ${k} share (% mass)`]]),
    ['rhoS', 'Particle density (kg/m3)'], ['wt', 'Feed solids (wt %)'], ['repose', 'Angle of repose (deg)'],
    ['res', 'Grid (28, 40 or 56)', { choices: [[28, '28'], [40, '40'], [56, '56']], parse: (v) => ({ 28: 28, 40: 40, 56: 56, fast: 28, standard: 40, fine: 56 }[v]) }],
  ].map(([key, header, extra]) => Object.assign({ key, header }, extra || {}));
  const RUN_HEADER = 'Run';

  const sig = (x, n) => (typeof x === 'number' && isFinite(x) ? Number(x.toPrecision(n || 4)) : '');
  const yn = (b) => (b == null ? '' : b ? 'yes' : 'no');

  /** Result columns: [header, value(result)]. */
  const RESULTS = [
    ['Status', (r) => r.__status], ['Message', (r) => r.__message || ''],
    ['Run time (s)', (r) => sig(r.wallSeconds, 3)],
    ['Flow converged', (r) => (r.flow.converged ? (r.flow.unsteady ? 'statistically steady' : 'yes') : 'no')],
    ['Speed (rpm)', (r) => sig(r.g.rpm)], ['N/Njs', (r) => (r.settling.Njs > 0 ? sig(r.settling.ratio) : '')], ['Njs (rpm)', (r) => (r.settling.Njs > 0 ? sig(r.settling.Njs * 60) : '')],
    ['Reynolds number', (r) => sig(r.g.Re, 3)], ['Tip speed (m/s)', (r) => sig(r.g.tip)],
    ['Power (W)', (r) => sig(r.hydro.power)], ['Power number', (r) => sig(r.hydro.Np)], ['Power per volume (W/m3)', (r) => sig(r.hydro.pv)],
    ['Lower impeller Np', (r) => sig(r.hydro.impellers[0].Np)], ['Upper impeller Np', (r) => (r.hydro.impellers[1] ? sig(r.hydro.impellers[1].Np) : '')],
    ['Impeller pumping (m3/h)', (r) => sig(r.hydro.Qimp * 3600)], ['Flow number', (r) => sig(r.hydro.Nq)],
    ['Circulation time (s)', (r) => sig(r.hydro.tCirc)], ['Blend time 95% (s)', (r) => (r.hydro.blendValid ? sig(r.hydro.blend95) : '')],
    ['Draft tube net flow (m3/h, + up)', (r) => (r.g.dt ? sig(r.hydro.Qdt * 3600) : '')],
    ['Residence time tau (s)', (r) => (r.rtd ? sig(r.rtd.tau) : '')],
    ['RTD mean / tau', (r) => (r.rtd ? sig(r.rtd.tMean / r.rtd.tau) : '')], ['RTD variance (sigma_theta^2)', (r) => (r.rtd ? sig(r.rtd.sigmaTheta2) : '')],
    ['Tanks in series', (r) => (r.rtd ? sig(r.rtd.nTanks) : '')], ['First tracer at outlet (s)', (r) => (r.rtd ? sig(r.rtd.tFirst) : '')],
    ['t10 / tau', (r) => (r.rtd ? sig(r.rtd.t10 / r.rtd.tau) : '')], ['t50 / tau', (r) => (r.rtd ? sig(r.rtd.t50 / r.rtd.tau) : '')], ['t90 / tau', (r) => (r.rtd ? sig(r.rtd.t90 / r.rtd.tau) : '')],
    ['Feed leaving within one circulation time (%)', (r) => (r.rtd ? sig(r.rtd.fEarly * 100) : '')],
    ['Outlet 1 mean residence time / tau', (r) => (r.rtd && r.rtd.outlets[0] ? sig(r.rtd.outlets[0].tMean / r.rtd.tau) : '')],
    ['Outlet 2 mean residence time / tau', (r) => (r.rtd && r.rtd.outlets[1] ? sig(r.rtd.outlets[1].tMean / r.rtd.tau) : '')],
    ['Highest local mean age / tau', (r) => (r.rtd ? sig(r.rtd.ageMax / r.rtd.tau) : '')],
    ['Suspension state', (r) => r.suspension.label],
    ['Solids steady state reached', (r) => (r.solids ? yn(r.solids.converged) : '')], ['Solids out / solids in', (r) => (r.solids && r.solids.hasOutlet ? sig(r.solids.closure, 5) : '')],
    ['Tank-average solids (x feed)', (r) => (r.solids ? sig(r.solids.accumulation) : '')], ['Solids in tank (kg)', (r) => (r.solids ? sig(r.solids.inventoryKg) : '')],
    ['Solids residence time (min)', (r) => (r.solids && r.solids.solidsResTime != null ? sig(r.solids.solidsResTime / 60) : '')],
    ['Settled bed (% of volume)', (r) => (r.solids ? sig(r.solids.bedFraction * 100) : '')], ['Bed depth, maximum (m)', (r) => (r.solids ? sig(r.solids.bedDepthMax) : '')],
    ['Bed reaches impeller', (r) => (r.solids ? yn(r.solids.bedAtImpeller) : '')],
    ['Cloud height (% of H)', (r) => (r.solids ? sig(r.solids.cloudHeight * 100) : '')], ['Solids spread, RSD (%)', (r) => (r.solids ? sig(r.solids.rsd * 100) : '')],
    ['Peak bottom solids (x feed)', (r) => (r.solids ? sig(r.solids.bottomRatio) : '')],
    ['Outlet 1 solids (x feed)', (r) => (r.solids && r.solids.outlets[0] ? sig(r.solids.outlets[0].ratio) : '')], ['Outlet 1 share of solids (%)', (r) => (r.solids && r.solids.outlets[0] ? sig(r.solids.outlets[0].share * 100) : '')],
    ['Outlet 2 solids (x feed)', (r) => (r.solids && r.solids.outlets[1] ? sig(r.solids.outlets[1].ratio) : '')], ['Outlet 2 share of solids (%)', (r) => (r.solids && r.solids.outlets[1] ? sig(r.solids.outlets[1].share * 100) : '')],
    ['Ring: wall upflow below (m/s)', (r) => (r.g.ring ? sig(r.hydro.ringUpBelow) : '')], ['Ring: wall upflow above (m/s)', (r) => (r.g.ring ? sig(r.hydro.ringUpAbove) : '')],
    ['Ring: solids near wall below (x feed)', (r) => (r.solids && r.solids.ring ? sig(r.solids.ring.wallBelow) : '')], ['Ring: solids near wall above (x feed)', (r) => (r.solids && r.solids.ring ? sig(r.solids.ring.wallAbove) : '')],
    ['Ring: top surface', (r) => (r.solids && r.solids.ring ? (r.solids.ring.deposit ? 'deposit' : 'clear') : '')], ['Ring: top deposit (kg)', (r) => (r.solids && r.solids.ring ? sig(r.solids.ring.depositKg) : '')],
    ['Solids inside draft tube or well (x feed)', (r) => (r.solids && r.solids.tube ? sig(r.solids.tube.mean) : '')],
    ['Coarse outlet', (r) => (r.solids && r.solids.partition ? r.solids.partition.outlet.name : '')],
    ['Water split to coarse outlet (%)', (r) => (r.solids && r.solids.partition ? sig(r.solids.partition.Rf * 100) : '')],
    ['Cut size d50 (um)', (r) => (r.solids && r.solids.partition && r.solids.partition.d50 ? sig(r.solids.partition.d50 * 1e6) : '')],
    ['Corrected cut size d50c (um)', (r) => (r.solids && r.solids.partition && r.solids.partition.d50c ? sig(r.solids.partition.d50c * 1e6) : '')],
    ['Imperfection', (r) => (r.solids && r.solids.partition && r.solids.partition.imperfection != null ? sig(r.solids.partition.imperfection, 3) : '')],
    ...[0, 1, 2, 3, 4].map((k) => [`Size ${k + 1} to outlet 1 (%)`, (r) => (r.solids && r.solids.sizes && r.solids.sizes.length > 1 && r.solids.sizes[k] && r.g.outlets.length ? sig(r.solids.sizes[k].outlets[0].share * 100) : '')]),
    ['Cone wall area with solids building up (%)', (r) => (r.solids && r.solids.cone ? sig(r.solids.cone.depositFraction * 100) : '')],
    ['Second draft tube net flow (m3/h, + up)', (r) => (r.g.tubes[1] ? sig(r.hydro.tubeFlows[1] * 3600) : '')],
    ['Solids inside second draft tube (x feed)', (r) => (r.solids && r.solids.tubes && r.solids.tubes[1] ? sig(r.solids.tubes[1].mean) : '')],
  ];

  const norm = (s) => String(s == null ? '' : s).trim().toLowerCase().replace(/\s+/g, ' ');
  const byHeader = new Map();
  for (const c of INPUTS) { byHeader.set(norm(c.header), c); byHeader.set(norm(c.key), c); for (const a of c.aliases || []) byHeader.set(norm(a), c); }

  /** Parse one cell for an input column; returns {value} or {error}; blank cells return {}. */
  function parseCell(col, raw) {
    if (raw == null || (typeof raw === 'string' && raw.trim() === '')) return {};
    if (col.choices) {
      const v = typeof raw === 'number' ? String(raw) : norm(raw);
      const out = col.parse ? col.parse(v) : (col.choices.find(([val, lab]) => norm(val) === v || norm(lab) === v) || [])[0];
      return out === undefined ? { error: `${col.header}: "${raw}" is not one of ${col.choices.map((c) => c[1]).join(', ')}` } : { value: out };
    }
    const n = typeof raw === 'number' ? raw : Number(String(raw).replace(/,/g, '').trim());
    return isFinite(n) ? { value: n } : { error: `${col.header}: "${raw}" is not a number` };
  }

  /**
   * Read the runs from a sheet given as an array of rows (arrays of cell values).
   * Returns {headerRow, colOf: Map(key or header -> column index), runs: [{row, name, params, error}]}.
   */
  function readRuns(aoa, base) {
    let headerRow = -1;
    for (let r = 0; r < Math.min(aoa.length, 20) && headerRow < 0; r++) {
      const hits = (aoa[r] || []).filter((c) => byHeader.has(norm(c))).length;
      if (hits >= 2) headerRow = r;
    }
    if (headerRow < 0) throw new Error('No header row found. Use the template: its first row names the inputs, such as "Tank diameter (m)".');
    const head = aoa[headerRow], colOf = new Map();
    head.forEach((h, c) => {
      const col = byHeader.get(norm(h));
      if (col) colOf.set(col.key, c);
      else if (norm(h) === norm(RUN_HEADER)) colOf.set(RUN_HEADER, c);
      else for (const [rh] of RESULTS) if (norm(h) === norm(rh)) colOf.set(rh, c);
    });
    const runs = [];
    for (let r = headerRow + 1; r < aoa.length; r++) {
      const row = aoa[r] || [];
      const name = colOf.has(RUN_HEADER) ? row[colOf.get(RUN_HEADER)] : '';
      const cells = INPUTS.filter((c) => colOf.has(c.key)).map((c) => [c, row[colOf.get(c.key)]]);
      if (!cells.some(([, v]) => v != null && String(v).trim() !== '') && (name == null || String(name).trim() === '')) continue; // blank row
      const params = Object.assign({}, base), errors = [], set = new Set();
      for (const [c, raw] of cells) {
        const { value, error } = parseCell(c, raw);
        if (error) errors.push(error);
        else if (value !== undefined) { params[c.key] = value; set.add(c.key); }
      }
      // a row that changes an impeller type without its blade details gets that type's standard blades
      for (const pre of ['imp', 'imp2']) {
        if (!set.has(pre + 'Type')) continue;
        const im = CSTR.IMPELLERS[params[pre + 'Type']];
        if (!set.has(pre + 'Blades')) params[pre + 'Blades'] = im.blades;
        if (!set.has(pre + 'WD')) params[pre + 'WD'] = im.wd;
        if (!set.has(pre + 'Angle')) params[pre + 'Angle'] = im.angle;
      }
      runs.push({ row: r, name: name == null ? '' : String(name), params, error: errors.join('; ') });
    }
    return { headerRow, colOf, runs };
  }

  /** Result values for a finished run (or a failed one: pass {error}). */
  function summarize(result, error) {
    if (error) return RESULTS.map(([h], k) => (k === 0 ? 'error' : k === 1 ? error : ''));
    const r = Object.assign({ __status: result.flow.converged && (!result.solids || result.solids.converged) ? 'ok' : 'ok, not fully converged' }, result);
    return RESULTS.map(([, fn]) => { try { const v = fn(r); return v == null ? '' : v; } catch (e) { return ''; } });
  }

  /** A blank workbook: the Runs sheet (headers plus example rows) and an Inputs guide sheet. */
  function makeTemplate(XLSX, defaults) {
    const d = defaults || CSTR.DEFAULTS;
    const head = [RUN_HEADER, ...INPUTS.map((c) => c.header), ...RESULTS.map(([h]) => h)];
    const cellOf = (c, p) => { const v = p[c.key]; if (!c.choices) return v; const ch = c.choices.find(([val]) => val === v); return ch ? ch[1] : v; };
    const example = (name, over) => { const p = Object.assign({}, d, over); return [name, ...INPUTS.map((c) => cellOf(c, p))]; };
    const rows = [head,
      example('Base case', {}),
      example('Speed at N/Njs = 1.0', { speedMode: 'njs', njsRatio: 1.0 }),
      example('Speed at N/Njs = 1.5', { speedMode: 'njs', njsRatio: 1.5 }),
      example('Coarser solids, 300 um', { dp: 300 }),
    ];
    const ws = XLSX.utils.aoa_to_sheet(rows);
    ws['!cols'] = head.map((h) => ({ wch: Math.min(28, Math.max(10, String(h).length + 2)) }));
    const guide = [
      ['How to use'],
      ['Each row of the Runs sheet below the header is one run. Put different values in the rows to vary the inputs.'],
      ['A blank input cell takes the base case: the inputs in the app\'s form when the spreadsheet is opened (or the built-in defaults when run from the command line).'],
      ['Scenarios are numbered from 1 for the first row below the header. The app can run one scenario on its own or load its inputs into the form; the command line takes --row N.'],
      ['Results are written into the columns to the right of the inputs, in the same row, starting at "Status". Leave the header row as it is.'],
      ['Columns you do not need can be deleted; their inputs then come from the base case.'],
      [],
      ['Column', 'Allowed values', 'Built-in default'],
      ...INPUTS.map((c) => [c.header, c.choices ? c.choices.map((x) => x[1]).join(', ') : 'number', cellOf(c, CSTR.DEFAULTS)]),
      [],
      ['Speed setting', 'rpm uses "Shaft speed (rpm)"; N/Njs sets the speed to "N/Njs ratio" times the Zwietering just-suspended speed.'],
      ['Impeller type', 'Changing the type in a row without blade details uses that type\'s standard blades, width and angle.'],
      ['Tank bottom', 'cone adds a cone from its bottom opening up to the wall at the cone angle; every height is then measured from the bottom of the cone.'],
      ['Outlet location', 'cone puts the outlet at the cone\'s bottom opening (its height is ignored); only with a cone bottom, and only one outlet.'],
      ['Impellers on shaft', '0 runs the tank with no agitator: only the feed and discharge move the liquid.'],
      ['Particle sizes', 'distribution uses Size 1 to Size 5 and their shares (mass % of the feed solids, scaled to 100%; a zero share leaves a size out) instead of Particle size. Results then include the partition of each size between the outlets and the cut sizes.'],
    ];
    const wg = XLSX.utils.aoa_to_sheet(guide);
    wg['!cols'] = [{ wch: 40 }, { wch: 70 }, { wch: 16 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Runs');
    XLSX.utils.book_append_sheet(wb, wg, 'Inputs guide');
    return wb;
  }

  /** The sheet holding the runs: "Runs" if present, else the first sheet with a header row. */
  function runsSheet(XLSX, wb) {
    const names = wb.SheetNames.includes('Runs') ? ['Runs', ...wb.SheetNames.filter((n) => n !== 'Runs')] : wb.SheetNames;
    for (const n of names) {
      const aoa = XLSX.utils.sheet_to_json(wb.Sheets[n], { header: 1, raw: true, defval: null, blankrows: true });
      if (aoa.some((row, r) => r < 20 && (row || []).filter((c) => byHeader.has(norm(c))).length >= 2)) return { name: n, ws: wb.Sheets[n], aoa };
    }
    throw new Error('No sheet with input headers found. Start from the template.');
  }

  /** Write one run's results into its row, adding any missing result headers after the last column. */
  function writeResults(XLSX, ws, parsed, run, values) {
    const head = parsed.headerRow;
    const range = XLSX.utils.decode_range(ws['!ref'] || 'A1');
    RESULTS.forEach(([h], k) => {
      let c = parsed.colOf.get(h);
      if (c === undefined) {
        c = range.e.c + 1; range.e.c = c;
        parsed.colOf.set(h, c);
        ws[XLSX.utils.encode_cell({ r: head, c })] = { t: 's', v: h };
      }
      const v = values[k], addr = XLSX.utils.encode_cell({ r: run.row, c });
      if (v === '' || v == null) delete ws[addr];
      else ws[addr] = typeof v === 'number' ? { t: 'n', v } : { t: 's', v: String(v) };
    });
    range.e.r = Math.max(range.e.r, run.row);
    ws['!ref'] = XLSX.utils.encode_range(range);
  }

  CSTR.batch = { INPUTS, RESULTS, RUN_HEADER, readRuns, summarize, makeTemplate, runsSheet, writeResults, parseCell };
})(typeof globalThis !== 'undefined' ? globalThis : this);
