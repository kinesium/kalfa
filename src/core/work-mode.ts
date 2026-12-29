// How a piece of work goes on (ADR 0005, 0006): guided, with the Operator's
// yes to each choice of theirs, or autonomous, where the session asks nothing
// and brings one end with a brief. Guided is the way of work that says nothing,
// and no file says it.
export const AUTONOMOUS = 'autonomous';
export type WorkMode = typeof AUTONOMOUS;
export const WORK_MODES = ['guided', AUTONOMOUS] as const;

/** Why an autonomous Task ended before its finish line held and needs the Operator. */
export const STOP_REASONS = ['payment', 'infrastructure', 'install', 'secret', 'data-loss', 'unclear-goal', 'failed'] as const;
export type StopReason = (typeof STOP_REASONS)[number];
