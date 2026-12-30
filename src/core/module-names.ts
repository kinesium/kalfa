// The Module names that a person wrote in a list, read as the Modules they mean
// today. A list is edited by hand on each machine and in each repository, so a
// name that is gone still turns on what has its work now.

/** The Modules that are gone, each with the one that has its work now. */
const GONE_MODULES: Readonly<Record<string, string>> = { plans: 'planner', requests: 'agents' };

/** The Module that `name` in a list turns on now. */
export const standIn = (name: string): string => (Object.hasOwn(GONE_MODULES, name) ? GONE_MODULES[name]! : name);

/** The Modules that a list turns on, each once and by its name of today. */
export const currentNames = (listed: readonly string[]): string[] => [...new Set(listed.map(standIn))];
