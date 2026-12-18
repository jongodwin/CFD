"""
Build a 3D CAD model of a CSTR Flow Lab tank from one row of a batch spreadsheet.

    python model3d/build_tank.py runs.xlsx [--row N] [--out model3d/out]

Writes tank.step (assembly of named solids, millimetres), tank.stl and tank.glb (for the
viewer), plus tank-params.json with the dimensions used and every assumption made.
Needs CadQuery and openpyxl (pip install cadquery openpyxl).

The spreadsheet gives the process geometry. Details it does not hold (plate thicknesses,
shaft and hub sizes, nozzle sizes, freeboard, part orientations) are assumed and listed in
tank-params.json under "assumptions".
"""
import argparse
import json
import math
import os

import cadquery as cq
import openpyxl

# Built-in defaults of the app (js/solver.js CSTR.DEFAULTS) for blank cells
DEFAULTS = dict(
    tankD=1.0, tankH=1.0, baffleN=4, baffleW=10, baffleGap=1.5, baffleBot=0, baffleTop=1.0,
    draftTube=0, dtD=0.5, dtBot=0.1, dtTop=0.8, ringOn=0, ringH=0.45, ringW=0.1, ringAngle=45,
    impType='pbt', impD=0.4, impC=0.25, impBlades=4, impWD=0.2, impAngle=45, impDir='down',
    impCount=1, imp2Type='pbt', imp2D=0.4, imp2C=0.65, imp2Blades=4, imp2WD=0.2, imp2Angle=45, imp2Dir='down',
    flow=2.0, inletPos=0.7, outletCount=2, out1H=0.1, out2H=1.0, out1Frac=50,
)
HUB = dict(rushton=0.25, pbt=0.1, hydrofoil=0.1, paddle=0.1)  # blade root radius / D (js/solver.js)

# spreadsheet header -> key (the app's batch template)
HEADERS = {
    'Tank diameter (m)': 'tankD', 'Liquid height (m)': 'tankH', 'Baffle count': 'baffleN',
    'Baffle width (% of T)': 'baffleW', 'Baffle wall gap (% of T)': 'baffleGap',
    'Baffle bottom height (m)': 'baffleBot', 'Baffle top height (m)': 'baffleTop',
    'Draft tube (yes/no)': 'draftTube', 'Draft tube diameter (m)': 'dtD',
    'Draft tube bottom height (m)': 'dtBot', 'Draft tube top height (m)': 'dtTop',
    'Deflector ring (yes/no)': 'ringOn', 'Ring underside height (m)': 'ringH',
    'Ring width from wall (m)': 'ringW', 'Ring top slope (deg)': 'ringAngle',
    'Impellers on shaft (1/2)': 'impCount', 'Impeller type': 'impType', 'Impeller diameter (m)': 'impD',
    'Impeller clearance (m)': 'impC', 'Impeller blades': 'impBlades', 'Impeller blade width (x D)': 'impWD',
    'Impeller blade angle (deg)': 'impAngle', 'Impeller pumping (down/up)': 'impDir',
    'Upper impeller type': 'imp2Type', 'Upper impeller diameter (m)': 'imp2D', 'Upper impeller height (m)': 'imp2C',
    'Upper impeller blades': 'imp2Blades', 'Upper impeller blade width (x D)': 'imp2WD',
    'Upper impeller blade angle (deg)': 'imp2Angle', 'Upper impeller pumping (down/up)': 'imp2Dir',
    'Flow rate (m3/h)': 'flow', 'Feed radius (x R)': 'inletPos', 'Outlets (1/2)': 'outletCount',
    'Outlet 1 height (m)': 'out1H', 'Outlet 2 height (m)': 'out2H', 'Outlet 1 share of flow (%)': 'out1Frac',
}
YES = {'yes', 'y', 'on', 'true', '1'}


def read_row(path, row):
    ws = openpyxl.load_workbook(path, data_only=True, read_only=True)
    sheet = ws['Runs'] if 'Runs' in ws.sheetnames else ws.worksheets[0]
    rows = [r for r in sheet.iter_rows(values_only=True)]
    head = [str(h).strip() if h is not None else '' for h in rows[0]]
    data = [r for r in rows[1:] if any(v not in (None, '') for v in r)]
    if not 1 <= row <= len(data):
        raise SystemExit(f'Row {row} not found: the sheet has {len(data)} run(s).')
    vals = data[row - 1]
    p = dict(DEFAULTS)
    name = ''
    for h, v in zip(head, vals):
        if h == 'Run':
            name = '' if v is None else str(v)
        key = HEADERS.get(h)
        if key is None or v in (None, ''):
            continue
        if key in ('draftTube', 'ringOn'):
            v = 1 if str(v).strip().lower() in YES else 0
        elif key in ('impType', 'imp2Type'):
            s = str(v).strip().lower()
            v = 'pbt' if s.startswith('pitch') else next((k for k in HUB if s.startswith(k)), s)
        elif key in ('impDir', 'imp2Dir'):
            v = str(v).strip().lower()
        else:
            v = float(v)
        p[key] = v
    return p, name


def build(p):
    mm = 1000.0
    R = p['tankD'] / 2 * mm
    H = p['tankH'] * mm
    A = {}  # assumptions
    t_shell = A['shell and bottom plate thickness (mm)'] = 12.0
    freeboard = A['freeboard above the liquid level (mm)'] = 600.0
    top = H + freeboard
    parts = []

    def add(name, shape, color):
        parts.append((name, shape, color))

    # ---- shell: flat bottom, open top
    shell = (cq.Workplane('XY').circle(R + t_shell).circle(R).extrude(top)
             .union(cq.Workplane('XY').workplane(offset=-t_shell).circle(R + t_shell).extrude(t_shell)))

    # ---- outlets: nozzles through the shell (positions between baffles)
    outlets = []
    n_out = int(round(p['outletCount']))
    shares = [p['out1Frac'] / 100.0, 1 - p['out1Frac'] / 100.0] if n_out == 2 else [1.0]
    heights = [p['out1H'] * mm, p['out2H'] * mm][:n_out]
    A['outlet nozzle size'] = 'sized for about 1.5 m/s at each outlet\'s share of the flow'
    A['outlet nozzle angles (deg)'] = [45.0, 225.0][:n_out]
    for k, (h, share) in enumerate(zip(heights, shares)):
        q = p['flow'] / 3600.0 * share
        d = max(100.0, math.sqrt(4 * q / (math.pi * 1.5)) * mm)
        overflow = h >= H - 1
        zc = H + d / 2 if overflow else min(max(h, d / 2 + 50), top - d / 2 - 50)  # overflow: invert at the liquid level
        ang = [45.0, 225.0][k]
        noz = (cq.Workplane('YZ').circle(d / 2 + 8).circle(d / 2).extrude(600 + t_shell)
               .translate((R - 5, 0, zc)).rotate((0, 0, 0), (0, 0, 1), ang))
        hole = cq.Workplane('YZ').circle(d / 2).extrude(t_shell + 40).translate((R - 20, 0, zc)).rotate((0, 0, 0), (0, 0, 1), ang)
        shell = shell.cut(hole)
        outlets.append(dict(name=f'Outlet {k + 1}', kind='overflow' if overflow else 'side', share=share,
                            nozzle_mm=round(d), centre_mm=round(zc), angle_deg=ang))
        add(f'Outlet {k + 1} nozzle', noz, (0.36, 0.42, 0.50))
    add('Tank shell', shell, (0.62, 0.68, 0.74))

    # ---- baffles: radial plates over their height span
    t_baf = A['baffle thickness (mm)'] = 12.0
    nb = int(round(p['baffleN']))
    bw = p['baffleW'] / 100 * p['tankD'] * mm
    gap = p['baffleGap'] / 100 * p['tankD'] * mm
    b_bot = p['baffleBot'] * mm
    b_top = min(H, p['baffleTop'] * mm)
    A['baffle angles (deg)'] = [i * 360.0 / nb for i in range(nb)] if nb else []
    for i in range(nb):
        b = (cq.Workplane('XY').box(bw, t_baf, b_top - b_bot, centered=(False, True, False))
             .translate((R - gap - bw, 0, b_bot)).rotate((0, 0, 0), (0, 0, 1), i * 360.0 / nb))
        add(f'Baffle {i + 1}', b, (0.47, 0.53, 0.60))

    # ---- deflector ring: flat underside, top sloping down toward the centre, thin inner edge
    ring = None
    if p['ringOn']:
        e = A['deflector ring inner-edge thickness (mm)'] = 25.0
        w = p['ringW'] * mm
        zb = p['ringH'] * mm
        rise = w * math.tan(math.radians(p['ringAngle']))
        prof = (cq.Workplane('XZ').polyline([(R - w, zb), (R, zb), (R, zb + e + rise), (R - w, zb + e)]).close())
        ring = prof.revolve(360, (0, 0, 0), (0, 1, 0))
        add('Deflector ring', ring, (0.85, 0.55, 0.20))

    # ---- draft tube or stilling well
    well = None
    if p['draftTube']:
        t_dt = A['draft tube wall thickness (mm)'] = 10.0
        rdt = p['dtD'] / 2 * mm
        zb = p['dtBot'] * mm
        zt = p['dtTop'] * mm
        is_well = zt >= H - 1
        zt = top if is_well else zt  # a stilling well rises through the surface to the shell top
        well = cq.Workplane('XY').workplane(offset=zb).circle(rdt + t_dt).circle(rdt).extrude(zt - zb)
        add('Stilling well' if is_well else 'Draft tube', well, (0.20, 0.55, 0.60))

    # ---- impellers, shaft, drive
    d_shaft = A['shaft diameter (mm)'] = 150.0
    imps = [('Impeller', p['impType'], p['impD'], p['impC'], p['impBlades'], p['impWD'], p['impAngle'], p['impDir'])]
    if int(round(p['impCount'])) == 2:
        imps.append(('Upper impeller', p['imp2Type'], p['imp2D'], p['imp2C'], p['imp2Blades'], p['imp2WD'], p['imp2Angle'], p['imp2Dir']))
    A['rotation'] = 'counter-clockwise seen from above'
    A['blade form'] = 'flat pitched plates (real hydrofoils are cambered and twisted)'
    t_blade = A['blade thickness (mm)'] = 20.0
    lowest = min(C for _, _, _, C, *_ in imps) * mm
    for name, typ, D, C, nbl, wd, ang, direction in imps:
        D *= mm; C *= mm
        r_hub = HUB.get(typ, 0.1) * D
        hub_h = max(200.0, wd * D * math.sin(math.radians(ang)) + 100)
        hub = cq.Workplane('XY').workplane(offset=C - hub_h / 2).circle(r_hub).extrude(hub_h)
        span = D / 2 - r_hub + 5
        chord = wd * D
        # leading edge (+theta side) up for down-pumping, down for up-pumping
        tilt = ang if direction == 'down' else -ang
        imp = hub
        for k in range(int(round(nbl))):
            blade = (cq.Workplane('XY').box(span, chord, t_blade)
                     .rotate((0, 0, 0), (1, 0, 0), tilt)
                     .translate((r_hub - 5 + span / 2, 0, C))
                     .rotate((0, 0, 0), (0, 0, 1), k * 360.0 / nbl + 15))
            imp = imp.union(blade)
        add(name, imp, (0.16, 0.42, 0.78))
    shaft_top = top + 1200
    shaft = cq.Workplane('XY').workplane(offset=lowest - 150).circle(d_shaft / 2).extrude(shaft_top - (lowest - 150))
    add('Shaft', shaft, (0.30, 0.33, 0.38))
    # drive support: a bridge beam across the top and a gearbox block
    beam_h, beam_w = 500.0, 400.0
    A['drive and bridge'] = 'indicative only: a 500 mm beam across the top and a gearbox block'
    bridge = (cq.Workplane('XY').box(2 * R + 2 * t_shell + 400, beam_w, beam_h, centered=(True, True, False))
              .translate((0, 0, top)).cut(cq.Workplane('XY').circle(d_shaft / 2 + 20).extrude(top + beam_h + 10)))
    gear = cq.Workplane('XY').box(1200, 900, 900, centered=(True, True, False)).translate((0, 0, top + beam_h))
    add('Drive bridge', bridge, (0.40, 0.44, 0.48))
    add('Gearbox', gear, (0.30, 0.50, 0.42))

    # ---- feed pipe to just above the liquid surface at the feed radius
    q = p['flow'] / 3600.0
    d_feed = max(100.0, math.sqrt(4 * q / (math.pi * 2.0)) * mm)
    A['feed pipe size'] = 'sized for about 2 m/s; ends 300 mm above the liquid surface'
    r_feed = p['inletPos'] * R
    feed = (cq.Workplane('XY').workplane(offset=H + 300).circle(d_feed / 2 + 8).circle(d_feed / 2)
            .extrude(shaft_top - (H + 300)).translate((0, -r_feed, 0)))
    add('Feed pipe', feed, (0.55, 0.40, 0.70))

    info = dict(units='mm', R=R, H=H, top=top, t_shell=t_shell, outlets=outlets, feed_radius=r_feed, feed_pipe_mm=round(d_feed),
                baffles=dict(count=nb, width=bw, gap=gap, bottom=b_bot, top=b_top),
                ring=dict(inner=R - p['ringW'] * mm, underside=p['ringH'] * mm, width=p['ringW'] * mm, slope=p['ringAngle']) if p['ringOn'] else None,
                well=dict(diameter=p['dtD'] * mm, bottom=p['dtBot'] * mm, top=p['dtTop'] * mm) if p['draftTube'] else None,
                impellers=[dict(name=n, type=t, D=D * mm, C=C * mm, blades=int(round(b)), width=wd, angle=a, pumping=d) for n, t, D, C, b, wd, a, d in imps],
                assumptions=A)
    return parts, info


def main():
    ap = argparse.ArgumentParser(description=__doc__.strip().splitlines()[0])
    ap.add_argument('spreadsheet')
    ap.add_argument('--row', type=int, default=1, help='run number (1 = first run below the header)')
    ap.add_argument('--out', default=os.path.join(os.path.dirname(__file__), 'out'))
    a = ap.parse_args()
    p, name = read_row(a.spreadsheet, a.row)
    parts, info = build(p)
    os.makedirs(a.out, exist_ok=True)
    assy = cq.Assembly(name='Tank')
    for nm, shape, rgb in parts:
        assy.add(shape, name=nm, color=cq.Color(*rgb))
    assy.export(os.path.join(a.out, 'tank.step'))
    assy.export(os.path.join(a.out, 'tank.glb'), tolerance=8.0, angularTolerance=0.15)
    cq.exporters.export(assy.toCompound(), os.path.join(a.out, 'tank.stl'), tolerance=8.0, angularTolerance=0.15)
    info.update(run=name, row=a.row, inputs=p)
    with open(os.path.join(a.out, 'tank-params.json'), 'w') as f:
        json.dump(info, f, indent=1)
    print(f'Run {a.row} ({name}): {len(parts)} parts written to {a.out}')
    for nm, *_ in parts:
        print('  -', nm)


if __name__ == '__main__':
    main()
