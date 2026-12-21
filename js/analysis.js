/*
 * Post-processing on the time-averaged flow field:
 *   - impeller power / pumping numbers, circulation, stream function
 *   - residence time distribution (step tracer, implicit SDIRK2 on the frozen flow)
 *   - local mean age
 *   - solids distribution from a drift-flux (settling + turbulent dispersion) model
 *   - settling correlations (Schiller-Naumann, Richardson-Zaki, Zwietering)
 */
(function (G) {
  'use strict';
  const CSTR = (G.CSTR = G.CSTR || {});
  const pause = () => new Promise((r) => setTimeout(r, 0));
  const GRAV = 9.81, SC_T = 0.8, C_MAX = 0.6;

  // ---------- banded matrix helpers (no pivoting: the operators are diagonally dominant M-matrices)
  function bandLU(ab, N, b) {
    const w = 2 * b + 1;
    for (let k = 0; k < N; k++) {
      const piv = ab[k * w + b], iMax = Math.min(N - 1, k + b);
      for (let i = k + 1; i <= iMax; i++) {
        const l = ab[i * w + (k - i + b)] / piv;
        if (l === 0) continue;
        ab[i * w + (k - i + b)] = l;
        const ro = i * w - i + b, ko = k * w - k + b;
        for (let j = k + 1; j <= iMax; j++) ab[ro + j] -= l * ab[ko + j];
      }
    }
  }
  function bandSolve(ab, N, b, x) {
    const w = 2 * b + 1;
    for (let i = 1; i < N; i++) {
      let s = x[i];
      const ro = i * w - i + b;
      for (let j = Math.max(0, i - b); j < i; j++) s -= ab[ro + j] * x[j];
      x[i] = s;
    }
    for (let i = N - 1; i >= 0; i--) {
      let s = x[i];
      const ro = i * w - i + b, jMax = Math.min(N - 1, i + b);
      for (let j = i + 1; j <= jMax; j++) s -= ab[ro + j] * x[j];
      x[i] = s / ab[ro + i];
    }
  }
  function bandMul(ab, N, b, x, y) {
    const w = 2 * b + 1;
    for (let i = 0; i < N; i++) {
      let s = 0;
      const ro = i * w - i + b, j0 = Math.max(0, i - b), j1 = Math.min(N - 1, i + b);
      for (let j = j0; j <= j1; j++) s += ab[ro + j] * x[j];
      y[i] = s;
    }
  }

  /**
   * Finite-volume transport operator (first-order upwind + diffusion), per radian.
   * Returns A (banded), the inlet source vector for unit inlet concentration and the outlet faces [cell, flux, outlet index].
   * slip: optional downward settling velocity (>= 0) at interior z-faces. Settling is a separate flux,
   * always taken from the cell above, so its upwind direction never flips with the liquid flow.
   */
  function buildOperator(f, Dc, slip, extra) {
    const { Nr, Nz, rc, rf, u, w, g } = f, NU = Nr + 1, dr = g.dr, dz = g.dz;
    const N = Nr * Nz, b = Nr, wd = 2 * b + 1;
    const ab = new Float64Array(N * wd), src = new Float64Array(N), outlets = [];
    const add = (r, c, val) => { ab[r * wd + (c - r + b)] += val; };
    const tubeFace = g.tubeFace, solid = g.solid;
    for (let j = 0; j < Nz; j++) for (let i = 1; i < Nr; i++) {
      if (tubeFace && tubeFace[j * NU + i]) continue; // no transport through a draft tube wall
      const R = j * Nr + i, L = R - 1;
      if (solid && (solid[L] || solid[R])) continue; // nor into the deflector ring
      const F = u[j * NU + i] * rf[i] * dz, D = (0.5 * (Dc[L] + Dc[R]) * rf[i] * dz) / dr;
      const fp = Math.max(F, 0), fm = Math.max(-F, 0);
      add(L, L, fp + D); add(L, R, -fm - D); add(R, R, fm + D); add(R, L, -fp - D);
    }
    for (let j = 1; j < Nz; j++) for (let i = 0; i < Nr; i++) {
      const Up = j * Nr + i, Lo = Up - Nr;
      if (solid && (solid[Lo] || solid[Up])) continue;
      const F = w[Up] * rc[i] * dr, D = (0.5 * (Dc[Lo] + Dc[Up]) * rc[i] * dr) / dz;
      const fp = Math.max(F, 0), fm = Math.max(-F, 0);
      add(Lo, Lo, fp + D); add(Lo, Up, -fm - D); add(Up, Up, fm + D); add(Up, Lo, -fp - D);
      if (slip && slip[Up] > 0) { const S = slip[Up] * rc[i] * dr; add(Up, Up, S); add(Lo, Up, -S); }
    }
    for (let i = 0; i < Nr; i++) {
      const wt = w[Nz * Nr + i];
      if (wt < 0) src[(Nz - 1) * Nr + i] += -wt * rc[i] * dr;
    }
    g.outlets.forEach((o, k) => {
      if (o.loc === 'cone') {
        // cone bottom opening: carried out by the liquid, and solids also settle out (slip of the bottom row)
        for (let i = 0; i < g.cone.nOut; i++) {
          const a = rc[i] * dr, F = (-w[i] + (slip ? slip[i] : 0)) * a;
          if (F > 0) { add(i, i, F); outlets.push([i, F, k]); }
        }
        return;
      }
      for (let j = o.j0; j < o.j1; j++) {
        const uo = u[j * NU + Nr];
        if (uo > 0) { const c = j * Nr + Nr - 1, F = uo * rf[Nr] * dz; add(c, c, F); outlets.push([c, F, k]); }
      }
    });
    if (solid) for (let c = 0; c < N; c++) if (solid[c]) add(c, c, 1); // solid cells: c = 0
    // extra one-way fluxes [from, to, coefficient], e.g. solids sliding down the ring's sloped top
    if (extra) for (const [a, t, k] of extra) { add(a, a, k); add(t, a, -k); }
    return { ab, src, outlets, N, b };
  }

  function volumes(f) {
    const { Nr, Nz, rc, g } = f, V = new Float64Array(Nr * Nz);
    for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) V[j * Nr + i] = g.solid && g.solid[j * Nr + i] ? 0 : rc[i] * g.dr * g.dz;
    return V;
  }

  // ---------- hydrodynamic summary
  function hydro(f) {
    const { Nr, Nz, rc, rf, u, w, v, g } = f, NU = Nr + 1, dr = g.dr, dz = g.dz;
    const out = {};
    // per impeller: power from torque, discharge flow out of the swept volume
    out.impellers = g.imps.map((m, k) => {
      const fi = f.imps[k];
      let q = 0;
      for (let j = fi.jLo; j < fi.jHi; j++) { const x = u[j * NU + fi.iTip]; if (x > 0) q += x * rf[fi.iTip] * dz; }
      for (let i = 0; i < fi.iTip; i++) {
        const a = rc[i] * dr, wt = w[fi.jHi * Nr + i], wb = w[fi.jLo * Nr + i];
        if (wt > 0) q += wt * a;
        if (wb < 0) q -= wb * a;
      }
      const power = Math.max(0, fi.torque * g.omega * g.rho), Qimp = 2 * Math.PI * q;
      return {
        label: m.label, typeLabel: m.imp.label, D: m.D, C: m.C, power, Qimp,
        Np: power / (g.rho * Math.pow(g.N, 3) * Math.pow(m.D, 5)), Nq: Qimp / (g.N * Math.pow(m.D, 3)),
        typNp: m.imp.np, typNq: m.imp.nq,
      };
    });
    out.power = Math.max(0, f.torque * g.omega * g.rho);
    out.Qimp = out.impellers.reduce((a, m) => a + m.Qimp, 0);
    if (g.noAgitator) { out.Np = NaN; out.typNp = NaN; out.Nq = NaN; }
    else {
      // overall power number referred to the lower impeller diameter
      out.Np = out.power / (g.rho * Math.pow(g.N, 3) * Math.pow(g.D, 5));
      out.typNp = out.impellers.reduce((a, m) => a + m.typNp * Math.pow(m.D / g.D, 5), 0);
      out.Nq = out.Qimp / (g.N * Math.pow(g.D, 3));
    }
    // stream function at grid nodes: psi = integral of r*w dr
    const psi = new Float64Array((Nr + 1) * (Nz + 1));
    let pmin = 0, pmax = 0;
    for (let j = 0; j <= Nz; j++) for (let i = 0; i < Nr; i++) {
      const val = psi[j * NU + i] + w[j * Nr + i] * rc[i] * dr;
      psi[j * NU + i + 1] = val;
      if (val < pmin) pmin = val;
      if (val > pmax) pmax = val;
    }
    out.psi = psi; out.psiMin = pmin; out.psiMax = pmax;
    out.Qcirc = 2 * Math.PI * Math.max(pmax, -pmin); // strongest circulation loop
    out.tCirc = g.V / Math.max(out.Qcirc, 1e-12);
    const speed = new Float64Array(Nr * Nz), ucArr = new Float64Array(Nr * Nz), wcArr = new Float64Array(Nr * Nz);
    let sMax = 0, vMax = 0, sAvg = 0, vAvg = 0, vol = 0, nutAvg = 0;
    for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) {
      const c = j * Nr + i, uc = 0.5 * (u[j * NU + i] + u[j * NU + i + 1]), wc = 0.5 * (w[c] + w[c + Nr]);
      ucArr[c] = uc; wcArr[c] = wc;
      const s = Math.hypot(uc, wc);
      speed[c] = s;
      if (s > sMax) sMax = s;
      if (Math.abs(v[c]) > vMax) vMax = Math.abs(v[c]);
      if (g.solid && g.solid[c]) continue;
      sAvg += s * rc[i]; vAvg += Math.abs(v[c]) * rc[i]; nutAvg += f.nut[c] * rc[i]; vol += rc[i];
    }
    out.speed = speed; out.uc = ucArr; out.wc = wcArr;
    out.speedMax = sMax; out.swirlMax = vMax; out.speedAvg = sAvg / vol; out.swirlAvg = vAvg / vol;
    out.nutRatio = nutAvg / vol / g.nu;
    out.pv = out.power / g.V;
    out.regime = g.noAgitator ? 'no agitator' : g.Re < 10 ? 'laminar' : g.Re < 1e4 ? 'transitional' : 'turbulent';
    // Grenville blend-time correlation (turbulent, baffled)
    out.blend95 = (5.2 * Math.pow(g.T, 1.5) * Math.pow(g.H, 0.5)) / (Math.pow(Math.max(out.Np, 1e-6), 1 / 3) * g.N * g.D * g.D);
    out.blendValid = !g.noAgitator && g.Re > 6400 && g.nBaf > 0 && !g.tubes.length && !g.cone;
    // upward velocity along the wall, over the ring's radial span, just below and just above it
    if (g.ring) {
      const rg = g.ring, band = Math.max(2, Math.round((0.15 * g.H) / dz));
      const maxUp = (j0, j1) => { let m = 0; for (let j = Math.max(0, j0); j < Math.min(Nz, j1); j++) for (let i = rg.iIn; i < Nr; i++) if (!g.solid[j * Nr + i]) m = Math.max(m, wcArr[j * Nr + i]); return m; };
      out.ringUpBelow = maxUp(rg.jLo - band, rg.jLo);
      out.ringUpAbove = maxUp(rg.jTop, rg.jTop + band);
    }
    // net axial flow through each draft tube at mid-height (negative = downward)
    out.tubeFlows = g.tubes.map((t) => {
      const jm = Math.round(0.5 * (t.jw0 + t.jw1));
      let q = 0;
      for (let i = 0; i < t.iw; i++) q += w[jm * Nr + i] * rc[i] * dr;
      return 2 * Math.PI * q;
    });
    out.Qdt = out.tubeFlows[0];
    return out;
  }

  // ---------- residence time distribution
  async function rtd(f, hy, hooks) {
    const g = f.g, N = f.Nr * f.Nz;
    const Dc = new Float64Array(N);
    for (let c = 0; c < N; c++) Dc[c] = f.nut[c] / SC_T + 1e-9;
    const op = buildOperator(f, Dc, null), b = op.b, wd = 2 * b + 1, V = volumes(f);
    const nOut = g.outlets.length, Qk = new Float64Array(nOut);
    let Qp = 0;
    for (const o of op.outlets) { Qp += o[1]; Qk[o[2]] += o[1]; }

    // local mean age: A a = V
    const lu = op.ab.slice();
    bandLU(lu, N, b);
    const age = V.slice();
    bandSolve(lu, N, b, age);
    await pause();

    const tau = g.tau, gam = 1 - Math.SQRT1_2;
    let dt = Math.min(tau / 3000, hy.tCirc / 40), t = 0;
    const y = new Float64Array(N), k1 = new Float64Array(N), k2 = new Float64Array(N), tmp = new Float64Array(N), Ay = new Float64Array(N);
    const ts = [0], Fs = [0], Fk = g.outlets.map(() => [0]), fo = new Float64Array(nOut);
    const m = new Float64Array(N * wd);
    const factor = () => {
      for (let q = 0; q < m.length; q++) m[q] = gam * dt * op.ab[q];
      for (let c = 0; c < N; c++) m[c * wd + b] += V[c];
      bandLU(m, N, b);
    };
    factor();
    let inStage = 0, guard = 0;
    while (t < 6 * tau && guard++ < 4000) {
      bandMul(op.ab, N, b, y, Ay);
      for (let c = 0; c < N; c++) k1[c] = op.src[c] - Ay[c];
      bandSolve(m, N, b, k1);
      for (let c = 0; c < N; c++) tmp[c] = y[c] + (1 - gam) * dt * k1[c];
      bandMul(op.ab, N, b, tmp, Ay);
      for (let c = 0; c < N; c++) k2[c] = op.src[c] - Ay[c];
      bandSolve(m, N, b, k2);
      for (let c = 0; c < N; c++) y[c] += dt * ((1 - gam) * k1[c] + gam * k2[c]);
      t += dt;
      let Fo = 0;
      fo.fill(0);
      for (const o of op.outlets) { Fo += o[1] * y[o[0]]; fo[o[2]] += o[1] * y[o[0]]; }
      ts.push(t); Fs.push(Math.min(1, Math.max(0, Fo / Qp)));
      for (let k = 0; k < nOut; k++) Fk[k].push(Math.min(1, Math.max(0, fo[k] / Qk[k])));
      if (++inStage >= 14 && dt < tau / 60) { dt = Math.min(dt * 2, tau / 60); inStage = 0; factor(); }
      if (guard % 40 === 0) {
        if (hooks.cancelled && hooks.cancelled()) throw new Error('cancelled');
        if (hooks.progress) hooks.progress(Math.min(1, t / (6 * tau)), 'Tracing residence time');
        await pause();
      }
    }
    let ageAvg = 0, ageMax = 0, vol = 0;
    for (let c = 0; c < N; c++) { ageAvg += age[c] * V[c]; vol += V[c]; if (age[c] > ageMax) ageMax = age[c]; }
    ageAvg /= vol;
    let stag = 0;
    for (let c = 0; c < N; c++) if (age[c] > 1.25 * ageAvg) stag += V[c];
    return Object.assign(curveStats(ts, Fs, tau), {
      outlets: g.outlets.map((o, k) => Object.assign(curveStats(ts, Fk[k], tau), { name: o.name, label: o.label, kind: o.kind, frac: o.frac })),
      age, ageAvg, ageMax, stagnantFraction: stag / vol, tau,
    });
  }

  /** Statistics of a step-response curve F(t): moments, quantiles, E(theta). */
  function curveStats(ts, Fs, tau) {
    // moments of the washout curve 1 - F, with an exponential tail beyond the simulated window
    const n = ts.length;
    let m0 = 0, m1 = 0;
    for (let q = 1; q < n; q++) {
      const h = ts[q] - ts[q - 1], a = 1 - Fs[q - 1], c = 1 - Fs[q];
      m0 += 0.5 * h * (a + c);
      m1 += 0.5 * h * (a * ts[q - 1] + c * ts[q]);
    }
    // late-time decay constant from a log-linear fit over theta in [1, 4]
    let sx = 0, sy = 0, sxx = 0, sxy = 0, cnt = 0;
    for (let q = 0; q < n; q++) {
      const th = ts[q] / tau, r = 1 - Fs[q];
      if (th >= 1 && th <= 4 && r > 1e-6) { const ly = Math.log(r); sx += th; sy += ly; sxx += th * th; sxy += th * ly; cnt++; }
    }
    const slope = cnt > 2 ? (cnt * sxy - sx * sy) / (cnt * sxx - sx * sx) : -1;
    const tailTau = -tau / slope, rEnd = 1 - Fs[n - 1], tEnd = ts[n - 1];
    m0 += rEnd * tailTau;
    m1 += rEnd * tailTau * (tEnd + tailTau);
    const tMean = m0, variance = Math.max(0, 2 * m1 - m0 * m0);
    const quant = (level) => {
      for (let q = 1; q < n; q++) if (Fs[q] >= level) return ts[q - 1] + ((level - Fs[q - 1]) / Math.max(Fs[q] - Fs[q - 1], 1e-30)) * (ts[q] - ts[q - 1]);
      return NaN;
    };
    // E(theta) at interval midpoints
    const thE = [], E = [];
    let Epeak = 0, thPeak = 0;
    for (let q = 1; q < n; q++) {
      const e = ((Fs[q] - Fs[q - 1]) / (ts[q] - ts[q - 1])) * tau, th = (0.5 * (ts[q] + ts[q - 1])) / tau;
      thE.push(th); E.push(e);
      if (e > Epeak) { Epeak = e; thPeak = th; }
    }
    return {
      t: ts, F: Fs, thE, E, tMean, variance, sigmaTheta2: variance / (tMean * tMean), nTanks: (tMean * tMean) / Math.max(variance, 1e-30),
      tFirst: quant(0.001), t10: quant(0.1), t50: quant(0.5), t90: quant(0.9), Epeak, thPeak, mixedFraction: -1 / slope,
    };
  }

  // ---------- particle settling correlations
  // terminal settling velocity (Schiller-Naumann drag), particle Reynolds number and Richardson-Zaki exponent
  function terminal(d, dRho, rhoL, mu) {
    let vt = (GRAV * Math.abs(dRho) * d * d) / (18 * mu); // Stokes start
    for (let it = 0; it < 60; it++) {
      const re = Math.max((rhoL * vt * d) / mu, 1e-12);
      const cd = re < 1000 ? (24 / re) * (1 + 0.15 * Math.pow(re, 0.687)) : 0.44;
      const vNew = Math.sqrt((4 * GRAV * Math.abs(dRho) * d) / (3 * cd * rhoL));
      if (Math.abs(vNew - vt) < 1e-10 * vt) { vt = vNew; break; }
      vt = 0.5 * (vt + vNew);
    }
    const ReP = (rhoL * vt * d) / mu;
    return { vt: vt * Math.sign(dRho), ReP, nRZ: (2.35 * (2 + 0.175 * Math.pow(ReP, 0.75))) / (1 + 0.175 * Math.pow(ReP, 0.75)) };
  }

  function settling(g) {
    const p = g.p, rhoS = p.rhoS, rhoL = g.rho, x = Math.min(0.7, Math.max(0, p.wt / 100));
    const out = { x, active: x > 0 && g.psd.length > 0 && rhoS !== rhoL, psd: g.psd.length > 1 };
    out.cv = x / rhoS / (x / rhoS + (1 - x) / rhoL);
    const dRho = rhoS - rhoL;
    out.dRho = dRho;
    // size classes (finest first), each with its share of the feed solids volume
    out.classes = g.psd.map(({ d, w }) => Object.assign({ d, w, cv: out.cv * w }, terminal(d, dRho, rhoL, g.mu)));
    out.classes.forEach((cl) => { cl.vHind = cl.vt * Math.pow(1 - out.cv, cl.nRZ); });
    const fine = out.classes[0], coarse = out.classes[out.classes.length - 1];
    // single figures describe the coarsest size (it sets settling, beds and deposits); a distribution also has ranges
    out.d = coarse.d; out.vt = coarse.vt; out.ReP = coarse.ReP; out.nRZ = coarse.nRZ; out.vHind = coarse.vHind;
    out.settleTime = fine.vHind > 0 ? g.H / fine.vHind : Infinity; // until the finest size has settled
    out.settleTimeCoarse = coarse.vHind > 0 ? g.H / coarse.vHind : Infinity;
    out.dMean = g.dMean;
    // Zwietering just-suspended speed (computed once in derive, where it can also set the speed)
    out.S = g.js.S;
    out.Njs = g.js.Njs;
    out.ratio = g.noAgitator ? 0 : out.Njs > 0 ? g.N / out.Njs : Infinity;
    out.rhoSlurry = 1 / (x / rhoS + (1 - x) / rhoL);
    out.rhoS = rhoS;
    return out;
  }

  // ---------- solids distribution: steady drift-flux balance at fixed inventory
  /**
   * Long-term steady solids distribution (drift-flux: settling against turbulent dispersion).
   * Continuous: feed slurry at the stated concentration; the tank inventory, any settled bed and the
   * discharge concentrations are results, and at steady state the discharge carries all the feed solids.
   * Batch: the stated loading is the fixed inventory.
   * Solved by implicit pseudo-time stepping from a tank full of feed slurry, with the step grown as the
   * solution settles (switched evolution relaxation), until the distribution stops changing.
   */
  async function solids(f, hy, st, hooks) {
    const g = f.g, { Nr, Nz, rc } = f, N = Nr * Nz;
    if (!st.active || st.vt <= 0) return null;
    const V = volumes(f), Dc = new Float64Array(N);
    for (let c = 0; c < N; c++) Dc[c] = f.nut[c] / SC_T + 1e-9;
    const cont = g.Q > 0, cRef = st.cv;
    // one concentration field per size class; settling of each is hindered by, and packing limited by, the total
    const classes = st.classes, K = classes.length;
    const ck = classes.map((cl) => new Float64Array(N).fill(cl.cv)), nk = classes.map(() => new Float64Array(N));
    const cv = new Float64Array(N).fill(cRef), slip = new Float64Array(N + Nr), hSlip = new Float64Array(N + Nr), rhs = new Float64Array(N);
    const sumClasses = (src, dst) => { dst.fill(0); for (const a of src) for (let c = 0; c < N; c++) dst[c] += a[c]; };
    let vol = 0;
    for (let c = 0; c < N; c++) vol += V[c];
    const nOut = g.outlets.length, fk = new Float64Array(nOut), coneOut = g.outlets.some((o) => o.loc === 'cone');
    const fkK = classes.map(() => new Float64Array(nOut)), finK = new Float64Array(K), closeK = new Float64Array(K).fill(1);
    const tSettle = g.H / st.vt, MAX_IT = 600, RES_TOL = 2e-4, CLOSE_TOL = 2e-3;
    // packing factor on settling into the cell below: 1 when it has room, falling to 0 at packing;
    // RAMP is the width of the transition
    const RAMP = 0.1 * C_MAX, room = (c) => Math.min(1, Math.max(0, (C_MAX - c) / RAMP));
    const dtMin = 1e-6 * Math.min(hy.tCirc, tSettle);
    let dtp = Math.min(hy.tCirc, tSettle), resPrev = Infinity, res = Infinity, closure = 1, fin = 0, it = 0, converged = false, rejects = 0;
    while (it < MAX_IT && dtp > dtMin) {
      it++;
      for (let k = 0; k < K; k++) {
        const cl = classes[k], c_k = ck[k];
        for (let j = 1; j < Nz; j++) for (let i = 0; i < Nr; i++) {
          const up = j * Nr + i;
          hSlip[up] = cl.vt * Math.pow(Math.max(0, 1 - cv[up]), cl.nRZ); // hindered settling velocity of this size
          slip[up] = hSlip[up] * room(cv[up - Nr]);
        }
        if (coneOut) for (let i = 0; i < g.cone.nOut; i++) slip[i] = cl.vt * Math.pow(Math.max(0, 1 - cv[i]), cl.nRZ);
        // solids landing on a cone wall or ring top steeper than the angle of repose slide inward, cell by cell
        const slides = g.slides.length ? g.slides.map(([from, to, i]) => [from, to, hSlip[from] * room(cv[to]) * rc[i] * g.dr]) : null;
        const op = buildOperator(f, Dc, slip, slides), b = op.b, wd = 2 * b + 1;
        finK[k] = 0;
        for (let c = 0; c < N; c++) {
          finK[k] += op.src[c] * cl.cv;
          op.ab[c * wd + b] += V[c] / dtp;
          rhs[c] = (V[c] / dtp) * c_k[c] + op.src[c] * cl.cv;
        }
        // Newton linearisation of the packing factor in the concentration of the cell below, so a step
        // cannot overfill a cell: the settling flux falls by G per unit rise in c_below (keeps an M-matrix)
        for (let j = 1; j < Nz; j++) for (let i = 0; i < Nr; i++) {
          const up = j * Nr + i, lo = up - Nr, x = (C_MAX - cv[lo]) / RAMP;
          if (x <= 0 || x >= 1 || (g.solid && (g.solid[up] || g.solid[lo]))) continue;
          const G = (hSlip[up] / RAMP) * rc[i] * g.dr * c_k[up];
          if (G <= 0) continue;
          op.ab[lo * wd + b] += G; rhs[lo] += G * c_k[lo];
          op.ab[up * wd] -= G; rhs[up] -= G * c_k[lo];
        }
        bandLU(op.ab, N, b);
        bandSolve(op.ab, N, b, rhs);
        const nv = nk[k];
        for (let c = 0; c < N; c++) nv[c] = Math.max(rhs[c], 0);
        fkK[k].fill(0);
        for (const o of op.outlets) fkK[k][o[2]] += o[1] * nv[o[0]];
      }
      // reject a step that overfills a cell and retry with a shorter one
      let cMaxNew = 0;
      for (let c = 0; c < N; c++) { let t = 0; for (let k = 0; k < K; k++) t += nk[k][c]; if (t > cMaxNew) cMaxNew = t; }
      if (cMaxNew > 1.05 * C_MAX) { dtp *= 0.3; rejects++; continue; }
      let dm = 0;
      for (let k = 0; k < K; k++) { const a = ck[k], b2 = nk[k]; for (let c = 0; c < N; c++) dm += V[c] * Math.abs(b2[c] - a[c]); a.set(b2); }
      sumClasses(ck, cv);
      fin = 0; fk.fill(0);
      let fo = 0;
      for (let k = 0; k < K; k++) {
        fin += finK[k];
        let fok = 0;
        for (let o = 0; o < nOut; o++) { fk[o] += fkK[k][o]; fok += fkK[k][o]; }
        fo += fok;
        closeK[k] = cont && finK[k] > 0 ? fok / finK[k] : 1;
      }
      // residual: how fast solids are still being redistributed, relative to the feed rate (or, in batch, the settling turnover)
      res = dm / dtp / (cont ? fin : (vol * cRef) / tSettle);
      closure = cont ? fo / fin : 1;
      if (hooks.trace) hooks.trace({ it, dtp, res, closure, cMax: cMaxNew, rejects });
      if (it > 3 && res < RES_TOL && closeK.every((x) => Math.abs(x - 1) < CLOSE_TOL)) { converged = true; break; }
      // grow the step while the residual falls or holds steady (a bed still filling); shrink it if the residual jumps
      const ratio = resPrev / res;
      dtp = Math.min(1e10, dtp * (ratio >= 0.8 ? Math.min(3, Math.max(1.25, ratio)) : Math.max(0.5, ratio)));
      resPrev = res;
      if (it % 4 === 0) {
        if (hooks.cancelled && hooks.cancelled()) throw new Error('cancelled');
        if (hooks.progress) hooks.progress(Math.min(1, Math.max(it / MAX_IT, Math.log(1 / Math.max(res, 1e-12)) / Math.log(1 / RES_TOL))), 'Solving long-term solids balance');
        await pause();
      }
    }

    // ---- summary
    let mean = 0, var_ = 0, cMaxV = 0, bottomMax = 0, lowMass = 0, bedVol = 0, ringDep = 0;
    for (let c = 0; c < N; c++) mean += cv[c] * V[c];
    mean /= vol;
    const prof = new Float64Array(Nz), BED = 0.85 * C_MAX;
    for (let j = 0; j < Nz; j++) {
      let s = 0, a = 0;
      for (let i = 0; i < Nr; i++) {
        const c = j * Nr + i;
        if (g.solid && g.solid[c]) continue;
        s += cv[c] * rc[i]; a += rc[i];
        var_ += (cv[c] - mean) * (cv[c] - mean) * V[c];
        if (cv[c] > cMaxV) cMaxV = cv[c];
        if (j === g.jFloor[i] && cv[c] > bottomMax) bottomMax = cv[c];
        if ((j + 0.5) / Nz <= 0.1) lowMass += cv[c] * V[c];
        if (cv[c] >= BED) { if (g.ring && i >= g.ring.iIn && j >= g.ring.jLo) ringDep += V[c]; else bedVol += V[c]; }
      }
      prof[j] = a > 0 ? s / a / cRef : 0;
    }
    // settled bed: packed cells connected to the floor, column by column
    const bedH = new Float64Array(Nr);
    let bedMax = 0;
    // (bedH is the height of the bed's top above the tank bottom; on a cone it starts at the column's floor)
    for (let i = 0; i < Nr; i++) {
      let j = g.jFloor[i];
      while (j < Nz && cv[j * Nr + i] >= BED) j++;
      bedH[i] = j > g.jFloor[i] ? j * g.dz : 0;
      if (j > g.jFloor[i]) bedMax = Math.max(bedMax, (j - g.jFloor[i]) * g.dz);
    }
    const lowImp = g.imps[0];
    let bedAtImpeller = false;
    if (lowImp) for (let i = 0; i < Nr; i++) if (rc[i] <= lowImp.rTip && bedH[i] > lowImp.zLo) bedAtImpeller = true;
    const bedAtOutlets = g.outlets.filter((o) => (o.loc === 'cone' ? bedH[0] > 0 : bedH[Nr - 1] > o.j0 * g.dz)).map((o) => o.name);
    let cloud = 0;
    for (let j = Nz - 1; j >= 0; j--) if (prof[j] >= 0.5) {
      cloud = j === Nz - 1 ? 1 : (j + 0.5 + (prof[j] - 0.5) / Math.max(prof[j] - prof[j + 1], 1e-12)) / Nz;
      break;
    }
    // deflector ring: solids resting on its top; the zone above it; inside the draft tube or stilling well
    const zoneMean = (test) => { let m = 0, v = 0; for (let c = 0; c < N; c++) if (V[c] > 0 && test(c % Nr, Math.floor(c / Nr))) { m += cv[c] * V[c]; v += V[c]; } return v > 0 ? m / v / cRef : NaN; };
    let ring = null, tube = null;
    if (g.ring) {
      let top = 0;
      for (const { i, jHi } of g.ring.cols) if (jHi < Nz) top = Math.max(top, cv[jHi * Nr + i]);
      // near-wall zone over the ring's span, 0.15 H tall, just above its top: where a stilling-well mouth near the wall would sit
      const band = Math.max(2, Math.round((0.15 * g.H) / g.dz)), rg = g.ring;
      ring = Object.assign(ringTop(f, st, top / cRef), {
        topPeak: top / cRef, packedOnTop: ringDep > 0,
        wallAbove: zoneMean((i, j) => i >= rg.iIn && j >= rg.jTop && j < rg.jTop + band),
        wallBelow: zoneMean((i, j) => i >= rg.iIn && j < rg.jLo && j >= rg.jLo - band),
      });
      if (ring.packedOnTop) ring.deposit = true;
    }
    // ---- each size class: its hold-up, axial profile and how it leaves through each outlet
    const sizes = classes.map((cl, k) => {
      let m = 0;
      for (let c = 0; c < N; c++) m += ck[k][c] * V[c];
      const prof_k = new Float64Array(Nz);
      for (let j = 0; j < Nz; j++) {
        let s2 = 0, a = 0;
        for (let i = 0; i < Nr; i++) { const c = j * Nr + i; if (g.solid && g.solid[c]) continue; s2 += ck[k][c] * rc[i]; a += rc[i]; }
        prof_k[j] = a > 0 && cl.cv > 0 ? s2 / a / cl.cv : 0;
      }
      const out = fkK[k].reduce((a, b) => a + b, 0);
      return {
        d: cl.d, w: cl.w, vt: cl.vt, accumulation: m / vol / cl.cv, profile: prof_k, closure: closeK[k],
        outlets: g.outlets.map((o, q) => ({ share: out > 0 ? fkK[k][q] / out : NaN, ratio: finK[k] > 0 ? fkK[k][q] / (o.frac * finK[k]) : NaN })),
      };
    });
    // partition curve: the share of each size reporting to the outlet that takes the coarse solids, against
    // that outlet's share of the liquid (the water split, which the finest solids follow)
    let partition = null;
    if (cont && nOut === 2) {
      const p1 = sizes.map((z) => z.outlets[0].share);
      const coarse = p1[p1.length - 1] >= p1[0] ? 0 : 1;
      const P = sizes.map((z) => z.outlets[coarse].share), Rf = g.outlets[coarse].frac;
      const Pc = P.map((x) => Math.min(1, Math.max(0, (x - Rf) / (1 - Rf))));
      const logD = sizes.map((z) => Math.log(z.d));
      // size at which a curve crosses a level, interpolated in log(size); null if it does not cross
      const cut = (Y, level) => {
        for (let k = 0; k + 1 < Y.length; k++) {
          const a = Y[k] - level, b = Y[k + 1] - level;
          if (a === 0) return sizes[k].d;
          if (a * b < 0) return Math.exp(logD[k] + (a / (a - b)) * (logD[k + 1] - logD[k]));
        }
        return Y.length && Y[Y.length - 1] === level ? sizes[Y.length - 1].d : null;
      };
      const d50 = cut(P, 0.5), d50c = cut(Pc, 0.5), d25c = cut(Pc, 0.25), d75c = cut(Pc, 0.75);
      partition = {
        coarse, outlet: g.outlets[coarse], other: g.outlets[1 - coarse], sizes: sizes.map((z) => z.d), P, Pc, Rf, d50, d50c, d25c, d75c,
        imperfection: d25c && d75c && d50c ? (d75c - d25c) / (2 * d50c) : null,
        below: P.every((x) => x > 0.5), above: P.every((x) => x < 0.5),
      };
    }
    const tubes = g.tubes.map((t) => ({ mean: zoneMean((i, j) => i < t.iw && j >= t.jw0 && j < t.jw1) }));
    tube = tubes[0] || null;
    return {
      ring, tube, tubes, cone: g.cone ? coneWall(f, st, cv, cRef) : null, sizes, partition,
      cv, cRef, refIsFeed: cont, cPack: C_MAX, profile: prof, cloudHeight: Math.min(1, cloud),
      mean, accumulation: mean / cRef, inventoryKg: mean * g.V * st.rhoS,
      solidsResTime: cont ? (mean * g.V) / (g.Q * cRef) : null,
      rsd: Math.sqrt(var_ / vol) / Math.max(mean, 1e-30), cMax: cMaxV, bottomMax, bottomRatio: bottomMax / cRef,
      lowMassFraction: lowMass / (mean * vol),
      bedFraction: bedVol / vol, bedDepthAvg: (bedVol / vol) * g.H, bedDepthMax: bedMax, bedAtImpeller, bedAtOutlets,
      hasOutlet: cont, closure,
      outlets: g.outlets.map((o, k) => ({ name: o.name, label: o.label, kind: o.kind, frac: o.frac, ratio: fk[k] / (o.frac * fin), share: fk[k] / fin })),
      iters: it, rejects, converged, residual: res, packed: cMaxV > 0.9 * C_MAX,
    };
  }

  /**
   * Whether solids stay on the deflector ring's top. They slide off a top steeper than the angle of
   * repose. On a shallower top a deposit forms unless the flow over it can lift particles (Shields
   * criterion, Soulsby-Whitehouse threshold); a deposit grows into a wedge at the angle of repose.
   */
  // Shields threshold friction velocity for lifting a resting particle (Soulsby-Whitehouse)
  function uStarCritical(g, st) {
    const nu = g.nu, s = st.rhoS / g.rho;
    const Dstar = st.d * Math.pow(((s - 1) * GRAV) / (nu * nu), 1 / 3);
    const shields = 0.3 / (1 + 1.2 * Dstar) + 0.055 * (1 - Math.exp(-0.02 * Dstar));
    return Math.sqrt(Math.max(0, shields * (s - 1) * GRAV * st.d));
  }
  // friction velocity over a surface, from the speed (including swirl) in the cell resting on it
  function uStarAt(f, j, i) {
    const g = f.g, Nr = g.Nr, NU = Nr + 1, nu = g.nu, c = j * Nr + i;
    const uc = 0.5 * (f.u[j * NU + i] + f.u[j * NU + i + 1]), wc = 0.5 * (f.w[c] + f.w[c + Nr]);
    const U = Math.hypot(uc, wc, f.v[c]), y = 0.5 * g.dz;
    return Math.max(Math.sqrt((nu * U) / y), U * Math.sqrt(0.0225 * Math.pow(Math.max((U * y) / nu, 1e-9), -0.25)));
  }

  /**
   * Solids on a cone wall shallower than the angle of repose: where the flow over it cannot lift them
   * (Shields), they stay. Returns the share of the cone's wall area where that happens with solids present.
   */
  function coneWall(f, st, cv, cRef) {
    const g = f.g, Nr = g.Nr, uStarCrit = uStarCritical(g, st);
    let area = 0, held = 0, uStarMin = Infinity;
    for (let i = 0; i < Nr; i++) {
      const j = g.jFloor[i];
      if (j < 1 || j >= g.Nz) continue;
      const a = f.rc[i], uS = uStarAt(f, j, i);
      area += a; uStarMin = Math.min(uStarMin, uS);
      if (!g.cone.slides && uS < uStarCrit && cv[j * Nr + i] > 1e-3 * cRef) held += a;
    }
    return { slides: g.cone.slides, uStarMin, uStarCrit, depositFraction: area > 0 ? held / area : 0 };
  }

  function ringTop(f, st, topPeak) {
    const g = f.g, rg = g.ring, uStarCrit = uStarCritical(g, st);
    let uStarMin = Infinity;
    for (const { i, jHi } of rg.cols) if (jHi < g.Nz) uStarMin = Math.min(uStarMin, uStarAt(f, jHi, i));
    const reached = topPeak > 1e-3, scoured = uStarMin >= uStarCrit;
    const deposit = !rg.slides && reached && !scoured;
    // wedge between the ring top (angle a) and a repose-angle surface through the inner edge, round the tank
    const w = rg.w, area = 0.5 * w * w * Math.max(0, Math.tan((rg.repose * Math.PI) / 180) - rg.tanA);
    const depositKg = deposit ? area * 2 * Math.PI * (g.R - w / 3) * C_MAX * st.rhoS : 0;
    return { uStarMin, uStarCrit, scoured, reached, deposit, depositKg };
  }

  function suspensionState(st, sol, hy, noAgitator) {
    if (!st.active) return { level: 'none', label: 'No solids' };
    if (st.vt <= 0) return { level: 'ok', label: 'Buoyant or neutrally buoyant particles: no settling' };
    if (hy && st.settleTimeCoarse > 150 * hy.tCirc) return { level: 'good', label: 'Slow-settling particles: carried with the liquid' };
    if (sol && sol.bedAtImpeller) return { level: 'critical', label: 'Settled bed buries the impeller at steady state' };
    if (sol && sol.bedFraction > 0.005) return { level: 'critical', label: 'Settled bed builds up at steady state' };
    if (noAgitator) {
      if (sol && sol.bedFraction > 0.0005) return { level: 'warning', label: 'Without an agitator, solids settle into a bed' };
      if (sol && sol.rsd < 0.15) return { level: 'good', label: 'Near-uniform without agitation' };
      return { level: 'warning', label: 'Without an agitator, the solids stratify' };
    }
    const r = st.ratio;
    if (r < 0.8) return { level: 'critical', label: 'Below the just-suspended speed: solids rest on the bottom' };
    if (r < 1) return { level: 'warning', label: 'Partial suspension: some solids rest on the bottom' };
    if (sol && sol.rsd < 0.15 && sol.cloudHeight > 0.95) return { level: 'good', label: 'Near-uniform suspension' };
    return { level: 'good', label: 'Complete off-bottom suspension' };
  }

  /** Full pipeline: flow -> hydrodynamics -> RTD -> solids. */
  CSTR.simulate = async function (params, hooks) {
    hooks = hooks || {};
    const g = CSTR.derive(params);
    const phase = (lo, hi) => ({
      cancelled: hooks.cancelled,
      progress: hooks.progress ? (x, text, solver) => hooks.progress(lo + (hi - lo) * x, text, solver) : null,
    });
    const t0 = Date.now();
    const f = await CSTR.runFlow(g, phase(0, 0.8));
    const hy = hydro(f);
    const st = settling(g);
    const res = { g, flow: f, hydro: hy, settling: st, rtd: null, solids: null };
    if (g.Q > 0) res.rtd = await rtd(f, hy, phase(0.8, 0.92));
    if (res.rtd) {
      // share of the feed leaving within one circulation time (early bypass), overall and per outlet
      const rt = res.rtd, Fat = (F, t) => { for (let q = 1; q < rt.t.length; q++) if (rt.t[q] >= t) return F[q - 1] + ((t - rt.t[q - 1]) / (rt.t[q] - rt.t[q - 1])) * (F[q] - F[q - 1]); return 1; };
      rt.fEarly = Fat(rt.F, hy.tCirc);
      rt.fEarlyIdeal = 1 - Math.exp(-hy.tCirc / rt.tau);
      for (const o of rt.outlets) o.fEarly = Fat(o.F, hy.tCirc);
    }
    res.solids = await solids(f, hy, st, phase(0.92, 1));
    res.suspension = suspensionState(st, res.solids, hy, g.noAgitator);
    res.wallSeconds = (Date.now() - t0) / 1000;
    return res;
  };
  CSTR._internals = { bandLU, bandSolve, bandMul, buildOperator, hydro, settling, solids };
})(typeof globalThis !== 'undefined' ? globalThis : this);
