/**
 * GH-1393: the lazy boundary for Save and Resume. `main.ts` reaches the save library, the store, the shell record, the resume check and
 * the failure copy ONLY through `import('./mission-save-kit')`, so none of it (nor the gzip and snapshot helpers it pulls in) is in the
 * entry chunk's static graph. `webgpu:bundle`'s MAIN CHUNK GUARD went red when slice 2 imported them statically; the wiring test
 * (`mission-resume-wiring.test.ts`) fails if `main.ts` names any of these modules in a static import again.
 *
 * GH-2104: the mission recording rides here too. It is loaded for every campaign mission (the kit already is, for Save and quit) and by no
 * other screen, so a campaign mission pays no chunk it did not already, and a sandbox, a room and the menu none at all.
 */
export { cutMission, loadContentDigest, restoreMission, sealMission } from './mission-save';
export { discardSuspended, openSuspendStore, readSuspended, savedMissionOtherThan, writeSuspended } from './mission-save-store';
export { captureShell, shellJson } from './mission-shell';
export { clearResumeProblem, loadResume, noteResumeProblem, peekResumeMoved, peekResumePosture, peekResumeProblem, startInputsJson, type ResumeLoaded } from './mission-resume';
export { MissionRecording } from './net/mission-recording';
export { saveFailureText } from './ui/resume-copy';
export { confirmReplaceOther } from './mission-save-replace';
export { saveAfterLoss } from './context-loss-save';
export { resumeRow } from './ui/resume-row';
