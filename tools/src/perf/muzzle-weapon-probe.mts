// GH-3083: prints measureWeaponTips(<glb>) as JSON ({ <weapon bone>: { verts, tip, butt } }), the input of `muzzle-look.ts --tips=`.
import { measureWeaponTips } from './foot-muzzle-measure';
console.log(JSON.stringify(await measureWeaponTips(process.argv[2])));
