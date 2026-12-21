/*
 * Axisymmetric (r, z) incompressible Navier-Stokes solver with swirl for a stirred tank.
 *
 *  - staggered MAC grid, explicit van Leer (TVD) advection, explicit diffusion
 *  - Chorin projection; the pressure Poisson equation is solved directly
 *    (cosine transform in z, tridiagonal solve in r)
 *  - impeller blades and baffles are momentum sources (blade-element drag), applied point-implicitly
 *  - algebraic mixing-length eddy viscosity with a power-law wall function
 *
 * Plain script: attaches to globalThis.CSTR so it runs from file://, a web server or Node.
 */
(function (G) {
  'use strict';
  const CSTR = (G.CSTR = G.CSTR || {});

  const IMPELLERS = {
    rushton: { label: 'Rushton turbine (radial)', blades: 6, wd: 0.2, angle: 90, hub: 0.25, cd: 40, np: 5.0, nq: 0.72, s0: 8.0, sExp: 1.33 },
    pbt: { label: 'Pitched-blade turbine (axial)', blades: 4, wd: 0.2, angle: 45, hub: 0.1, cd: 45, np: 1.3, nq: 0.79, s0: 5.8, sExp: 0.82 },
    hydrofoil: { label: 'Hydrofoil (axial, high efficiency)', blades: 3, wd: 0.15, angle: 25, hub: 0.1, cd: 60, np: 0.3, nq: 0.56, s0: 6.9, sExp: 0.82 },
    paddle: { label: 'Flat paddle (radial)', blades: 2, wd: 0.25, angle: 90, hub: 0.1, cd: 40, np: 1.8, nq: 0.5, s0: 8.5, sExp: 1.3 },
  };
  CSTR.IMPELLERS = IMPELLERS;

  CSTR.DEFAULTS = {
    tankD: 1.0, tankH: 1.0,
    baffleN: 4, baffleW: 10, baffleGap: 1.5, baffleBot: 0, baffleTop: 1.0,
    draftTube: 0, dtD: 0.5, dtBot: 0.1, dtTop: 0.8,
    ringOn: 0, ringH: 0.45, ringW: 0.1, ringAngle: 45,
    impType: 'pbt', impD: 0.4, impC: 0.25, impBlades: 4, impWD: 0.2, impAngle: 45, impDir: 'down', speedMode: 'rpm', rpm: 150, njsRatio: 1.2,
    impCount: 1,
    imp2Type: 'pbt', imp2D: 0.4, imp2C: 0.65, imp2Blades: 4, imp2WD: 0.2, imp2Angle: 45, imp2Dir: 'down',
    mu: 1.0, rho: 1000,
    flow: 2.0, inletPos: 0.7, outletCount: 2, out1H: 0.1, out2H: 1.0, out1Frac: 50,
    dp: 150, rhoS: 2650, wt: 10, repose: 35,
    psdMode: 'single', psd1d: 45, psd1w: 10, psd2d: 75, psd2w: 20, psd3d: 150, psd3w: 35, psd4d: 300, psd4w: 25, psd5d: 600, psd5w: 10,
    bottomType: 'flat', coneAngle: 45, coneOutD: 0.1, out1Loc: 'side', out2Loc: 'side',
    draftTube2: 0, dt2D: 0.7, dt2Bot: 0.15, dt2Top: 0.9,
    res: 40,
  };

  /**
   * Zwietering just-suspended speed for the lower impeller, at the feed (or loading) concentration and the
   * mass-mean particle size.
   * Needs g.p, g.T, g.D, g.C, g.imp, g.rho and g.nu. Njs is in rev/s; 0 when nothing settles.
   */
  CSTR.justSuspended = function (g) {
    const p = g.p, d = g.dMean || p.dp * 1e-6, dRho = p.rhoS - g.rho, x = Math.min(0.7, Math.max(0, p.wt / 100));
    const X = (100 * x) / Math.max(1 - x, 1e-9);
    if (!g.imp) return { S: NaN, Njs: 0 };
    const S = g.imp.s0 * Math.pow(g.T / g.D / 3, g.imp.sExp) * Math.exp(2.2 * (g.C / g.T - 0.25));
    const Njs = dRho > 0 && x > 0 && d > 0 ? (S * Math.pow(g.nu, 0.1) * Math.pow((9.81 * dRho) / g.rho, 0.45) * Math.pow(X, 0.13) * Math.pow(d, 0.2)) / Math.pow(g.D, 0.85) : 0;
    return { S, Njs };
  };

  /** Convert UI parameters to SI and derive the grid. Throws on impossible geometry. */
  CSTR.derive = function (p) {
    const g = {};
    g.p = p;
    g.R = p.tankD / 2;
    g.H = p.tankH;
    g.T = p.tankD;
    if (!(g.R > 0 && g.H > 0)) throw new Error('Tank diameter and liquid height must be positive.');
    const m3 = (x) => +x.toPrecision(3);

    // ---- grid
    const Nr = Math.max(16, Math.round(p.res));
    // Nz is a power of two (fast cosine transform); cells stay within ~1.4:1 aspect ratio
    const Nz = Math.max(16, Math.min(256, Math.pow(2, Math.round(Math.log2((Nr * g.H) / g.R)))));
    g.Nr = Nr; g.Nz = Nz; g.dr = g.R / Nr; g.dz = g.H / Nz;

    // ---- cone bottom: a frustum from a bottom opening up to the tank wall; heights are from its bottom
    g.cone = null;
    if (p.bottomType === 'cone') {
      const ang = Math.min(80, Math.max(10, p.coneAngle)), tanA = Math.tan((ang * Math.PI) / 180), rOut = p.coneOutD / 2;
      if (!(rOut >= 1.5 * g.dr)) throw new Error(`The cone's bottom opening must be at least ${m3(3 * g.dr)} m across at this grid.`);
      if (!(rOut <= g.R - 3 * g.dr)) throw new Error("The cone's bottom opening must be narrower than the tank.");
      const hc = (g.R - rOut) * tanA;
      if (!(hc <= g.H - 4 * g.dz)) throw new Error(`A ${m3(ang)}° cone is ${m3(hc)} m tall, too tall for a ${m3(g.H)} m liquid height. Use a shallower cone or more liquid.`);
      g.cone = { angle: ang, tanA, rOut, hc, slides: ang >= p.repose };
    }
    // wall radius at height z
    g.rAt = (z) => (g.cone && z < g.cone.hc ? g.cone.rOut + ((g.R - g.cone.rOut) * Math.max(0, z)) / g.cone.hc : g.R);

    // ---- impellers on the shaft, bottom first; g.D, g.C, g.imp ... describe the lower one
    const mkImp = (key, label, type, D, C, blades, wd, angle, dir) => {
      const name = label.toLowerCase();
      if (!(D > 0.1 * g.T && D <= 0.9 * g.T)) throw new Error(`The ${name} diameter must be between 10% and 90% of the tank diameter.`);
      const imp = IMPELLERS[type] || IMPELLERS.rushton, beta = (Math.min(90, Math.max(10, angle)) * Math.PI) / 180;
      const Wblade = wd * D, Wproj = Wblade * Math.sin(beta);
      if (!(C - Wproj / 2 > 0 && C + Wproj / 2 < g.H)) throw new Error(`The ${name} position places its blades outside the liquid. Keep it between the tank bottom and the liquid surface.`);
      if (D / 2 > g.rAt(C - Wproj / 2) - g.dr) throw new Error(`The ${name} hits the cone wall. Raise it or make it smaller.`);
      return { key, label, type, imp, D, C, beta, nBlades: Math.max(1, Math.round(blades)), Wblade, Wproj, dirSign: dir === 'up' ? 1 : -1, rHub: imp.hub * D, rTip: D / 2, zLo: C - Wproj / 2, zHi: C + Wproj / 2 };
    };
    const nImp = Math.max(0, Math.min(2, Math.round(p.impCount == null ? 1 : p.impCount)));
    g.imps = [];
    if (nImp >= 1) g.imps.push(mkImp('lower', nImp === 2 ? 'Lower impeller' : 'Impeller', p.impType, p.impD, p.impC, p.impBlades, p.impWD, p.impAngle, p.impDir));
    if (nImp === 2) {
      const up = mkImp('upper', 'Upper impeller', p.imp2Type, p.imp2D, p.imp2C, p.imp2Blades, p.imp2WD, p.imp2Angle, p.imp2Dir);
      if (!(up.C > g.imps[0].C)) throw new Error('The upper impeller must sit higher on the shaft than the lower impeller.');
      if (!(up.zLo > g.imps[0].zHi)) throw new Error('The two impellers overlap. Increase the spacing between them.');
      g.imps.push(up);
    }
    g.dual = nImp === 2;
    g.noAgitator = nImp === 0;
    const lo = g.imps[0] || { D: 0, imp: null, beta: 0, nBlades: 0, Wblade: 0, Wproj: 0, C: 0, dirSign: -1 };
    g.D = lo.D; g.imp = lo.imp; g.beta = lo.beta; g.nBlades = lo.nBlades; g.Wblade = lo.Wblade; g.Wproj = lo.Wproj; g.C = lo.C; g.dirSign = lo.dirSign;
    g.Dmax = g.imps.length ? Math.max(...g.imps.map((m) => m.D)) : 0;

    // ---- fluid and speed: set directly, or as a ratio to the Zwietering just-suspended speed
    g.rho = p.rho;
    g.mu = p.mu * 1e-3;
    if (!(g.rho > 0 && g.mu > 0)) throw new Error('Fluid density and viscosity must be positive.');
    g.nu = g.mu / g.rho;
    // particle sizes: one size, or up to five size classes with mass shares of the feed solids (finest first)
    if (p.psdMode === 'dist') {
      const byD = new Map();
      for (let k = 1; k <= 5; k++) {
        const d = p['psd' + k + 'd'], w = p['psd' + k + 'w'];
        if (d > 0 && w > 0) byD.set(d, (byD.get(d) || 0) + w);
      }
      if (!byD.size) throw new Error('Give at least one particle size with a mass share above zero.');
      const tot = [...byD.values()].reduce((a, b) => a + b, 0);
      g.psd = [...byD.entries()].sort((a, b) => a[0] - b[0]).map(([d, w]) => ({ d: d * 1e-6, w: w / tot }));
    } else {
      if (!(p.dp > 0)) throw new Error('The particle size must be greater than zero.');
      g.psd = [{ d: p.dp * 1e-6, w: 1 }];
    }
    g.dMean = g.psd.reduce((a, z) => a + z.w * z.d, 0);
    g.js = CSTR.justSuspended(g);
    g.speedFromNjs = !g.noAgitator && p.speedMode === 'njs';
    if (g.noAgitator) g.N = 0;
    else if (g.speedFromNjs) {
      if (!(g.js.Njs > 0)) throw new Error('Setting the speed as N/Njs needs settling solids: feed solids above zero and particles denser than the liquid.');
      if (!(p.njsRatio > 0)) throw new Error('The N/Njs ratio must be greater than zero.');
      g.N = p.njsRatio * g.js.Njs;
    } else {
      g.N = p.rpm / 60;
      if (!(g.N > 0)) throw new Error('Agitator speed must be greater than zero.');
    }
    g.rpm = g.N * 60;
    g.omega = 2 * Math.PI * g.N;
    g.Q = Math.max(0, p.flow) / 3600;
    g.Re = (g.N * g.D * g.D) / g.nu;
    g.tip = Math.PI * g.N * g.Dmax;

    // ---- baffles (in the cylindrical part only); a top at or above the surface means full height
    g.nBaf = Math.max(0, Math.round(p.baffleN));
    g.bafW = (p.baffleW / 100) * g.T;
    g.bafGap = (p.baffleGap / 100) * g.T;
    if (g.nBaf > 0 && g.bafW + g.bafGap > 0.5 * (g.T - g.Dmax)) throw new Error('Baffles collide with the impeller. Reduce baffle width or impeller diameter.');
    g.bafBot = Math.max(0, p.baffleBot || 0, g.cone ? g.cone.hc : 0);
    g.bafTop = Math.min(g.H, p.baffleTop == null ? g.H : p.baffleTop);
    g.bafIn = g.R - g.bafGap - g.bafW; // inner edge radius
    if (g.nBaf > 0 && !(g.bafTop - g.bafBot >= g.dz)) throw new Error(g.cone && p.baffleTop <= g.cone.hc ? 'The baffles sit entirely in the cone. Raise their top above the cone.' : 'The baffle bottom must be below the baffle top and below the liquid surface.');

    // ---- draft tubes: thin impermeable cylinders, snapped to a radial cell face and to cell rows;
    // one whose top is within a cell of the surface, or above it, is a stilling well open only at the bottom
    g.tubes = [];
    [[p.draftTube, p.dtD, p.dtBot, p.dtTop, 'draft tube'], [p.draftTube2, p.dt2D, p.dt2Bot, p.dt2Top, 'second draft tube']].forEach(([on, D, bot, top, name]) => {
      if (Math.round(on) !== 1) return;
      const iw = Math.round(D / 2 / g.dr), jw0 = Math.round(bot / g.dz);
      let jw1 = Math.round(Math.min(top, g.H) / g.dz);
      if (jw1 >= Nz - 1) jw1 = Nz;
      const Name = name[0].toUpperCase() + name.slice(1);
      if (!(iw >= 3 && iw <= Nr - 3)) throw new Error(`The ${name} diameter must be between ${m3(6 * g.dr)} and ${m3(g.T - 6 * g.dr)} m at this grid.`);
      if (!(top > bot && jw1 - jw0 >= 2)) throw new Error(`The ${name} top must be above its bottom.`);
      if (jw0 < 2) throw new Error(`Leave at least ${m3(2 * g.dz)} m between the ${name} bottom and the tank bottom so liquid can circulate.`);
      const t = { name, Name, D: 2 * iw * g.dr, r: iw * g.dr, zb: jw0 * g.dz, zt: jw1 * g.dz, iw, jw0, jw1, well: jw1 === Nz };
      if (t.r + 2 * g.dr > g.rAt(t.zb)) throw new Error(`The ${name} reaches too far into the cone: its wall would meet the cone. Raise its bottom or make it narrower.`);
      for (const m of g.imps) {
        if (m.zHi > t.zb && m.zLo < t.zt && m.rTip > (iw - 1) * g.dr) {
          throw new Error(`The ${m.label.toLowerCase()} is within the ${name}'s height but too wide for it. Use a tube at least ${m3(2 * (m.rTip + g.dr))} m in diameter or a smaller impeller.`);
        }
      }
      if (g.nBaf > 0 && g.bafTop > t.zb && g.bafBot < t.zt && g.bafIn <= (iw + 1) * g.dr) throw new Error(`The ${name} touches the baffles. Use a smaller tube or narrower baffles.`);
      for (const o of g.tubes) if (o.zt > t.zb && o.zb < t.zt && Math.abs(o.iw - iw) < 2) throw new Error(`The two draft tubes are too close together. Make their diameters differ by at least ${m3(4 * g.dr)} m.`);
      g.tubes.push(t);
    });
    g.dt = g.tubes[0] || null;
    g.tubeFace = null;
    if (g.tubes.length) {
      g.tubeFace = new Uint8Array((Nr + 1) * Nz);
      g.tubes.forEach((t, k) => { for (let j = t.jw0; j < t.jw1; j++) g.tubeFace[j * (Nr + 1) + t.iw] = k + 1; });
    }

    // ---- feed ring on the liquid surface (radial cell range)
    const wIn = Math.max(2, Math.round(0.06 * Nr));
    const in0 = Math.max(0, Math.min(Nr - wIn, Math.round(p.inletPos * Nr - wIn / 2)));
    g.inlet = { i0: in0, i1: in0 + wIn };
    if (g.Q > 0) for (const t of g.tubes) if (t.well) {
      if (in0 < t.iw && in0 + wIn > t.iw) throw new Error(`The feed lands on the wall of the ${t.name}, which acts as a stilling well. Move the feed radius inside or outside it.`);
      t.feedInside = in0 + wIn <= t.iw;
    }

    // ---- solid cells: outside the cone, and the deflector ring
    const solid = new Uint8Array(Nr * Nz);
    g.jFloor = new Int32Array(Nr); // first liquid row of each column
    if (g.cone) {
      for (let i = 0; i < Nr; i++) {
        let j = 0;
        while (j < Nz && (i + 0.5) * g.dr > g.rAt((j + 0.5) * g.dz)) { solid[j * Nr + i] = 1; j++; }
        g.jFloor[i] = j;
      }
      g.cone.nOut = 0; // liquid columns over the bottom opening
      while (g.cone.nOut < Nr && g.jFloor[g.cone.nOut] === 0) g.cone.nOut++;
    }

    // ---- discharge points: slots in the side wall at a set height, or the cone's bottom opening
    g.outlets = [];
    if (g.Q > 0) {
      const nOut = Math.round(p.outletCount) === 2 ? 2 : 1, hOut = Math.max(2, Math.round(0.05 * Nz));
      const f1 = nOut === 2 ? Math.min(0.99, Math.max(0.01, p.out1Frac / 100)) : 1;
      [[p.out1H, f1, p.out1Loc], [p.out2H, 1 - f1, p.out2Loc]].slice(0, nOut).forEach(([h, frac, loc], q) => {
        const k = q + 1, base = { k, frac, Q: frac * g.Q, name: `Outlet ${k}` };
        if (loc === 'cone') {
          if (!g.cone) throw new Error(`Outlet ${k} is set to the cone bottom, but the tank has a flat bottom.`);
          if (g.outlets.some((o) => o.loc === 'cone')) throw new Error('Only one outlet can be at the cone bottom.');
          g.outlets.push(Object.assign(base, { loc: 'cone', h: 0, kind: 'cone bottom', label: `Outlet ${k} (cone bottom)` }));
          return;
        }
        if (!(h >= 0 && h <= g.H + 1e-9)) throw new Error(`Outlet ${k} height must be between 0 and the liquid height (${+g.H.toPrecision(4)} m).`);
        const j0 = Math.max(0, Math.min(Nz - hOut, Math.round(h / g.dz - hOut / 2))), j1 = j0 + hOut;
        if (g.cone && j0 < g.jFloor[Nr - 1]) throw new Error(`Outlet ${k} is in the cone section. Raise it above ${m3(g.jFloor[Nr - 1] * g.dz + (hOut / 2) * g.dz)} m or set it to the cone bottom.`);
        const kind = j1 === Nz ? 'overflow' : j0 === 0 || (g.cone && j0 === g.jFloor[Nr - 1]) ? 'low side' : 'side';
        g.outlets.push(Object.assign(base, { loc: 'side', h, j0, j1, kind, label: `Outlet ${k} (${kind}, ${+h.toPrecision(3)} m)` }));
      });
      const side = g.outlets.filter((o) => o.loc === 'side');
      if (side.length === 2 && side[0].j0 < side[1].j1 && side[1].j0 < side[0].j1) {
        throw new Error(`The two outlets overlap. Separate their heights by at least ${+(hOut * g.dz).toPrecision(2)} m.`);
      }
    }

    // ---- deflector ring: solid ring on the tank wall with a horizontal underside and a top that slopes down
    // toward the centre (one cell thick at its inner edge, thickest at the wall), as a staircase of cells
    g.ring = null;
    if (Math.round(p.ringOn) === 1) {
      const ang = Math.min(75, Math.max(0, p.ringAngle)), tanA = Math.tan((ang * Math.PI) / 180);
      const iIn = Math.round((g.R - p.ringW) / g.dr), jLo = Math.round(p.ringH / g.dz);
      if (!(Nr - iIn >= 2)) throw new Error(`The deflector ring must stick out at least ${m3(2 * g.dr)} m from the wall at this grid.`);
      if (iIn < 2) throw new Error('The deflector ring is wider than the tank radius. Make it narrower.');
      if (jLo < 2) throw new Error(`Raise the deflector ring at least ${m3(2 * g.dz)} m above the tank bottom.`);
      if (g.cone && jLo < g.jFloor[Nr - 1]) throw new Error(`Put the deflector ring above the cone, at ${m3(g.jFloor[Nr - 1] * g.dz)} m or higher.`);
      const rIn = iIn * g.dr, cols = [];
      let jTop = jLo + 1;
      for (let i = iIn; i < Nr; i++) {
        const jHi = Math.max(jLo + 1, Math.round((jLo * g.dz + g.dz + ((i + 0.5) * g.dr - rIn) * tanA) / g.dz));
        cols.push({ i, jHi });
        jTop = Math.max(jTop, jHi);
        for (let j = jLo; j < Math.min(jHi, Nz); j++) solid[j * Nr + i] = 1;
      }
      if (jTop > Nz - 2) throw new Error('The deflector ring reaches the liquid surface. Lower it, make it narrower or reduce its slope.');
      const zb = jLo * g.dz, zt = jTop * g.dz;
      for (const m of g.imps) if (m.zHi > zb && m.zLo < zt && m.rTip >= rIn - g.dr) throw new Error(`The deflector ring hits the ${m.label.toLowerCase()}. Make the ring narrower or move it.`);
      for (const t of g.tubes) if (t.zt > zb && t.zb < zt && t.r >= rIn - g.dr) throw new Error(`The deflector ring touches the ${t.name}. Make the ring narrower or the tube smaller.`);
      for (const o of g.outlets) if (o.loc === 'side' && o.j0 < cols[cols.length - 1].jHi && o.j1 > jLo) throw new Error(`${o.name} is blocked by the deflector ring. Move the outlet or the ring.`);
      g.ring = { rIn, w: g.R - rIn, zb, zt, edge: g.dz, angle: ang, tanA, repose: p.repose, slides: ang >= p.repose, cols, iIn, jLo, jTop };
    }

    g.solid = g.cone || g.ring ? solid : null;
    // liquid volume (the solid cells excluded) and residence time
    let vs = 0;
    if (g.solid) for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) if (solid[j * Nr + i]) vs += 2 * Math.PI * (i + 0.5) * g.dr * g.dr * g.dz;
    if (g.ring) { let vr = 0; for (const { i, jHi } of g.ring.cols) vr += 2 * Math.PI * (i + 0.5) * g.dr * g.dr * g.dz * (jHi - g.ring.jLo); g.ring.volume = vr; }
    g.V = Math.PI * g.R * g.R * g.H - vs;
    g.tau = g.Q > 0 ? g.V / g.Q : Infinity;

    // surfaces solids slide down when steeper than the angle of repose: [cell resting on it, inward neighbour]
    g.slides = [];
    if (g.cone && g.cone.slides) for (let i = 1; i < Nr; i++) { const j = g.jFloor[i]; if (j >= 1 && j < Nz) g.slides.push([j * Nr + i, j * Nr + i - 1, i]); }
    if (g.ring && g.ring.slides) for (const { i, jHi } of g.ring.cols) if (jHi < Nz) g.slides.push([jHi * Nr + i, jHi * Nr + i - 1, i]);

    // a-priori turnover time used to size the run: impeller pumping, or without an agitator the feed's travel
    if (!g.noAgitator) g.tTurn = g.V / (0.8 * g.N * g.imps.reduce((a, m) => a + Math.pow(m.D, 3), 0));
    else if (g.Q > 0) {
      const aIn = Math.PI * (Math.pow(g.inlet.i1 * g.dr, 2) - Math.pow(g.inlet.i0 * g.dr, 2));
      g.tTurn = Math.min(g.tau, (4 * g.H) / Math.max(g.Q / aIn, 1e-6));
    } else g.tTurn = 1;
    return g;
  };

  function vanLeer(a, m1, p0, p1, p2) {
    let U, d1, d2;
    if (a >= 0) { U = p0; d1 = p0 - m1; d2 = p1 - p0; } else { U = p1; d1 = p1 - p2; d2 = p0 - p1; }
    const pr = d1 * d2;
    return pr > 0 ? U + pr / (d1 + d2) : U;
  }

  // Lee's fast DCT-II / DCT-III (unscaled), length a power of two.
  function dctFwd(v, off, len, t, tc) {
    if (len === 1) return;
    const half = len >> 1;
    for (let i = 0; i < half; i++) {
      const x = v[off + i], y = v[off + len - 1 - i];
      t[off + i] = x + y;
      t[off + i + half] = (x - y) * tc[len + i];
    }
    dctFwd(t, off, half, v, tc);
    dctFwd(t, off + half, half, v, tc);
    for (let i = 0; i < half - 1; i++) {
      v[off + 2 * i] = t[off + i];
      v[off + 2 * i + 1] = t[off + i + half] + t[off + i + half + 1];
    }
    v[off + len - 2] = t[off + half - 1];
    v[off + len - 1] = t[off + len - 1];
  }
  function dctInv(v, off, len, t, tc) {
    if (len === 1) return;
    const half = len >> 1;
    t[off] = v[off];
    t[off + half] = v[off + 1];
    for (let i = 1; i < half; i++) {
      t[off + i] = v[off + 2 * i];
      t[off + i + half] = v[off + 2 * i - 1] + v[off + 2 * i + 1];
    }
    dctInv(t, off, half, v, tc);
    dctInv(t, off + half, half, v, tc);
    for (let i = 0; i < half; i++) {
      const x = t[off + i], y = t[off + i + half] * tc[len + i];
      v[off + i] = x + y;
      v[off + len - 1 - i] = x - y;
    }
  }

  function FlowSolver(g) {
    const Nr = g.Nr, Nz = g.Nz, dr = g.dr, dz = g.dz, NU = Nr + 1;
    this.g = g; this.Nr = Nr; this.Nz = Nz;
    const nc = Nr * Nz;
    this.u = new Float64Array(NU * Nz); this.un = new Float64Array(NU * Nz);
    this.w = new Float64Array(Nr * (Nz + 1)); this.wn = new Float64Array(Nr * (Nz + 1));
    this.gam = new Float64Array(nc); this.gn = new Float64Array(nc);
    this.v = new Float64Array(nc);
    this.nu = new Float64Array(nc).fill(g.nu);
    this.nut = new Float64Array(nc);
    this.p = new Float64Array(nc); this.hat = new Float64Array(nc);
    this.rc = new Float64Array(Nr); this.rf = new Float64Array(NU);
    for (let i = 0; i < Nr; i++) this.rc[i] = (i + 0.5) * dr;
    for (let i = 0; i <= Nr; i++) this.rf[i] = i * dr;
    this.nuWB = new Float64Array(Nr).fill(g.nu);
    this.nuWS = new Float64Array(Nz).fill(g.nu);
    this.t = 0; this.steps = 0; this.dt = 0;

    // ---- boundary through-flow
    // the bottom is closed (wBot = 0) except over a cone's bottom opening when an outlet is there
    this.wTop = new Float64Array(Nr); this.wBot = new Float64Array(Nr); this.uWall = new Float64Array(Nz);
    const bc = (this.bc = { inI0: 0, inI1: 0, outlets: g.outlets });
    if (g.Q > 0) {
      const i0 = g.inlet.i0;
      bc.inI0 = i0; bc.inI1 = g.inlet.i1;
      const aIn = Math.PI * (this.rf[bc.inI1] ** 2 - this.rf[i0] ** 2);
      for (let i = i0; i < bc.inI1; i++) this.wTop[i] = -g.Q / aIn;
      // prescribed outflow through each slot fixes the flow split
      for (const o of g.outlets) {
        if (o.loc === 'cone') {
          const n = g.cone.nOut, aOut = Math.PI * this.rf[n] * this.rf[n];
          for (let i = 0; i < n; i++) this.wBot[i] = -o.Q / aOut;
          continue;
        }
        const aOut = 2 * Math.PI * g.R * (o.j1 - o.j0) * dz;
        for (let j = o.j0; j < o.j1; j++) this.uWall[j] = o.Q / aOut;
      }
    }
    this.applyBC(this.u, this.w);

    // ---- impeller and baffle source masks
    const cover = (lo, hi, a, b) => Math.max(0, Math.min(hi, b) - Math.max(lo, a));
    // per impeller: swept cells, blade area per unit volume, blade-normal direction, swept-volume bounds
    this.imps = g.imps.map((m) => {
      const cells = [], area = [];
      for (let j = 0; j < Nz; j++) {
        const fz = cover(j * dz, (j + 1) * dz, m.zLo, m.zHi) / dz;
        if (fz <= 0) continue;
        for (let i = 0; i < Nr; i++) {
          const fr = cover(this.rf[i], this.rf[i + 1], m.rHub, m.rTip) / dr;
          if (fr <= 0) continue;
          cells.push(j * Nr + i);
          area.push((m.nBlades * fz * fr) / (2 * Math.PI * this.rc[i] * Math.sin(m.beta)));
        }
      }
      const jLo = Math.max(0, Math.min(Nz - 1, Math.floor(m.zLo / dz + 0.5)));
      return {
        cells, area, cd: m.imp.cd, nTh: Math.sin(m.beta), nZ: m.dirSign * Math.cos(m.beta), torque: 0,
        iTip: Math.max(1, Math.min(Nr - 1, Math.round(m.rTip / dr))), jLo, jHi: Math.max(jLo + 1, Math.min(Nz, Math.floor(m.zHi / dz + 0.5))),
      };
    });
    this.bafK = new Float64Array(Nr);
    this.bafZ = new Float64Array(Nz);
    for (let j = 0; j < Nz; j++) this.bafZ[j] = cover(j * dz, (j + 1) * dz, g.bafBot, g.bafTop) / dz;
    if (g.nBaf > 0) {
      for (let i = 0; i < Nr; i++) {
        const fr = cover(this.rf[i], this.rf[i + 1], g.R - g.bafGap - g.bafW, g.R - g.bafGap) / dr;
        this.bafK[i] = (0.5 * 1.6 * g.nBaf * fr) / (2 * Math.PI * this.rc[i]);
      }
    }

    // ---- mixing length
    this.lm2 = new Float64Array(nc);
    // solid cells that touch liquid (cone wall, deflector ring), for the distance to the nearest wall
    let solidCells = null;
    if (g.solid) {
      solidCells = [];
      const S = g.solid, liquid = (j, i) => j >= 0 && j < Nz && i >= 0 && i < Nr && !S[j * Nr + i];
      for (let c = 0; c < nc; c++) {
        if (!S[c]) continue;
        const i = c % Nr, j = Math.floor(c / Nr);
        if (liquid(j, i - 1) || liquid(j, i + 1) || liquid(j - 1, i) || liquid(j + 1, i)) solidCells.push([this.rc[i], (j + 0.5) * dz]);
      }
    }
    const lMax = 0.0154 * g.Dmax + 0.0084 * g.T;
    for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) {
      let d = Math.min(g.R - this.rc[i], (j + 0.5) * dz);
      for (const t of g.tubes) if (j >= t.jw0 && j < t.jw1) d = Math.min(d, Math.abs(this.rc[i] - t.r));
      if (solidCells) {
        if (g.solid[j * Nr + i]) d = 0;
        else for (const s of solidCells) d = Math.min(d, Math.max(0, Math.hypot(s[0] - this.rc[i], s[1] - (j + 0.5) * dz) - 0.5 * Math.min(dr, dz)));
      }
      const l = Math.min(0.41 * d, lMax);
      this.lm2[j * Nr + i] = l * l;
    }

    // ---- Poisson solver tables
    this.dctC = new Float64Array(2 * Nz); // 1 / (2 cos((i + 1/2) pi / len)) stored at [len + i]
    for (let len = 2; len <= Nz; len *= 2) for (let i = 0; i < len / 2; i++) this.dctC[len + i] = 0.5 / Math.cos(((i + 0.5) * Math.PI) / len);
    this.col = new Float64Array(Nz); this.tmp = new Float64Array(Nz);
    this.thCp = new Float64Array(Nz * Nr); this.thM = new Float64Array(Nz * Nr);
    for (let k = 0; k < Nz; k++) {
      const lam = -(2 - 2 * Math.cos((Math.PI * k) / Nz)) / (dz * dz);
      let cpPrev = 0;
      for (let i = 0; i < Nr; i++) {
        const a = i > 0 ? this.rf[i] : 0;
        let c = i < Nr - 1 ? this.rf[i + 1] : 0;
        let b = -(a + c) + this.rc[i] * dr * dr * lam;
        let aa = a;
        if (k === 0 && i === Nr - 1) { b = 1; aa = 0; }
        const m = 1 / (b - aa * cpPrev);
        this.thM[k * Nr + i] = m;
        cpPrev = c * m;
        this.thCp[k * Nr + i] = cpPrev;
      }
    }
    this.torque = 0; // instantaneous impeller torque / rho  [m^5/s^2]
    this.setupWalls();
    this.updateNu();
  }

  FlowSolver.prototype.applyBC = function (u, w) {
    const Nr = this.Nr, Nz = this.Nz, NU = Nr + 1;
    for (let j = 0; j < Nz; j++) { u[j * NU] = 0; u[j * NU + Nr] = this.uWall[j]; }
    for (let i = 0; i < Nr; i++) { w[i] = this.wBot[i]; w[Nz * Nr + i] = this.wTop[i]; }
  };

  /** Eddy viscosity, wall-function viscosities and the stable time step. */
  FlowSolver.prototype.updateNu = function () {
    const { Nr, Nz, u, w, v, rc, nu, nut, lm2, g } = this;
    const NU = Nr + 1, dr = g.dr, dz = g.dz, nu0 = g.nu;
    let umax = 1e-12, wmax = 1e-12, numax = nu0;
    for (let j = 0; j < Nz; j++) {
      const jm = j > 0 ? j - 1 : j, jp = j < Nz - 1 ? j + 1 : j, dzz = (jp - jm) * dz;
      for (let i = 0; i < Nr; i++) {
        const c = j * Nr + i, ku = j * NU + i;
        const im = i > 0 ? i - 1 : i, ip = i < Nr - 1 ? i + 1 : i, drr = (ip - im) * dr;
        const uc = 0.5 * (u[ku] + u[ku + 1]);
        const dudr = (u[ku + 1] - u[ku]) / dr, ur = uc / rc[i];
        const dwdz = (w[c + Nr] - w[c]) / dz;
        const dudz = (0.5 * (u[jp * NU + i] + u[jp * NU + i + 1]) - 0.5 * (u[jm * NU + i] + u[jm * NU + i + 1])) / dzz;
        const dwdr = (0.5 * (w[j * Nr + ip] + w[j * Nr + ip + Nr]) - 0.5 * (w[j * Nr + im] + w[j * Nr + im + Nr])) / drr;
        const dvdz = (v[jp * Nr + i] - v[jm * Nr + i]) / dzz;
        const rdom = (rc[i] * (v[j * Nr + ip] / rc[ip] - v[j * Nr + im] / rc[im])) / drr;
        const s1 = dudz + dwdr;
        const S = Math.sqrt(2 * (dudr * dudr + ur * ur + dwdz * dwdz) + s1 * s1 + rdom * rdom + dvdz * dvdz);
        let nt = lm2[c] * S;
        nt *= 1 - Math.exp(-nt / (8 * nu0)); // damp towards laminar flow
        nut[c] = nt;
        const ne = nu0 + nt;
        nu[c] = ne;
        if (ne > numax) numax = ne;
        const au = Math.abs(uc), aw = Math.abs(0.5 * (w[c] + w[c + Nr]));
        if (au > umax) umax = au;
        if (aw > wmax) wmax = aw;
      }
    }
    // power-law (1/7) wall function expressed as an effective wall viscosity
    const wallNu = (U, y) => {
      if (U < 1e-9) return nu0;
      const re = (U * y) / nu0;
      return Math.max(nu0, 0.0225 * U * y * Math.pow(re, -0.25));
    };
    for (let i = 0; i < Nr; i++) {
      const uc = 0.5 * (u[i] + u[i + 1]);
      this.nuWB[i] = wallNu(Math.hypot(uc, v[i]), 0.5 * dz);
      if (this.nuWB[i] > numax) numax = this.nuWB[i];
    }
    for (let j = 0; j < Nz; j++) {
      const c = j * Nr + Nr - 1;
      this.nuWS[j] = wallNu(Math.hypot(0.5 * (w[c] + w[c + Nr]), v[c]), 0.5 * dr);
      if (this.nuWS[j] > numax) numax = this.nuWS[j];
    }
    const W = this.walls;
    if (W) {
      for (const k of W.tubeFaces) {
        const j = Math.floor(k / NU), ci = j * Nr + (k % NU) - 1, co = ci + 1;
        W.nuIn[k] = wallNu(Math.hypot(0.5 * (w[ci] + w[ci + Nr]), v[ci]), 0.5 * dr);
        W.nuOut[k] = wallNu(Math.hypot(0.5 * (w[co] + w[co + Nr]), v[co]), 0.5 * dr);
        numax = Math.max(numax, W.nuIn[k], W.nuOut[k]);
      }
    }
    const h = Math.min(dr, dz);
    const dtAdv = 0.4 / (umax / dr + wmax / dz + 1e-9);
    const dtDif = (0.2 * h * h) / numax;
    // cap the step by the blade passage scale so start-up from rest is resolved
    this.dt = Math.min(dtAdv, dtDif, (1.2 * h) / g.tip);
    this.umax = Math.max(umax, wmax);
  };

  FlowSolver.prototype.step = function () {
    const { Nr, Nz, u, w, un, wn, gam, gn, v, nu, rc, rf, g } = this;
    const NU = Nr + 1, dr = g.dr, dz = g.dz;
    if (this.steps % 4 === 0) this.updateNu();
    const dt = this.dt, idr2 = 1 / (dr * dr), idz2 = 1 / (dz * dz);
    const nuWB = this.nuWB, nuWS = this.nuWS;
    // draft tube wall: no flow through it, wall friction on both faces
    const W = this.walls, tf = W && W.tf, nuIn = W && W.nuIn, nuOut = W && W.nuOut; // tube faces and their wall viscosities

    // ---- radial momentum
    for (let j = 0; j < Nz; j++) {
      for (let i = 1; i < Nr; i++) {
        const k = j * NU + i, c = j * Nr + i;
        const uP = u[k], uW = u[k - 1], uE = u[k + 1];
        const ae = 0.5 * (uP + uE), aw = 0.5 * (uW + uP);
        const fe = rc[i] * ae * vanLeer(ae, uW, uP, uE, i + 2 <= Nr ? u[k + 2] : uE);
        const fw = rc[i - 1] * aw * vanLeer(aw, i >= 2 ? u[k - 2] : uW, uW, uP, uE);
        const an = 0.5 * (w[c + Nr - 1] + w[c + Nr]);
        const as = 0.5 * (w[c - 1] + w[c]);
        let phn, phs;
        if (j === Nz - 1) phn = an > 0 ? uP : 0;
        else phn = vanLeer(an, j > 0 ? u[k - NU] : uP, uP, u[k + NU], j + 2 < Nz ? u[k + 2 * NU] : u[k + NU]);
        if (j === 0) phs = as < 0 ? uP : 0;
        else phs = vanLeer(as, j > 1 ? u[k - 2 * NU] : u[k - NU], u[k - NU], uP, j + 1 < Nz ? u[k + NU] : uP);
        const adv = (fe - fw) / (rf[i] * dr) + (an * phn - as * phs) / dz;
        const nuE = nu[c], nuW = nu[c - 1], nuf = 0.5 * (nuE + nuW);
        let dif = ((rc[i] * nuE * (uE - uP) - rc[i - 1] * nuW * (uP - uW)) * idr2) / rf[i] - (nuf * uP) / (rf[i] * rf[i]);
        if (j < Nz - 1) dif += 0.5 * (nuf + 0.5 * (nu[c + Nr] + nu[c + Nr - 1])) * (u[k + NU] - uP) * idz2;
        if (j > 0) dif -= 0.5 * (nuf + 0.5 * (nu[c - Nr] + nu[c - Nr - 1])) * (uP - u[k - NU]) * idz2;
        else dif -= 0.5 * (nuWB[i] + nuWB[i - 1]) * uP * 2 * idz2;
        const cen = 0.5 * ((v[c - 1] * v[c - 1]) / rc[i - 1] + (v[c] * v[c]) / rc[i]);
        un[k] = uP + dt * (-adv + dif + cen);
      }
    }
    // ---- axial momentum
    for (let j = 1; j < Nz; j++) {
      for (let i = 0; i < Nr; i++) {
        const k = j * Nr + i, ku = j * NU + i;
        const wP = w[k], wN = w[k + Nr], wS = w[k - Nr];
        const ae = 0.5 * (u[ku + 1 - NU] + u[ku + 1]);
        let fe, fw = 0;
        if (i === Nr - 1) fe = ae > 0 ? ae * wP : 0;
        else fe = ae * vanLeer(ae, i > 0 ? w[k - 1] : wP, wP, w[k + 1], i + 2 < Nr ? w[k + 2] : w[k + 1]);
        if (i > 0) {
          const aw = 0.5 * (u[ku - NU] + u[ku]);
          fw = aw * vanLeer(aw, i > 1 ? w[k - 2] : w[k - 1], w[k - 1], wP, i + 1 < Nr ? w[k + 1] : wP);
        }
        const an = 0.5 * (wP + wN), as = 0.5 * (wS + wP);
        const phn = vanLeer(an, wS, wP, wN, j + 2 <= Nz ? w[k + 2 * Nr] : wN);
        const phs = vanLeer(as, j >= 2 ? w[k - 2 * Nr] : wS, wS, wP, wN);
        const adv = (rf[i + 1] * fe - rf[i] * fw) / (rc[i] * dr) + (an * phn - as * phs) / dz;
        const nuN = nu[k], nuS = nu[k - Nr], nuf = 0.5 * (nuN + nuS);
        let dif = (nuN * (wN - wP) - nuS * (wP - wS)) * idz2;
        const fR = j * NU + i + 1, fL = fR - 1;
        if (tf && tf[fR] && tf[fR - NU]) dif -= (rf[i + 1] * 0.5 * (nuIn[fR] + nuIn[fR - NU]) * wP * 2 * idr2) / rc[i];
        else if (i < Nr - 1) dif += (rf[i + 1] * 0.5 * (nuf + 0.5 * (nu[k + 1] + nu[k + 1 - Nr])) * (w[k + 1] - wP) * idr2) / rc[i];
        else dif -= (rf[Nr] * 0.5 * (nuWS[j] + nuWS[j - 1]) * wP * 2 * idr2) / rc[i];
        if (tf && tf[fL] && tf[fL - NU]) dif -= (rf[i] * 0.5 * (nuOut[fL] + nuOut[fL - NU]) * wP * 2 * idr2) / rc[i];
        else if (i > 0) dif -= (rf[i] * 0.5 * (nuf + 0.5 * (nu[k - 1] + nu[k - 1 - Nr])) * (wP - w[k - 1]) * idr2) / rc[i];
        wn[k] = wP + dt * (-adv + dif);
      }
    }
    // ---- angular momentum (Gamma = r * u_theta)
    for (let j = 0; j < Nz; j++) {
      for (let i = 0; i < Nr; i++) {
        const k = j * Nr + i, ku = j * NU + i;
        const GP = gam[k];
        const ue = u[ku + 1], uw = u[ku], wnn = w[k + Nr], ws = w[k];
        const Ge = i < Nr - 1 ? vanLeer(ue, i > 0 ? gam[k - 1] : GP, GP, gam[k + 1], i + 2 < Nr ? gam[k + 2] : gam[k + 1]) : GP;
        const Gw = i > 0 ? vanLeer(uw, i > 1 ? gam[k - 2] : gam[k - 1], gam[k - 1], GP, i + 1 < Nr ? gam[k + 1] : GP) : 0;
        const Gn = j < Nz - 1 ? vanLeer(wnn, j > 0 ? gam[k - Nr] : GP, GP, gam[k + Nr], j + 2 < Nz ? gam[k + 2 * Nr] : gam[k + Nr]) : wnn > 0 ? GP : 0;
        const Gs = j > 0 ? vanLeer(ws, j > 1 ? gam[k - 2 * Nr] : gam[k - Nr], gam[k - Nr], GP, j + 1 < Nz ? gam[k + Nr] : GP) : ws < 0 ? GP : 0;
        const adv = (rf[i + 1] * ue * Ge - rf[i] * uw * Gw) / (rc[i] * dr) + (wnn * Gn - ws * Gs) / dz;
        const omP = GP / (rc[i] * rc[i]);
        let dif = 0;
        const fR = j * NU + i + 1, fL = fR - 1;
        if (tf && tf[fR]) { const r3 = rf[i + 1] * rf[i + 1] * rf[i + 1]; dif -= (nuIn[fR] * r3 * omP * 2 * idr2) / rc[i]; }
        else if (i < Nr - 1) { const r3 = rf[i + 1] * rf[i + 1] * rf[i + 1]; dif += (0.5 * (nu[k] + nu[k + 1]) * r3 * (gam[k + 1] / (rc[i + 1] * rc[i + 1]) - omP) * idr2) / rc[i]; }
        else { const r3 = rf[Nr] * rf[Nr] * rf[Nr]; dif -= (nuWS[j] * r3 * omP * 2 * idr2) / rc[i]; }
        if (tf && tf[fL]) { const r3 = rf[i] * rf[i] * rf[i]; dif -= (nuOut[fL] * r3 * omP * 2 * idr2) / rc[i]; }
        else if (i > 0) { const r3 = rf[i] * rf[i] * rf[i]; dif -= (0.5 * (nu[k] + nu[k - 1]) * r3 * (omP - gam[k - 1] / (rc[i - 1] * rc[i - 1])) * idr2) / rc[i]; }
        if (j < Nz - 1) dif += 0.5 * (nu[k] + nu[k + Nr]) * (gam[k + Nr] - GP) * idz2;
        if (j > 0) dif -= 0.5 * (nu[k] + nu[k - Nr]) * (GP - gam[k - Nr]) * idz2;
        else dif -= nuWB[i] * GP * 2 * idz2;
        gn[k] = GP + dt * (-adv + dif);
      }
    }
    this.applyBC(un, wn);

    // ---- impeller blades (normal-force drag, point-implicit)
    const om = g.omega;
    let torqueAll = 0;
    for (const m of this.imps) {
      const nTh = m.nTh, nZ = m.nZ, cd = m.cd, cells = m.cells, area = m.area;
      let torque = 0;
      for (let q = 0; q < cells.length; q++) {
        const c = cells[q], i = c % Nr, j = (c / Nr) | 0;
        const vc = gn[c] / rc[i];
        const wc = 0.5 * (wn[c] + wn[c + Nr]);
        const s = (vc - om * rc[i]) * nTh + wc * nZ;
        const K = 0.5 * cd * area[q] * Math.abs(s);
        const ds = s / (1 + dt * K) - s;
        const dv = ds * nTh, dw = ds * nZ;
        gn[c] += dv * rc[i];
        if (j > 0) wn[c] += 0.5 * dw;
        if (j < Nz - 1) wn[c + Nr] += 0.5 * dw;
        torque += rc[i] * (dv / dt) * rc[i];
      }
      m.torque = torque * 2 * Math.PI * dr * dz;
      torqueAll += m.torque;
    }
    this.torque = torqueAll;
    // ---- baffles (drag on swirl)
    if (g.nBaf > 0) {
      const bafK = this.bafK, bafZ = this.bafZ;
      for (let i = 0; i < Nr; i++) {
        if (bafK[i] <= 0) continue;
        for (let j = 0; j < Nz; j++) {
          if (bafZ[j] <= 0) continue;
          const c = j * Nr + i;
          gn[c] /= 1 + (dt * bafK[i] * bafZ[j] * Math.abs(gn[c])) / rc[i];
        }
      }
    }

    // ---- projection
    if (this.walls) for (const c of this.walls.cells) gn[c] = 0;
    this.projectWalls(un, wn, dt);
    this.u = un; this.un = u; this.w = wn; this.wn = w; this.gam = gn; this.gn = gam;
    const G2 = this.gam, vv = this.v;
    for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) vv[j * Nr + i] = G2[j * Nr + i] / rc[i];
    this.t += dt; this.steps++;
  };

  /**
   * Internal walls (draft tube) and solid obstacles (deflector ring) by a capacitance-matrix projection:
   * project, read the normal velocity left on the constrained faces, and add the face sources that
   * cancel it exactly. C[m][n] = velocity at constrained face m after projecting a unit velocity at face n.
   * The constrained faces are the tube wall and the faces between fluid and solid cells. A solid region's
   * own pressure level is arbitrary (C is singular in that direction), so C gets a tiny diagonal shift.
   */
  FlowSolver.prototype.setupWalls = function () {
    const g = this.g, solid = g.solid;
    this.walls = null;
    if (!g.tubes.length && !solid) return;
    const Nr = this.Nr, Nz = this.Nz, NU = Nr + 1;
    const uF = [], wF = [], uZ = [], wZ = [], cells = [], tubeFaces = [];
    for (const t of g.tubes) for (let j = t.jw0; j < t.jw1; j++) { const k = j * NU + t.iw; uF.push(k); uZ.push(k); tubeFaces.push(k); }
    if (solid) {
      const S = (j, i) => solid[j * Nr + i] === 1;
      for (let c = 0; c < Nr * Nz; c++) if (solid[c]) cells.push(c);
      for (let j = 0; j < Nz; j++) for (let i = 1; i < Nr; i++) {
        const a = S(j, i - 1), b = S(j, i);
        if (a || b) uZ.push(j * NU + i);
        if (a !== b) uF.push(j * NU + i);
      }
      for (let j = 1; j < Nz; j++) for (let i = 0; i < Nr; i++) {
        const a = S(j - 1, i), b = S(j, i);
        if (a || b) wZ.push(j * Nr + i);
        if (a !== b) wF.push(j * Nr + i);
      }
    }
    const nU = uF.length, n = nU + wF.length;
    const W = {
      tf: g.tubeFace, tubeFaces: Int32Array.from(tubeFaces), n, nU,
      uF: Int32Array.from(uF), wF: Int32Array.from(wF), uZ: Int32Array.from(uZ), wZ: Int32Array.from(wZ), cells: Int32Array.from(cells),
      q: new Float64Array(n), u0: new Float64Array(NU * Nz), w0: new Float64Array(Nr * (Nz + 1)),
      nuIn: new Float64Array(NU * Nz).fill(g.nu), nuOut: new Float64Array(NU * Nz).fill(g.nu), lu: new Float64Array(n * n), piv: new Int32Array(n),
    };
    const uS = new Float64Array(NU * Nz), wS = new Float64Array(Nr * (Nz + 1));
    for (let c = 0; c < n; c++) {
      uS.fill(0); wS.fill(0);
      if (c < nU) uS[W.uF[c]] = 1; else wS[W.wF[c - nU]] = 1;
      this.project(uS, wS, 1);
      for (let m = 0; m < n; m++) W.lu[m * n + c] = m < nU ? uS[W.uF[m]] : wS[W.wF[m - nU]];
    }
    let dMax = 0;
    for (let m = 0; m < n; m++) dMax = Math.max(dMax, Math.abs(W.lu[m * n + m]));
    for (let m = 0; m < n; m++) W.lu[m * n + m] += 1e-9 * dMax;
    luFactor(W.lu, W.piv, n);
    this.walls = W;
  };

  FlowSolver.prototype.projectWalls = function (u, w, dt) {
    const W = this.walls;
    if (!W) return this.project(u, w, dt);
    const nU = W.nU, q = W.q;
    W.u0.set(u); W.w0.set(w);
    this.project(u, w, dt);
    for (let m = 0; m < nU; m++) q[m] = -u[W.uF[m]];
    for (let m = nU; m < W.n; m++) q[m] = -w[W.wF[m - nU]];
    luSolve(W.lu, W.piv, W.n, q);
    u.set(W.u0); w.set(W.w0);
    for (let m = 0; m < nU; m++) u[W.uF[m]] += q[m];
    for (let m = nU; m < W.n; m++) w[W.wF[m - nU]] += q[m];
    this.project(u, w, dt);
    for (const k of W.uZ) u[k] = 0;
    for (const k of W.wZ) w[k] = 0;
  };

  // dense LU with partial pivoting (row-major, in place)
  function luFactor(a, piv, n) {
    for (let k = 0; k < n; k++) {
      let p = k, big = Math.abs(a[k * n + k]);
      for (let i = k + 1; i < n; i++) if (Math.abs(a[i * n + k]) > big) { big = Math.abs(a[i * n + k]); p = i; }
      piv[k] = p;
      if (p !== k) for (let j = 0; j < n; j++) { const t = a[k * n + j]; a[k * n + j] = a[p * n + j]; a[p * n + j] = t; }
      const d = a[k * n + k];
      if (Math.abs(d) < 1e-14) throw new Error('The draft tube splits the tank into closed regions. Leave gaps above and below it.');
      for (let i = k + 1; i < n; i++) {
        const l = (a[i * n + k] /= d);
        if (l !== 0) for (let j = k + 1; j < n; j++) a[i * n + j] -= l * a[k * n + j];
      }
    }
  }
  function luSolve(a, piv, n, b) {
    for (let k = 0; k < n; k++) { const p = piv[k]; if (p !== k) { const t = b[k]; b[k] = b[p]; b[p] = t; } }
    for (let i = 1; i < n; i++) { let s = b[i]; for (let j = 0; j < i; j++) s -= a[i * n + j] * b[j]; b[i] = s; }
    for (let i = n - 1; i >= 0; i--) { let s = b[i]; for (let j = i + 1; j < n; j++) s -= a[i * n + j] * b[j]; b[i] = s / a[i * n + i]; }
  }

  FlowSolver.prototype.project = function (u, w, dt) {
    const { Nr, Nz, rc, rf, p, hat, thCp, thM, g } = this;
    const NU = Nr + 1, dr = g.dr, dz = g.dz;
    // divergence -> p (used as scratch)
    for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) {
      const c = j * Nr + i, ku = j * NU + i;
      p[c] = ((rf[i + 1] * u[ku + 1] - rf[i] * u[ku]) / (rc[i] * dr) + (w[c + Nr] - w[c]) / dz) / dt;
    }
    // forward cosine transform in z, column by column
    const col = this.col, tmp = this.tmp, tc = this.dctC;
    for (let i = 0; i < Nr; i++) {
      for (let j = 0; j < Nz; j++) col[j] = p[j * Nr + i];
      dctFwd(col, 0, Nz, tmp, tc);
      for (let k = 0; k < Nz; k++) hat[k * Nr + i] = col[k];
    }
    // tridiagonal solves in r
    const dr2 = dr * dr;
    for (let k = 0; k < Nz; k++) {
      const ko = k * Nr;
      let prev = 0;
      for (let i = 0; i < Nr; i++) {
        let d = rc[i] * dr2 * hat[ko + i], a = i > 0 ? rf[i] : 0;
        if (k === 0 && i === Nr - 1) { d = 0; a = 0; }
        prev = (d - a * prev) * thM[ko + i];
        hat[ko + i] = prev;
      }
      for (let i = Nr - 2; i >= 0; i--) hat[ko + i] -= thCp[ko + i] * hat[ko + i + 1];
    }
    // inverse transform
    const sc = 2 / Nz;
    for (let i = 0; i < Nr; i++) {
      for (let k = 0; k < Nz; k++) col[k] = hat[k * Nr + i];
      col[0] *= 0.5;
      dctInv(col, 0, Nz, tmp, tc);
      for (let j = 0; j < Nz; j++) p[j * Nr + i] = col[j] * sc;
    }
    for (let j = 0; j < Nz; j++) for (let i = 1; i < Nr; i++) u[j * NU + i] -= (dt * (p[j * Nr + i] - p[j * Nr + i - 1])) / dr;
    for (let j = 1; j < Nz; j++) for (let i = 0; i < Nr; i++) w[j * Nr + i] -= (dt * (p[j * Nr + i] - p[(j - 1) * Nr + i])) / dz;
  };

  FlowSolver.prototype.kinetic = function () {
    const { Nr, Nz, u, w, v, rc } = this, NU = Nr + 1;
    let ke = 0, sw = 0;
    for (let j = 0; j < Nz; j++) for (let i = 0; i < Nr; i++) {
      const c = j * Nr + i, uc = 0.5 * (u[j * NU + i] + u[j * NU + i + 1]), wc = 0.5 * (w[c] + w[c + Nr]);
      ke += rc[i] * (uc * uc + wc * wc);
      sw += rc[i] * v[c] * v[c];
    }
    return [ke, sw];
  };

  CSTR.FlowSolver = FlowSolver;

  const pause = () => new Promise((r) => setTimeout(r, 0));
  const now = () => (typeof performance !== 'undefined' ? performance.now() : Date.now());

  /**
   * Run the flow to a statistically steady state and return time-averaged fields.
   * hooks.progress(fraction, text, solver) is called between work slices; hooks.cancelled() aborts.
   */
  CSTR.runFlow = async function (g, hooks) {
    hooks = hooks || {};
    const s = new FlowSolver(g);
    const tMin = Math.min(2.5 * g.tTurn, Math.max(0.3 * g.tTurn, (0.5 * g.R * g.R) / g.nu));
    const tMax = 9 * g.tTurn;
    const tAvg = 1.2 * g.tTurn;
    const maxSteps = 140000;
    const win = 0.25 * g.tTurn;
    let nextCheck = win, last = null, converged = false, unsteady = false, slice = now();
    const hist = [];
    while (s.t < tMax && s.steps < maxSteps) {
      s.step();
      if (!isFinite(s.torque)) throw new Error('The flow solution diverged. Try a finer grid or less extreme parameters.');
      if (s.t >= nextCheck) {
        nextCheck += win;
        const [ke, sw] = s.kinetic();
        const cur = [ke, sw, s.torque];
        hist.push(cur);
        if (last && s.t >= tMin) {
          const rel = (a, b) => Math.abs(a - b) / (Math.abs(a) + Math.abs(b) + 1e-30);
          if (rel(cur[0], last[0]) < 0.004 && rel(cur[1], last[1]) < 0.004 && rel(cur[2], last[2]) < 0.004) { converged = true; break; }
          // statistically steady: means over the last two turnovers agree even though snapshots oscillate
          const n = hist.length;
          if (n >= 8) {
            const mean = (k, a, b) => { let m = 0; for (let q = a; q < b; q++) m += hist[q][k]; return m / (b - a); };
            if ([0, 1, 2].every((k) => rel(mean(k, n - 4, n), mean(k, n - 8, n - 4)) < 0.0075)) { converged = true; unsteady = true; break; }
          }
        }
        last = cur;
      }
      if (now() - slice > 60) {
        if (hooks.cancelled && hooks.cancelled()) throw new Error('cancelled');
        if (hooks.progress) hooks.progress(Math.min(0.85, (0.85 * s.t) / Math.max(tMin * 1.6, s.t * 1.15)), 'Developing flow field', s);
        await pause();
        slice = now();
      }
    }
    // ---- averaging window
    const nc = g.Nr * g.Nz;
    const U = new Float64Array(s.u.length), W = new Float64Array(s.w.length), Vt = new Float64Array(nc), NUT = new Float64Array(nc);
    let n = 0, tq = 0;
    const tqImp = new Float64Array(s.imps.length);
    const t0 = s.t, stepCap = s.steps + (unsteady ? 60000 : 30000), tAvgUse = unsteady ? 2 * tAvg : tAvg;
    while (s.t - t0 < tAvgUse && s.steps < stepCap) {
      s.step();
      const u = s.u, w = s.w, v = s.v, nut = s.nut;
      for (let k = 0; k < u.length; k++) U[k] += u[k];
      for (let k = 0; k < w.length; k++) W[k] += w[k];
      for (let k = 0; k < nc; k++) { Vt[k] += v[k]; NUT[k] += nut[k]; }
      tq += s.torque; n++;
      for (let q = 0; q < s.imps.length; q++) tqImp[q] += s.imps[q].torque;
      if (now() - slice > 60) {
        if (hooks.cancelled && hooks.cancelled()) throw new Error('cancelled');
        if (hooks.progress) hooks.progress(0.85 + (0.15 * (s.t - t0)) / tAvgUse, 'Averaging flow field', s);
        await pause();
        slice = now();
      }
    }
    if (!isFinite(tq)) throw new Error('The flow solution diverged. Try a finer grid or less extreme parameters.');
    for (let k = 0; k < U.length; k++) U[k] /= n;
    for (let k = 0; k < W.length; k++) W[k] /= n;
    for (let k = 0; k < nc; k++) { Vt[k] /= n; NUT[k] /= n; }
    return { g, Nr: g.Nr, Nz: g.Nz, rc: s.rc, rf: s.rf, u: U, w: W, v: Vt, nut: NUT, torque: tq / n, converged, unsteady, simTime: s.t, steps: s.steps, bc: s.bc,
      imps: s.imps.map((m, q) => ({ torque: tqImp[q] / n, iTip: m.iTip, jLo: m.jLo, jHi: m.jHi })) };
  };
})(typeof globalThis !== 'undefined' ? globalThis : this);
