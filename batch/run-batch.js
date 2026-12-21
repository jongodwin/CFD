#!/usr/bin/env node
/*
 * Run a spreadsheet of CSTR Flow Lab cases and write the results back into it.
 *
 *   node batch/run-batch.js runs.xlsx                 run every row, results written into runs.xlsx
 *   node batch/run-batch.js runs.xlsx --out out.xlsx  keep runs.xlsx unchanged, write to out.xlsx
 *   node batch/run-batch.js runs.xlsx --row 3         run scenario 3 only (also --row 1,4 or --row 2-5)
 *   node batch/run-batch.js --template runs.xlsx      write a blank template
 *
 * Blank input cells take the built-in defaults. Results are saved after every row, so an
 * interrupted batch keeps what has finished. Needs `npm install` once (for the xlsx package).
 */
'use strict';
require('../js/solver.js');
require('../js/analysis.js');
require('../js/batch.js');
const XLSX = require('xlsx');
const path = require('path');
const C = globalThis.CSTR, B = C.batch;

const args = process.argv.slice(2);
const flag = (name) => { const k = args.indexOf(name); return k >= 0 ? args[k + 1] : undefined; };

async function main() {
  if (args[0] === '--template') {
    const file = args[1] || 'variability-runs.xlsx';
    XLSX.writeFile(B.makeTemplate(XLSX), file);
    console.log(`Template written to ${file}`);
    return;
  }
  const file = args[0];
  if (!file || file.startsWith('--')) {
    console.log('Usage: node batch/run-batch.js <runs.xlsx> [--out results.xlsx] [--row N | --row 1,4 | --row 2-5]\n       node batch/run-batch.js --template <runs.xlsx>');
    process.exitCode = 1;
    return;
  }
  const out = flag('--out') || file;
  const wb = XLSX.readFile(file);
  const sheet = B.runsSheet(XLSX, wb);
  const parsed = B.readRuns(sheet.aoa, C.DEFAULTS);
  const n = parsed.runs.length;
  // scenario numbers count runs below the header from 1, as in the app's No. column and build_tank.py --row
  let picks = parsed.runs.map((_, k) => k);
  const rowArg = flag('--row');
  if (rowArg !== undefined) {
    const want = new Set();
    for (const part of String(rowArg).split(',')) {
      const m = part.trim().match(/^(\d+)(?:-(\d+))?$/);
      if (!m) throw new Error(`--row takes scenario numbers such as 3, 1,4 or 2-5, not "${part}".`);
      for (let x = +m[1]; x <= +(m[2] || m[1]); x++) want.add(x);
    }
    const bad = [...want].filter((x) => x < 1 || x > n);
    if (bad.length) throw new Error(`Scenario ${bad.join(', ')} not found: the sheet has ${n} scenario${n === 1 ? '' : 's'}.`);
    picks = [...want].sort((a, b) => a - b).map((x) => x - 1);
  }
  console.log(`${n} scenario${n === 1 ? '' : 's'} in sheet "${sheet.name}" of ${path.basename(file)}; running ${picks.length === n ? 'all' : 'scenario ' + picks.map((k) => k + 1).join(', ')}; results go to ${out}`);
  const tty = process.stdout.isTTY;
  let failed = 0;
  for (const k of picks) {
    const run = parsed.runs[k], label = `Scenario ${k + 1}/${n}${run.name ? ` "${run.name}"` : ''} (row ${run.row + 1})`;
    let values;
    if (run.error) values = B.summarize(null, run.error);
    else {
      try {
        C.derive(run.params);
        const r = await C.simulate(run.params, {
          progress: tty ? (x, text) => process.stdout.write(`\r${label}: ${text} ${Math.round(x * 100)}%   `) : null,
        });
        values = B.summarize(r);
      } catch (e) {
        values = B.summarize(null, e.message);
      }
    }
    if (values[0] === 'error') failed++;
    B.writeResults(XLSX, sheet.ws, parsed, run, values);
    XLSX.writeFile(wb, out);
    const col = (h) => values[B.RESULTS.findIndex(([x]) => x === h)];
    const line = values[0] === 'error'
      ? `error: ${values[1]}`
      : `${values[0]} | ${col('Speed (rpm)')} rpm | Np ${col('Power number')} | RTD mean/tau ${col('RTD mean / tau')} | solids out/in ${col('Solids out / solids in')} | ${col('Suspension state')} | ${col('Run time (s)')} s`;
    process.stdout.write(`${tty ? '\r' : ''}${label}: ${line}${' '.repeat(10)}\n`);
  }
  console.log(`Done: ${picks.length - failed} ran, ${failed} failed. Results saved to ${out}`);
}

main().catch((e) => { console.error(e.message || e); process.exitCode = 1; });
