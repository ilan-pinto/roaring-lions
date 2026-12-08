import sys, json, numpy as np
def comps(P, w, h):
    m = np.zeros((h, w), bool); m[P[:,1], P[:,0]] = True
    lab = np.zeros(m.shape, int); out = []; n = 0
    for y, x in zip(*np.nonzero(m)):
        if lab[y, x]: continue
        n += 1; st = [(y, x)]; lab[y, x] = n; pts = []
        while st:
            cy, cx = st.pop(); pts.append((cy, cx))
            for dy in (-1, 0, 1):
                for dx in (-1, 0, 1):
                    yy, xx = cy + dy, cx + dx
                    if 0 <= yy < h and 0 <= xx < w and m[yy, xx] and not lab[yy, xx]:
                        lab[yy, xx] = n; st.append((yy, xx))
        a = np.array(pts)
        cols = {}
        for yy, xx in pts: cols[xx] = cols.get(xx, 0) + 1
        out.append(dict(n=len(pts), w=int(a[:,1].max() - a[:,1].min() + 1), hgt=int(a[:,0].max() - a[:,0].min() + 1), colmax=max(cols.values()), x=(int(a[:,1].min()), int(a[:,1].max()))))
    return sorted(out, key=lambda c: -c['n'])
for f in sys.argv[1:]:
    o = json.load(open(f)); P = np.array([[p[0], p[1]] for p in o['pts']], int)
    if len(P) == 0: print(f, 'no over-1 px'); continue
    cs = comps(P, o['w'], o['h'])
    runs = [c for c in cs if c['w'] >= 4 * c['hgt'] and c['w'] >= 20]
    print(f.split('/')[-2], f.split('/')[-1], f"over {len(P)} px; tube runs (w >= 4h, w >= 20): {len(runs)}; max column height in a tube run: {max([c['colmax'] for c in runs], default=0)}")
    for c in cs[:6]: print('   ', c)
