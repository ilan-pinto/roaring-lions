/**
 * The versus and chat kit (lead ruling 16 Nov 2026: the entry chunk's ceiling stays at `MAIN_CHUNK_MAX_BYTES`, so what only a room
 * needs loads on demand). One dynamic-import boundary: `main.ts` reaches this file through `versusKit()` (importWithRetry), at the
 * lobby's open/advisor calls and at the top of a room boot (`?net=`, an offline match, a spectated game). A campaign or free-play
 * session never loads it.
 *
 * `main.ts` and the router import this file's TYPES only (`import type * as VersusKit`); `versus-kit-wiring.test.ts` fails on a static
 * import of it, or of any module re-exported here. Whatever a non-room boot also calls (the frame step, ownership, the pause copy,
 * `LocalTransport`) is small and stays in the entry.
 */
export { WsTransport, PAUSES_PER_SEAT } from '@lions/net';
export { JoinNeedsConfirmation, connectMatch, inviteAdvisor, openRoom } from './net/connect';
export { nameFrom } from './net/seat-label';
export { desyncFeedback, desyncNote, desyncReporter, desyncReportDraft } from './net/desync-report';
export { logRejoin, netReport } from './net/net-report';
export { SnapshotProducer } from './net/snapshot-producer';
export { seatShouldProduceSnapshots } from './net/snapshot-gate';
export { settleRejoin } from './net/snapshot-rejoin';
export { campOf, factionsBySide, versusUnitTypes } from './net/versus-force';
export { buildMatchWorld, matchTick } from './net/match-world';
// GH-2062: the match's own command log, for the replay viewer.
export { LiveRecording } from './net/live-recording';
// B6-6: the room's own content digest (it hashes every map, so it loads with the kit, never on the entry chunk).
export { shippedContentDigest } from './net/content-digest';
export { SPECTATOR_SHOWN, spectatorSink } from './net/spectator';
export { roomDockMenu, roomDockRuntime, roomEconomyView } from './net/room-economy';
export { roomWorksDockRuntime, roomWorksPurse, roomWorksSeat } from './net/room-works';
export { NetStatusLine, lineOverMatchEnd, matchClock } from './ui/net-status';
export { NetChat, chatFeedLine, roomEnterAction } from './ui/net-chat';
export { inboxOf } from './ui/chat-inbox';
export { loadChatFilter, untilLoadedOrAborted } from './ui/chat-filter-gate';
export { quickChatText } from './ui/quick-chat';
export { showNetEnd, showNoResult } from './ui/net-end';
// GH-2911: a public match's Report dialog.
export { reportDialog } from './ui/report-dialog';
// GH-2249: the persistent block (members, by public id, in this browser).
export { browserBlockList } from './chat/block-list';
export { NetPoints, payZoneOf } from './ui/net-points';
export { NetFlags } from './ui/net-flags';
export { flagMarksOf, flagViewOf } from './net/flag-view';
export { pointsViewOf } from './net/points-view';
export { describeCommand, mountAdvisorPanel } from './ui/advisor';
export { NetScoreboard, advisorPresenceHook } from './ui/net-score';
export { scoreOf, showsScoreboard } from './net/scoreboard';
export { decideOnHashTick, goalsOf, productionOf, matchResult, noResultOf, reportOver, roomEndingOutcome } from './net/outcome';
// GH-3351: the room a battlefield reports to, or none (an offline match has none).
export { reportingRoom } from './net/reporting-room';
