// GH-2113 done-when sheet composer (THROWAWAY, never merged). Reads <dir>/manifest.json from _gh2113_sheet.ts and writes one HTML
// sheet per theme: rows = the six vehicles, columns = the four colour-vision variants, a zoom-1 block and a zoom-3 block of 1:1
// centre crops of the 3840x2160 frames. A missing frame shows as a labelled gap, never silently.
//   node tools/src/perf/_gh2113_compose.cjs <dir>        (pngjs from tools/node_modules; PNGJS=<path> overrides)
const fs = require('fs');
const path = require('path');
const { PNG } = require(process.env.PNGJS || require('module').createRequire(path.join(__dirname, '..', '..', 'package.json')).resolve('pngjs'));

const dir = path.resolve(process.argv[2] || '');
const man = JSON.parse(fs.readFileSync(path.join(dir, 'manifest.json'), 'utf8'));
const shots = new Map(man.shots.map((s) => [s.file, s]));
const VEHICLES = [
  ['mbt_lavi', 'Lavi'], ['mbt_lavi_camo', 'Ambush Tank'], ['officer_armour', 'command Lavi'],
  ['ifv_namer', 'Namer'], ['apc_eitan', 'Eitan'], ['apc_kipod', 'Kipod'],
];
const CVD = ['default', 'deuteranopia', 'protanopia', 'tritanopia'];
const THEMES = [['arid', 'beit_sahwan_outskirts'], ['highland', 'umm_zeitoun_4']];
const SZ = { 1: [400, 400], 3: [900, 700] };
const crop = (f, w, h) => {
  const a = PNG.sync.read(fs.readFileSync(path.join(dir, f)));
  const x0 = Math.round((a.width - w) / 2), y0 = Math.round((a.height - h) / 2);
  const o = new PNG({ width: w, height: h });
  for (let y = 0; y < h; y++) a.data.copy(o.data, y * w * 4, ((y0 + y) * a.width + x0) * 4, ((y0 + y) * a.width + x0 + w) * 4);
  return `data:image/png;base64,${PNG.sync.write(o).toString('base64')}`;
};
const first = man.shots[0] || {};
let missing = 0;
for (const [theme, map] of THEMES) {
  let body = '';
  for (const z of [1, 3]) {
    const [w, h] = SZ[z];
    body += `<h2>Zoom ${z}${z === 1 ? ' (play zoom)' : ''}: 1:1 crop, ${w}x${h} px of the 3840x2160 frame, centred on the pair: the Sarim (side 1) in front, the KDF (side 0) behind${z === 3 ? '; shown at 0.44x' : ''}</h2>`;
    body += `<div class="hdr"><div></div>${CVD.map((c) => `<div>${c}</div>`).join('')}</div>`;
    for (const [v, label] of VEHICLES) {
      const cells = CVD.map((c) => {
        const f = `${v}_${theme}_${c}_z${z}.png`;
        if (!shots.has(f) || !fs.existsSync(path.join(dir, f))) { missing++; return `<div class="gap">missing: ${f}</div>`; }
        return `<img src="${crop(f, w, h)}">`;
      }).join('');
      body += `<div class="row"><div class="lab"><b>${label}</b><br>${v}</div>${cells}</div>`;
    }
  }
  const file = path.join(dir, `sheet_${theme}.html`);
  fs.writeFileSync(file, `<!doctype html><meta charset="utf-8"><style>
body{margin:0;padding:16px 20px;background:#1b1b1b;color:#e8e4da;font:15px/1.35 -apple-system,Helvetica,sans-serif;width:1820px}
h1{font-size:22px;margin:0 0 4px}.c{color:#bdb6a6;margin:0 0 10px;font-size:13px}h2{font-size:16px;margin:14px 0 6px}
.hdr,.row{display:grid;grid-template-columns:120px repeat(4,400px);gap:12px;margin-bottom:8px}.hdr div{font-weight:600}.lab{font-size:13px;color:#cfc8b8}
img{display:block;width:400px}.gap{width:400px;height:120px;border:1px dashed #a55;color:#e99;font-size:12px;padding:6px;box-sizing:border-box}
</style><h1>GH-2113: the cloth panel on the six marked vehicles, ${theme} (${map}), four colour-vision variants</h1>
<p class="c">${first.gpu || 'GPU unknown'} &middot; ${first.viewport || '?'} CSS at DPR ${first.dpr || '?'} &middot; preset ${first.quality || '?'} &middot; build ${man.build || 'see manifest'} &middot; a KDF (side 0) and a Sarim (side 1) of each type spawned at tick ${first.tick ?? '?'} by a probe, no tick after (nothing fired), the Sarim identified to side 0 &middot; frame loop frozen &middot; map's own time of day &middot; music off &middot; fog, overlays, tunnel-xray and HUD hidden &middot; officer_armour drawn as a Lavi whose GLB request is served officer_armour.glb</p>${body}`);
  console.log(`wrote ${file}`);
}
console.log(missing === 0 ? 'all 96 frames present' : `MISSING ${missing} of 96 frames`);
process.exitCode = missing === 0 ? 0 : 1;
