// What the other Modules use of the sync: what the other machines have, how the
// sync stands here, and the unfinished code of a Task that goes on here.
export { startApart } from './apart.ts';
export { reasonLine, stateHere, stopBlock } from './block-here.ts';
export { bothWentOn, isJoinedIn } from './both-went-on.ts';
export { askOrigin, bringCode, type Brought, commitsAhead, plainWorktree } from './bring-code.ts';
export { CodeStop, type StopKind } from './code-stop.ts';
export { codeElsewhere, codeLine, type CodeThere, codeThere, codeWords, isSameThere } from './code-words.ts';
export { KEPT_DAYS } from './kept-code.ts';
export { didWords, heardWords, inUseWords, machineLine, type Machines, machinesOf, type OtherMachine, thereWords, type WorkSession } from './machines.ts';
export { clearUnfinished } from './new-worktree.ts';
export { newestOf, type Offer, offersOf, pickupCommand } from './offers.ts';
export { chooseOffer, placeFor } from './pickup-place.ts';
export { goingOnPath, pickupLockPath, readJson, readStop, writeJson } from './sync-folder.ts';
export { OTHER_SYNC_MS } from './sync.ts';
export type { Block, Trouble } from './trouble.ts';
export { receiveHome } from './view.ts';
