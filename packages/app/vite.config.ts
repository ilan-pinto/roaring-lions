import { defineConfig } from 'vite';
import { fileURLToPath } from 'node:url';
import { readFileSync } from 'node:fs';
import { execSync } from 'node:child_process';
import { palettePlugin } from './vite-plugin-palette.ts';
import { cursorsPlugin } from './vite-plugin-cursors.ts';
import { assetWatchPlugin } from './vite-plugin-asset-watch.ts';
import { localesPlugin } from './vite-plugin-locales.ts';
import { RAPIER_PACKAGE, rapierWasmPlugin } from './vite-plugin-rapier-wasm.ts';
import { DEMO_CUT_ENV, demoCutDefine, demoCutFromEnv, demoCutPlugin } from './vite-plugin-demo-cut.ts';

// The version shown in the menu and the HUD. Root package.json is the single
// source of truth; only major.minor is displayed, so a patch bump is invisible.
const pkg = JSON.parse(
  readFileSync(new URL('../../package.json', import.meta.url), 'utf8')
) as { version: string };
const [major, minor] = pkg.version.split('.');
const GAME_VERSION = `${major}.${minor}`;
// The FULL version, for the service worker's cache name and worker URL
// (`src/service-worker.ts`). Not `GAME_VERSION`: a patch release changes the
// hashed assets, and a cache that survived it would serve the old ones.
const APP_BUILD = pkg.version;
// The exact commit, for a feedback note (GH-464): `main` deploys per push, so
// two deploys can share a version, and a replay needs the commit. Cloudflare
// Workers Builds names it in `WORKERS_CI_COMMIT_SHA`, GitHub Actions in
// `GITHUB_SHA`; a local build asks git; anything else ships without one.
function appCommit(): string {
  const fromEnv = process.env.WORKERS_CI_COMMIT_SHA ?? process.env.GITHUB_SHA;
  let sha = fromEnv ?? '';
  if (sha === '') {
    try {
      sha = execSync('git rev-parse HEAD', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    } catch {
      sha = '';
    }
  }
  sha = sha.toLowerCase();
  return /^[0-9a-f]{7,40}$/.test(sha) ? sha : '';
}
const APP_COMMIT = appCommit();
// GH-1418: the desktop demo's content cut, set only by `tools/desktop/build-local.mjs`; null (the full game) otherwise.
const DEMO_CUT = demoCutFromEnv(process.env[DEMO_CUT_ENV]);

export default defineConfig({
  // The palette reaches CSS as --rl-* custom properties, from the same
  // data/palette.json the renderer and the sprite pipeline read.
  plugins: [
    palettePlugin(new URL('../../data/palette.json', import.meta.url)),
    cursorsPlugin(new URL('../../data/palette.json', import.meta.url)),
    // The GLBs live in `art/`, which is above this package and therefore
    // outside the dev server's watcher — so adding one left the mesh
    // directory listing Vite bakes into `main.ts` stale, and the app booted
    // into a GLTFLoader `<!doctype` error (GH-147). See the plugin's own
    // header; the `touch packages/app/src/main.ts` workaround is retired.
    assetWatchPlugin(),
    // GH-1406 part 4: `data/locales/<lang>/{missions,units}.json` served at `/locales/<lang>/...`, where the overlay loaders fetch them
    // (the publicDir is `assets/`, which holds no locales). Dev middleware and build assets; the set is derived from the directory.
    // ...and the chrome catalogue `loadLocale` fetches at `/locales/<id>.json`, a sibling of `src/i18n/en.json` (none ships yet).
    localesPlugin(new URL('../../data/locales/', import.meta.url), new URL('./src/i18n/', import.meta.url)),
    // GH-1418: `demo-cut.json` beside index.html in a demo build (nothing otherwise), for the packager's check.
    demoCutPlugin(DEMO_CUT),
    // GH-1874: Rapier's WASM fetched from the file its package ships, not decoded from a base64 literal the page keeps for life.
    rapierWasmPlugin(),
  ],
  // GH-1874: served unbundled in dev, so the plugin above sees the module and the WASM URL keeps the package's base.
  optimizeDeps: { exclude: [RAPIER_PACKAGE] },
  // Build-time constant: no runtime fetch, and it works the same on Pages.
  define: {
    __GAME_VERSION__: JSON.stringify(GAME_VERSION),
    __APP_BUILD__: JSON.stringify(APP_BUILD),
    __APP_COMMIT__: JSON.stringify(APP_COMMIT),
    __DEMO_MISSIONS__: demoCutDefine(DEMO_CUT),
  },
  // GitHub Pages serves the app from /<repo>/, so asset URLs need that
  // prefix; local dev and the preview harness stay at the root.
  base: process.env.VITE_BASE ?? '/',
  build: {
    rolldownOptions: {
      output: {
        // GH-943 P1 (T7): three's SimplexNoise (a dependency-free leaf) is imported by the legacy AO noise (`ao-occluder.ts`, in the
        // ThreeRenderer chunk) AND by the node AO's DenoiseNode addon (its own lazy chunk). Left alone the bundler hoists it into
        // ThreeRenderer, so the DenoiseNode chunk -- and with it the node backend -- statically loads the chunk that carries the legacy
        // composer, and the bundle census fails. A chunk of its own (about 3 kB) is imported by both and imports neither.
        // GH-943 P3 (T1): the same for the two import-free twin-side modules (`twin-identity.ts`, `material-names.ts`): the legacy
        // clone sites and the node census and twins both read them, and hoisted into ThreeRenderer they make the node backend load
        // the legacy composer (the bundle census caught exactly that). A chunk of their own imports nothing.
        // GH-1705 A1: `fx-transmittance-blend.ts` joins them for the same reason (the legacy FX and every FX twin call it; import-free).
        codeSplitting: {
          groups: [
            { name: 'simplex-noise', test: /three[\\/]examples[\\/]jsm[\\/]math[\\/]SimplexNoise\.js$/ },
            { name: 'twin-seam', test: /packages[\\/]render[\\/]src[\\/]three[\\/](twin-identity|material-names|fx-transmittance-blend)\.ts$/ },
          ],
        },
      },
    },
  },
  // The preview harness assigns a port via PORT; default to 5173 otherwise.
  server: {
    port: Number(process.env.PORT) || 5173,
    strictPort: false,
    // N0: `/api/*` goes to a local `wrangler dev --port 8787` so a room can be
    // tested without a deploy. Only reached when something calls /api.
    // `LIONS_API_TARGET` is set only by `tools/src/net/rejoin-measure.ts`, which
    // points it at the local relay; unset, the target is unchanged.
    proxy: { '/api': { target: process.env.LIONS_API_TARGET ?? 'http://localhost:8787', ws: true } },
  },
  // Serve repo-root assets/ statically: assets/audio/x.ogg → /audio/x.ogg.
  // Keeps one source of truth for assets (ART_PIPELINE §9) instead of a
  // second copy under the app package.
  publicDir: fileURLToPath(new URL('../../assets', import.meta.url)),
});
