import { defineConfig } from 'eslint/config';
import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import globals from 'globals';
import { PORTED_FILES, portedFilesBlocks } from './tools/webgpu_ratchet.mjs';
import { ROAR_FENCE, COSMETICS_FENCE, RENDER_DEP_SELECTOR, RATCHET_BASE } from './tools/webgpu_fences.mjs';
import { physicsFencePlugin } from './tools/physics_fence.mjs';

const ECON_MSG = '@lions/economy imports @lions/sim and @lions/data only (GH-1075 A0, CLAUDE.md dependency direction).';
const SIM_MSG =
  'Banned in @lions/sim (invariant 2, CLAUDE.md): the sim is Q16.16 fixed-point. ' +
  'Math.sin/cos/pow/exp are not bit-identical across JS engines. Use fx.* from packages/sim/src/fixed.ts.';

const TIME_MSG =
  'Banned in @lions/sim (invariant 1, CLAUDE.md): the sim runs a fixed 20 Hz tick and never reads wall time.';

// The standing bundle rule's restricted imports for packages/app (see the block that
// applies them, below), named so the Roar-coin fence can extend them rather than
// replace them: flat config keeps ONE `no-restricted-imports` option object per file.
const APP_RESTRICTED = {
  paths: [
    {
      name: '@lions/render/three',
      message:
        'ThreeRenderer must reach packages/app only via a dynamic import() (see main.ts) -- a static ' +
        'import puts three.js in the main chunk. See CLAUDE.md\'s standing bundle rule.',
    },
    {
      name: '@lions/render/three-campaign',
      message:
        'The campaign board is three.js. It must reach packages/app via a dynamic import() ' +
        '(see ui/worldmap3d.ts) -- a static one puts three.js in the main chunk for every ' +
        'player, including one with no WebGL2 who is served the flat PNG board instead ' +
        'and will never draw it. Same rule as @lions/render/three above.',
    },
    {
      name: '@lions/render/three-front',
      message:
        'The scene host is three.js. It must reach packages/app via a dynamic import() ' +
        '(see ui/scene-host.ts) -- a static one puts three.js in the main chunk for every ' +
        'player, including one with reduced motion who is shown the plate instead.',
    },
    {
      name: '@lions/render/three-garage',
      message:
        'The garage\'s turnable model is three.js. It must reach packages/app via a dynamic import() ' +
        '(see ui/garage-viewer.ts) -- a static one puts three.js in the main chunk for every ' +
        'player, including one who never opens the brigade screen.',
    },
    {
      name: '@lions/render/terrain',
      message:
        'The terrain barrel exists for specs (packages/render\'s own test suite above all) to ' +
        'build real geometry from shipped map data -- production app code has no use for the pure ' +
        'builders directly, and this path is also how ../camera and its three.js import used to leak in.',
    },
    {
      name: '@lions/render/three-camera',
      message:
        'three/camera.ts is three.js-dependent. Production app code asks the renderer for projection ' +
        '(Renderer.worldToScreen) rather than importing either backend\'s arithmetic directly.',
    },
    // `three` itself, which this list did not name until #574 step 3:
    // CLAUDE.md says three.js may be imported only under
    // packages/render/src/three/**, but the block below guarded only
    // packages/render/src, so `import * as THREE from 'three'` in
    // packages/app linted clean (measured on eslint 9 before the
    // upgrade). Static or not, it is the same main-chunk leak.
    {
      name: 'three',
      message:
        'Only packages/render/src/three/** may import three.js. packages/app reaches it through ' +
        'the dynamic-import doors above, never directly. See CLAUDE.md\'s standing bundle rule.',
    },
  ],
  // Subpaths (`three/addons/...`, `three/webgpu`) are not matched by a
  // `paths` entry, which compares the whole specifier.
  patterns: [
    {
      group: ['three/*'],
      message:
        'Only packages/render/src/three/** may import three.js, subpaths included. See CLAUDE.md\'s standing bundle rule.',
    },
  ],
};

// GH-317 (gate G-V2): the Roar-coin wallet is single-player. Coin-bought units and tiers
// never reach a versus room (G-V1), and the simulation never learns a coin exists
// (invariant 4). These modules stay out of the sim, the renderer, the net package and
// the app's versus plumbing (`packages/app/src/net/**`, `match-world.ts` above all): a
// room's kit is a claim the shell hands it (`OpenDeps.tiers`), never a read of the wallet.

export default defineConfig(
  {
    // `.claude/worktrees/` holds throwaway checkouts of this same repository.
    // Without this, eslint walks into them and lints a second copy of the tree
    // whose env is never resolved -- 45 no-undef errors on `console`/`process`
    // in files that are already clean here. A red gate made entirely of false
    // positives is worse than no gate, because people learn to skip it.
    // `dist-*` as well as `dist`, and that is not tidiness. A browser check
    // in this tree means `vite build --outDir <somewhere>`, and a shared
    // worktree has several sessions doing it at once: observed 2026-09-02,
    // `packages/app/dist-campaign` and `packages/app/dist-cursorverify`
    // together turned `pnpm lint` red with **8,631 errors**, every one of
    // them `no-undef` on a minified bundle, in two directories neither
    // session had any reason to think eslint would walk. A gate made
    // entirely of another agent's build output is the same failure the
    // `.claude/worktrees/**` entry below already exists to prevent.
    //
    // `.superpowers/` is the same argument once more: `.gitignore` calls it
    // "never committed" scratch, and a throwaway Playwright driver left in
    // it should not be able to fail the repository's lint gate.
    ignores: [
      '**/node_modules/**',
      '**/dist/**',
      '**/dist-*/**',
      '**/*.d.ts',
      '.claude/worktrees/**',
      '.superpowers/**',
      // Vendored, minified, and not ours: the Draco decoder copied out of the
      // `three` package (`assets/draco/`, level load time step 4). Same class
      // of noise as a build output -- linting it produced 179 errors, every
      // one of them `no-undef` on `module`/`define`/`exports` in an UMD
      // wrapper.
      'assets/draco/**',
      // Wrangler's local dev state (WP-T1) -- generated, gitignored, not ours.
      '.wrangler/**',
    ],
  },
  eslint.configs.recommended,
  ...tseslint.configs.recommended,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    files: ['packages/app/**/*.ts', 'packages/render/**/*.ts'],
    languageOptions: { globals: { ...globals.browser } },
  },
  {
    files: ['tools/**/*.ts', 'tools/**/*.mjs', '*.mjs', 'packages/app/vite.config.ts'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // The service worker (level load time step 5). Linted rather than
    // ignored -- it is code this repository wrote and the one file that can
    // brick the deployed site -- but it runs in a worker scope, where `self`,
    // `caches` and `clients` are the globals and `window` does not exist.
    files: ['assets/sw.js'],
    languageOptions: { globals: { ...globals.serviceworker } },
  },

  // ------------------------------------------------------------------
  // Invariant enforcement for @lions/sim. This block is the mechanical
  // form of CLAUDE.md's invariants 1 and 2 — it exists so they can never
  // be violated by accident. Test files are exempt below: tests may use
  // Math as a floating-point *oracle* to verify fixed-point results.
  // ------------------------------------------------------------------
  {
    files: ['packages/sim/src/**/*.ts'],
    rules: {
      '@typescript-eslint/no-non-null-assertion': 'error',
      'no-restricted-globals': [
        'error',
        { name: 'Math', message: SIM_MSG },
        { name: 'Date', message: SIM_MSG },
        { name: 'parseFloat', message: SIM_MSG },
        { name: 'performance', message: TIME_MSG },
        { name: 'setTimeout', message: TIME_MSG },
        { name: 'setInterval', message: TIME_MSG },
        { name: 'requestAnimationFrame', message: TIME_MSG },
        {
          name: 'crypto',
          message:
            'Banned in @lions/sim (invariant 3): randomness comes from the seeded per-entity PRNG, rng(entityId).',
        },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Number', property: 'parseFloat', message: SIM_MSG },
      ],
      'no-restricted-syntax': [
        'error',
        {
          selector: 'Literal[value=type(number)][raw=/\\./]',
          message:
            'Float literals are banned in @lions/sim (invariant 2). All values are Q16.16 — build them with fx.from at the boundary or integer expressions inside.',
        },
        {
          selector: 'Literal[value=type(number)][raw=/^[0-9][0-9_]*[eE]/]',
          message:
            'Exponent-notation literals are banned in @lions/sim (invariant 2). Use explicit integers.',
        },
        {
          selector: 'ImportDeclaration[source.value=/^[^.]/]',
          message: '@lions/sim imports NOTHING (CLAUDE.md package layout). Only relative imports are allowed.',
        },
        {
          selector: 'ImportDeclaration[source.value=/\\.test-helper/]',
          message: 'Test helpers are for *.test.ts only; a non-test sim file must not import one.',
        },
        {
          // The same ban, by every other door: a re-export (named or star) and a dynamic import.
          selector:
            'ExportNamedDeclaration[source.value=/\\.test-helper/], ExportAllDeclaration[source.value=/\\.test-helper/], ImportExpression[source.value=/\\.test-helper/]',
          message: 'Test helpers are for *.test.ts only; a non-test sim file must not import, re-export or dynamically import one.',
        },
        {
          selector: 'ExportNamedDeclaration[source.value=/^[^.]/]',
          message: '@lions/sim imports NOTHING (CLAUDE.md package layout). Only relative re-exports are allowed.',
        },
        {
          selector: 'ExportAllDeclaration[source.value=/^[^.]/]',
          message: '@lions/sim imports NOTHING (CLAUDE.md package layout). Only relative re-exports are allowed.',
        },
      ],
    },
  },
  {
    // The golden replay worlds (the runtime sink world, moved out of a spec in S2, and the witness's runtime worlds) are test support: they hold the same float-literal fixtures the
    // specs do. Named as the exact file (not a glob), and the sim block above bans importing any
    // `.test-helper`, so only specs can reach it.
    files: [
      'packages/sim/src/**/*.test.ts',
      'packages/sim/src/golden-worlds.test-helper.ts',
      'packages/sim/src/runtime-sink-world.test-helper.ts',
      'packages/sim/src/runtime-forward-world.test-helper.ts',
      'packages/sim/src/runtime-versus-works-world.test-helper.ts',
      'packages/sim/src/snapshot-witness-worlds.test-helper.ts',
      'packages/sim/src/gate-world.test-helper.ts',
      'packages/sim/src/civ-fire-world.test-helper.ts',
      'packages/sim/src/air-only-world.test-helper.ts',
      'packages/sim/src/runs-world.test-helper.ts',
      'packages/sim/src/wire-world.test-helper.ts',
      'packages/sim/src/rise-world.test-helper.ts',
      'packages/sim/src/idle-wall-world.test-helper.ts',
      'packages/sim/src/turret-world.test-helper.ts',
      'packages/sim/src/device-world.test-helper.ts',
      'packages/sim/src/magazine-world.test-helper.ts',
      'packages/sim/src/restock-world.test-helper.ts',
      'packages/sim/src/wing-world.test-helper.ts',
      'packages/sim/src/sortie-world.test-helper.ts',
      'packages/sim/src/officer-world.test-helper.ts',
      'packages/sim/src/officer-runtime-world.test-helper.ts',
      'packages/sim/src/splash-wounded-world.test-helper.ts',
      'packages/sim/src/runtime-priority-world.test-helper.ts',
      'packages/sim/src/splash-wounded-world.test-helper.ts',
      'packages/sim/src/repair-world.test-helper.ts',
      'packages/sim/src/breach-world.test-helper.ts',
      'packages/sim/src/runtime-surrender-world.test-helper.ts',
    ],
    rules: {
      'no-restricted-globals': 'off',
      'no-restricted-properties': 'off',
      'no-restricted-syntax': 'off',
    },
  },

  // Dependency direction is one-way: app → render → sim, data is a leaf.
  {
    files: ['packages/render/src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        RENDER_DEP_SELECTOR,
      ],
    },
  },
  {
    files: ['packages/data/src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportDeclaration[source.value=/^@lions/]',
          message: '@lions/data is a leaf and imports no other package (CLAUDE.md dependency direction).',
        },
      ],
    },
  },
  {
    files: ['packages/net/src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportDeclaration[source.value=/^@lions\\u002F(app|data|render|worker)/]',
          message: '@lions/net may import @lions/sim only (network design §3.1: app → net → sim).',
        },
      ],
    },
  },
  {
    files: ['packages/economy/src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportDeclaration[source.value=/^@lions\\u002F(app|render|worker|net)/]',
          message: ECON_MSG,
        },
        {
          selector: 'ImportDeclaration[source.value=/\\u002F(app|render|worker|net)\\u002Fsrc\\u002F/]',
          message: ECON_MSG,
        },
        {
          selector: 'ExportNamedDeclaration[source.value=/^@lions\\u002F(app|render|worker|net)/]',
          message: ECON_MSG,
        },
        {
          selector: 'ExportNamedDeclaration[source.value=/\\u002F(app|render|worker|net)\\u002Fsrc\\u002F/]',
          message: ECON_MSG,
        },
        {
          selector: 'ExportAllDeclaration[source.value=/^@lions\\u002F(app|render|worker|net)/]',
          message: ECON_MSG,
        },
        {
          selector: 'ExportAllDeclaration[source.value=/\\u002F(app|render|worker|net)\\u002Fsrc\\u002F/]',
          message: ECON_MSG,
        },
      ],
    },
  },
  {
    files: ['packages/worker/src/match/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [ROAR_FENCE, ...COSMETICS_FENCE] }] },
  },
  {
    files: ['packages/worker/src/**/*.ts'],
    languageOptions: { globals: { ...globals.serviceworker } },
  },
  {
    files: ['tools/src/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector: 'ImportDeclaration[source.value=/^@lions\\u002F(app|render)/]',
          message: 'tools may import @lions/sim and @lions/data only.',
        },
      ],
    },
  },

  // Bundle regression guard (CLAUDE.md's "standing bundle rule"): three.js
  // must never reach the main chunk. That happened once already, live
  // through all of Phase B1 while Pixi was the default, and cost 464 kB --
  // every player downloading a second renderer. With Pixi retired (WP-A3.3)
  // three is the only renderer, and it still loads lazily so the menu and
  // the shell paint before ~600 kB of it arrives. Nothing but
  // convention stopped `packages/app/src` production code from statically
  // importing one of the three doors that reach three.js
  // (`@lions/render/three`, `/terrain`, `/three-camera`) and putting the
  // regression right back.
  //
  // `no-restricted-imports` only inspects static `ImportDeclaration`/
  // `ExportNamedDeclaration` nodes; a dynamic `import()` is a distinct
  // `ImportExpression` node the rule does not look at (verified directly:
  // a scratch file with `await import('three')` against this same rule
  // lints clean), so `main.ts:582`'s `await import('@lions/render/three')`
  // -- the dynamic import that keeps `ThreeRenderer` in its own lazy chunk
  // -- is untouched by this rule while a static import of the same
  // specifier is not.
  //
  // Test files are exempt: a spec may import `@lions/render/terrain` or
  // `@lions/render/three-camera` statically to build real geometry against
  // shipped map data in `environment: 'node'` -- tests never ship in the
  // player-facing bundle, so a static import there carries none of the
  // bundle risk this rule exists to prevent.
  {
    files: ['packages/app/src/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: {
      'no-restricted-imports': ['error', APP_RESTRICTED],
    },
  },

  // The other half of the standing bundle rule, guarding the source rather
  // than the consumer.
  //
  // The rule above stops `packages/app` from taking a three.js door. This one
  // stops a three.js door from being opened somewhere it does not belong: only
  // `packages/render/src/three/**` may import three.js at all. Everything else
  // under `packages/render/src` -- the barrel, audio, the shared projection
  // and VFX modules -- must stay three-free, or importing the barrel would
  // put three.js in the main chunk.
  //
  // This is the exact leak Phase B2's final review found: `ground.ts` imported
  // one constant from `three/camera.ts`, and `camera.ts` imports all of three,
  // so the "pure builders" barrel dragged the whole library while its own doc
  // comment said it did not. Nothing had shipped wrong -- no app code reached
  // it statically -- but the mechanism was identical to the one that put 464 kB
  // of three.js in the default player's main chunk through all of Phase B1.
  // A comment is not a guard; this is.
  {
    files: ['packages/render/src/**/*.ts'],
    ignores: ['packages/render/src/three/**'],
    rules: {
      'no-restricted-imports': [
        'error',
        {
          paths: [
            {
              name: 'three',
              message:
                'Only packages/render/src/three/** may import three.js. The barrel and the shared ' +
                'projection code must stay three-free, or three.js lands in the main chunk. ' +
                'A pure constant the shared code needs belongs in project.ts (see ELEV_STEP, WORLD_Y_PER_LIFT_PIXEL).',
            },
          ],
          // A `paths` entry compares the whole specifier, so it never caught
          // `three/addons/loaders/GLTFLoader.js` (CLAUDE.md called that
          // "discipline"). This does.
          patterns: [
            {
              group: ['three/*'],
              message: 'Only packages/render/src/three/** may import three.js, subpaths included.',
            },
            ROAR_FENCE,
            ...COSMETICS_FENCE,
          ],
        },
      ],
    },
  },
  // The same fence where nothing else restricts imports yet: three's own folder, the sim
  // and the net package. (The app's `net/` folder extends the standing bundle rule's
  // options, because a later block REPLACES an earlier one's `no-restricted-imports`.)
  {
    files: ['packages/render/src/three/**/*.ts', 'packages/sim/src/**/*.ts', 'packages/net/src/**/*.ts'],
    rules: { 'no-restricted-imports': ['error', { patterns: [ROAR_FENCE, ...COSMETICS_FENCE] }] },
  },
  {
    files: ['packages/app/src/net/**/*.ts'],
    ignores: ['**/*.test.ts'],
    rules: { 'no-restricted-imports': ['error', { ...APP_RESTRICTED, patterns: [...APP_RESTRICTED.patterns, ROAR_FENCE, ...COSMETICS_FENCE] }] },
  },
  // GH-1416 (guard C2): the mission start is where a unit type is registered and a mission handed to the sim, so a cosmetic may not be
  // imported there either. The rest of packages/app may (the shelf, the avatar ladder and the badge surfaces are app UI).
  {
    files: ['packages/app/src/mission-start.ts'],
    rules: { 'no-restricted-imports': ['error', { ...APP_RESTRICTED, patterns: [...APP_RESTRICTED.patterns, ...COSMETICS_FENCE] }] },
  },
  // GH-1223: presentation-only physics. Rapier only under packages/render/src/three/physics/, that folder only through
  // ThreeRenderer.ts. Its own rule, so no later `no-restricted-imports` block can replace it, and it sees `import()`.
  // Pinned by tools/src/physics_fence.test.ts.
  {
    files: ['**/*.ts', '**/*.mjs', '**/*.js'],
    plugins: { 'lions-physics': physicsFencePlugin },
    rules: { 'lions-physics/physics-fence': 'error' },
  },
  // GH-943 P0: the GLSL ratchet. Empty until P1 ports a file; see tools/webgpu_ratchet.mjs.
  ...portedFilesBlocks(PORTED_FILES, RATCHET_BASE)
);
