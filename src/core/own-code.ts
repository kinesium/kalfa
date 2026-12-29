/**
 * What loads the code of kalfa's own Modules in the built kalfa: the build puts
 * one entry here for each Module folder that has code (scripts/build.ts), so the
 * bundle has it as chunks of its own. From the source there is none, and the
 * `module.ts` of the folder is loaded (registry.ts).
 */
export const ownCode: Readonly<Record<string, () => Promise<{ default?: unknown }>>> = {};
