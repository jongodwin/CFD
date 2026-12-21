# CSTR Flow Lab

A browser app that runs a CFD simulation of a continuous stirred-tank reactor and reports
the flow field, residence time distribution (RTD) and solids suspension behaviour.
No install or build step: everything is plain JavaScript.

## Run it

Open `index.html` in a browser (double-click works), or serve the folder:

```
python3 -m http.server 8000    # then open http://localhost:8000
```

A default case solves on load in roughly 5–15 s. Change any input and press **Run simulation**.
**Save as default** stores the current inputs in your browser, so the app opens and runs with them next
time and **Reset** returns to them; **Restore original defaults** clears them.
Right-click a map to save it as an image.

### Batch runs from a spreadsheet

`batch/variability-runs.xlsx` is a template: a **Runs** sheet with a column for every input, example
rows, and result columns from **Status** on, plus an **Inputs guide** sheet. Put one case per row;
blank input cells take the base case. To run it:

- **In the app:** *Batch runs from a spreadsheet* → *Open spreadsheet…* → *Run all rows* →
  *Save spreadsheet with results*. Blank cells take the inputs that were in the form when the spreadsheet
  was opened (reopen it to change that base case). Each row also
  has *Run* (solve that scenario alone and show it), *Load inputs* (copy its inputs into the form to
  adjust and run) and, once solved, *View*. Scenario numbers (*No.*) count the runs below the header
  from 1, the same numbering as `--row` below and in `model3d/build_tank.py`.
- **From the command line** (needs `npm install` once):

  ```
  node batch/run-batch.js batch/variability-runs.xlsx                  # results written into the file
  node batch/run-batch.js runs.xlsx --out runs-results.xlsx            # leave the input file unchanged
  node batch/run-batch.js runs.xlsx --row 3                            # scenario 3 only (or --row 1,4 or --row 2-5)
  node batch/run-batch.js --template my-runs.xlsx                      # a fresh template
  ```

  Blank cells take the built-in defaults. Results are saved after every row.

Saving rewrites the workbook, so cell formatting in the Runs sheet is not kept.

### 3D CAD model of a run

`model3d/build_tank.py` builds a solid model of the tank for one row of a batch spreadsheet: shell
(flat or cone bottom), baffles, deflector ring, up to two draft tubes or stilling wells, impellers,
shaft, drive, feed pipe and outlet nozzles (side or cone bottom), each a named solid. A run with no
agitator gets no shaft or drive.

```
pip install -r model3d/requirements.txt
python model3d/build_tank.py runs.xlsx --row 1 --out model3d/out
```

It writes `tank.step` (millimetres, for CAD), `tank.stl`, `tank.glb` and `tank-params.json`, which
lists the dimensions used and every detail it had to assume (plate thicknesses, shaft, nozzle and
feed-pipe sizes, freeboard, part orientations). `model3d/out/viewer.html` shows the model in 3D with a
cutaway; serve the folder over HTTP to use it locally (`python -m http.server` in `model3d/out`).

### Speed as a ratio to the just-suspended speed

*Speed setting* → *Ratio to just-suspended speed (N/Njs)* sets the shaft speed to the given multiple
of the Zwietering just-suspended speed for the current solids and lower impeller. The form shows the
resulting rpm before you run.

Headless run (prints the metrics as JSON, used as a smoke test):

```
node test/smoke.js '{"rpm": 200, "impType": "rushton", "impAngle": 90, "impBlades": 6}'
node test/smoke.js '{"tankH": 2, "impCount": 2, "imp2C": 1.3}'   # dual impellers
node test/smoke.js '{"outletCount": 2, "out1H": 0.1, "out2H": 1, "out1Frac": 30}'   # low side outlet + overflow
node test/smoke.js '{"draftTube": 1, "dtD": 0.5, "dtBot": 0.1, "dtTop": 0.8}'       # draft tube
node test/smoke.js '{"draftTube": 1, "dtD": 0.5, "dtBot": 0.1, "dtTop": 1.0}'       # stilling well
node test/smoke.js '{"baffleBot": 0, "baffleTop": 0.5}'                              # half-height baffles
node test/smoke.js '{"ringOn": 1, "ringH": 0.45, "ringW": 0.1, "ringAngle": 45}'      # deflector ring
```

## Inputs

| Group | Parameters |
|---|---|
| Tank | diameter, liquid height, flat or cone bottom (cone angle from horizontal and bottom-opening diameter; heights are then measured from the bottom of the cone) |
| Baffles | count (0 = unbaffled), width, wall gap, bottom and top height (part-height baffles) |
| Draft tubes | up to two concentric tubes, each with diameter, bottom height and top height; a top at the liquid level makes a tube a stilling well open only at the bottom |
| Deflector ring | none, or a bevelled ring on the tank wall with underside height, width from the wall and top slope; the solids' angle of repose decides whether solids slide off its top |
| Agitator | no agitator, or single or dual impellers on one shaft; shaft speed in rpm, or as a ratio to the just-suspended speed (N/Njs) |
| Impeller(s) | for each impeller: type, diameter, height above the bottom, blade count, blade width, blade angle, pumping direction |
| Fluid | viscosity, density |
| Through-flow | flow rate, feed radius, one or two outlets, each on the side wall at a set height (equal to the liquid level for an overflow) or, with a cone, at the cone's bottom opening; share of the flow through each |
| Solids | one particle size, or a distribution of up to five sizes with mass shares; particle density; feed solids concentration (the tank loading when there is no through-flow); angle of repose |
| Numerics | grid resolution |

## Outputs

- **Operating point**: Reynolds number, shaft power and power number (per impeller and shaft total), pumping flow and flow number,
  circulation time, blend time (Grenville correlation), residence time.
- **Static flow visuals**: streamlines over in-plane speed, velocity vectors, swirl velocity,
  local mean age, solids concentration. Hover for local values.
- **RTD**: E(θ) and F(t) against an ideal CSTR, combined and for each outlet, mean and variance, tanks-in-series equivalent,
  breakthrough and t10/t50/t90, early bypass, well-mixed volume fraction.
- **Solids (long-term steady state)**: terminal and hindered settling velocity, Zwietering just-suspended speed
  and N/Njs; steady tank inventory and solids residence time, settled-bed volume and depth, axial concentration
  profile, cloud height, uniformity, and each outlet's concentration and share of the solids, with the
  solids out / solids in balance as a check. With a size distribution: each size's settling velocity,
  hold-up, profile and split between the outlets, the partition curve (actual and corrected for the water
  split), the cut sizes d50 and d50c, and the imperfection.

## Model

| Part | Method |
|---|---|
| Flow (`js/solver.js`) | Incompressible Navier–Stokes with swirl on a 2-D axisymmetric (r, z) staggered grid. Van Leer advection, projection method, direct pressure solve (fast cosine transform in z, tridiagonal in r), mixing-length eddy viscosity, power-law wall function. Run to steady state, then time-averaged. |
| Impeller | Blade-element normal-force source in the swept volume. Radial or axial pumping follows from blade angle and rotation. Dual impellers are two independent sources on the same shaft. |
| Baffles | Drag on swirl in the annulus and height span the baffles occupy. |
| Deflector ring | Solid cells in a staircase following the ring's profile. Zero flow through every fluid–solid face is enforced in the same capacitance-matrix correction as the draft tube. Transport does not enter the ring; settling onto a top steeper than the angle of repose is redirected inward, cell by cell, off its edge. On a shallower top a deposit is predicted unless the near-surface flow exceeds the Shields threshold; it grows to a wedge at the angle of repose. |
| Draft tube | Thin impermeable cylinder. Zero flow through the wall is enforced exactly with a capacitance-matrix correction to the direct pressure solve; both faces have wall-function friction, and the RTD and solids transport do not cross it. |
| RTD and mean age (`js/analysis.js`) | Tracer step transported on the frozen mean flow (upwind finite volume, L-stable SDIRK2, banded direct solver). Mean age from a steady solve. |
| Solids | Not tracked as particles. Schiller–Naumann terminal velocity, Richardson–Zaki hindered settling, and a drift-flux balance (settling against turbulent dispersion and liquid transport). With through-flow the feed concentration is fixed and the steady state is found by implicit pseudo-time stepping until the inventory stops changing, so the discharge carries exactly the feed solids; settling shuts off as cells approach packing, which builds a bed. Zwietering correlation for the just-suspended speed. |
| Size distribution | One drift-flux field per size class, each settling at its own velocity, hindered by the total concentration (Richardson–Zaki with that class's exponent) and stopped by packing of the total. The steady state needs every class to balance. Partition P = share of a size leaving through the coarse outlet; corrected Pc = (P − Rf)/(1 − Rf), with Rf that outlet's water split; cut sizes interpolated in log size. |

### Limits

- Axisymmetric: blade-to-blade and baffle-to-baffle detail, trailing vortices and surface vortexing
  are averaged out. The feed is a ring at the surface and each outlet is a slot round the side wall.
- With two outlets the flow split is imposed as fixed outflow rates (a pump or valve on each line), not
  found from hydraulics.
- Flat bottom, flat free surface, Newtonian liquid, no gas.
- Power and pumping numbers come from the solved field and typically land within about 30% of
  published values (for example Rushton Np ≈ 4.3 against 5; pitched blade Np ≈ 1.1 against 1.3).
- Cone bottom: the cone wall is a staircase of grid cells, solids slide down it only when it is steeper
  than the angle of repose, baffles act only above it, and the just-suspended correlation is for flat
  bottoms. A cone-bottom outlet also passes solids settling out through the opening.
- No agitator: only the feed and discharge move the liquid; power, pumping and Njs are not reported.
- Two draft tubes are concentric with the shaft; their diameters must differ by at least two grid cells
  where their heights overlap.
- Deflector ring: its height, width and slope are rounded to the grid, and its inner edge is one cell thick.
  In an axisymmetric model a stilling well must be centred on the shaft, where the flow the ring turns
  inward arrives; a real well near the wall would sit in the near-wall zone above the ring, whose upflow
  and solids the app reports.
- Draft tube: its diameter and ends are rounded to the grid. It must leave a gap above the tank floor, and
  impellers within its height must fit inside it. A top at the liquid level (or within one grid cell of it)
  makes it a stilling well; the feed must then land clearly inside or outside it. Blend-time and just-suspended correlations are for
  open tanks, so with a draft tube the blend time is not shown and Njs is indicative only.
- Dual impellers: the just-suspended speed uses the lower impeller, and the blend-time correlation uses total shaft power, which is approximate for multi-impeller shafts.
- Solids do not feed back on the liquid flow. The Zwietering constant S is estimated from impeller
  type, D/T and clearance.
- Intended for screening and comparing options. Confirm critical designs with 3-D CFD or tests.
