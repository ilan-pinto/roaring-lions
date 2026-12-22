/** The query flag that opens What's new's auto-open gate off a production host, for trying the panel in `pnpm dev`. A leaf
 *  module so `sandbox-help.ts` (pure, no DOM) can list it in KNOWN_PARAMS without importing the panel (GH-2616). */
export const WHATS_NEW_FLAG = 'whatsnew';
