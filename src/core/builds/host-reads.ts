/** What booster reads of kalfa, each with the list that its document has. */
export const HOST_READS: Readonly<Record<string, string>> = {
	'task list': 'tasks',
	'plan list --all': 'plans',
	'defer list --layer project': 'items',
	'defer list --layer personal': 'items',
	'agent list': 'agents',
	'request list --all': 'requests',
};
