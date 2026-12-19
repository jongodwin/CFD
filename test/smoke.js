// Smoke test / CLI: node test/smoke.js '{"rpm":200,"impType":"pbt"}'
require('../js/solver.js');
require('../js/analysis.js');
const C = globalThis.CSTR;
(async () => {
  const over = JSON.parse(process.argv[2] || '{}');
  const r = await C.simulate(Object.assign({}, C.DEFAULTS, over));
  const { g, hydro: h, rtd, settling: s, solids: so } = r;
  const f = (x, n = 3) => (typeof x === 'number' ? Number(x.toPrecision(n)) : x);
  const out = {
    grid: `${g.Nr}x${g.Nz}`, wall_s: r.wallSeconds, converged: r.flow.converged, unsteady: r.flow.unsteady, Re: f(g.Re), Np: f(h.Np), Nq: f(h.Nq), power_W: f(h.power),
    impellers: h.impellers.map((m) => `${m.label}: Np ${f(m.Np)} (typ ${m.typNp}), Nq ${f(m.Nq)} (typ ${m.typNq}), ${f(m.power)} W`),
    tCirc_s: f(h.tCirc), ringUp_below_above: h.ringUpBelow == null ? undefined : [f(h.ringUpBelow), f(h.ringUpAbove)], Qdt_m3h: h.Qdt == null ? undefined : f(h.Qdt * 3600), blend95_s: f(h.blend95), nutRatio: f(h.nutRatio),
    rtd: rtd && { tau_s: f(rtd.tau), tMean_over_tau: f(rtd.tMean / rtd.tau, 4), sigmaTheta2: f(rtd.sigmaTheta2), nTanks: f(rtd.nTanks), tFirst_s: f(rtd.tFirst), outlets: rtd.outlets.map((o) => `${o.label} ${f(o.frac * 100)}%: tMean/tau ${f(o.tMean / rtd.tau)}, first ${f(o.tFirst)} s`), t10: f(rtd.t10 / rtd.tau), t50: f(rtd.t50 / rtd.tau), t90: f(rtd.t90 / rtd.tau), Epeak: f(rtd.Epeak), thPeak: f(rtd.thPeak), mixedFraction: f(rtd.mixedFraction), ageAvg_over_tau: f(rtd.ageAvg / rtd.tau, 4), ageMax_over_tau: f(rtd.ageMax / rtd.tau, 4), stagnant: f(rtd.stagnantFraction), steps: rtd.t.length },
    settling: { vt_mm_s: f(s.vt * 1000), ReP: f(s.ReP), nRZ: f(s.nRZ), cv: f(s.cv), Njs_rpm: f(s.Njs * 60), ratio: f(s.ratio), S: f(s.S) },
    solids: so && { conv: so.converged, iters: so.iters, rej: so.rejects, res: f(so.residual), closure: f(so.closure, 4), accum: f(so.accumulation), solidsResTime_h: so.solidsResTime == null ? null : f(so.solidsResTime / 3600), bedFrac: f(so.bedFraction), bedMax_m: f(so.bedDepthMax), bedAtImp: so.bedAtImpeller, bedAtOutlets: so.bedAtOutlets, outlets: so.outlets.map((o) => `${o.name}: ${f(o.ratio)}x feed, ${f(o.share * 100)}% of solids`), cloud: f(so.cloudHeight), cMax: f(so.cMax), ring: so.ring && { topPeak: f(so.ring.topPeak), deposit: so.ring.deposit, kg: f(so.ring.depositKg), uStar: f(so.ring.uStarMin), uStarCrit: f(so.ring.uStarCrit), wallAbove: f(so.ring.wallAbove), wallBelow: f(so.ring.wallBelow) }, tubeMean: so.tube && f(so.tube.mean) },
    state: r.suspension.label,
  };
  console.log(JSON.stringify(out, null, 1));
  let ok0 = true;
  // the combined mean, and the flow-weighted mean over the outlets, must both equal V/Q
  const split = rtd ? rtd.outlets.reduce((a, o) => a + o.frac * o.tMean, 0) / rtd.tau : 1;
  // at long-term steady state the discharge carries all the feed solids
  if (so && so.hasOutlet && so.converged && Math.abs(so.closure - 1) > 0.01) ok0 = false;
  let ok = ok0 && (r.g.noAgitator || (isFinite(h.Np) && h.Np > 0)) && (!rtd || (Math.abs(rtd.tMean / rtd.tau - 1) < 0.05 && Math.abs(split - 1) < 0.05));
  if (!ok) { console.error('SMOKE TEST FAILED'); process.exit(1); }
})().catch((e) => { console.error(e); process.exit(1); });
