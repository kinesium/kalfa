// The commands of the planner (ADR 0006, ADR 0007): the Tasks, the Sections,
// the Plans and the Recap of a repository, and the Notes.
import type { Kalfa, ModuleBranch } from '../../../src/cli/module-commands.ts';
import { nameThreadSessions } from '../../agents/api.ts';
import { deferCommand } from './defer.ts';
import { noteCommand } from './note.ts';
import { notesCommand } from './notes.ts';
import { planCommand } from './plan.ts';
import { recapCommand } from './recap.ts';
import { sectionCommand, taskCommand } from './task.ts';

export const plannerBranch = ({ adapters, registry, homeSyncOf }: Pick<Kalfa, 'adapters' | 'registry' | 'homeSyncOf'>): ModuleBranch => ({
	commands: [recapCommand, taskCommand(adapters, registry, nameThreadSessions, homeSyncOf), planCommand, sectionCommand(adapters, registry, homeSyncOf), noteCommand],
	// ADR 0006 takes these two away once no booster calls them.
	apart: [deferCommand(), notesCommand],
});
