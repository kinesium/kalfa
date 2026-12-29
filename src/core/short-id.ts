import { createHash } from 'node:crypto';

const LETTERS = 'abcdefghjkmnpqrstuvwxyz';
const DIGITS = '23456789';
const PLACES = [LETTERS, DIGITS, LETTERS, DIGITS];
const SHORT_ID = new RegExp(`^${PLACES.map((characters) => `[${characters}]`).join('')}$`);

export const SHORT_ID_FORM = 'a short id is letter, digit, letter, digit, such as m3e3, with no i, l, o, 0 or 1';

export type RequestSide = 'asker' | 'receiver';

function shortIdOf(name: string): string {
	let rest = createHash('sha256').update(name).digest().readBigUInt64BE();
	return PLACES.map((characters) => {
		const base = BigInt(characters.length);
		const character = characters[Number(rest % base)]!;
		rest /= base;
		return character;
	}).join('');
}

export const taskShortId = (project: string, task: string): string => shortIdOf(`${project}/${task}`);

export const requestShortId = (thread: string, side: RequestSide): string => shortIdOf(`request/${thread}/${side}`);

export const requestShortIds = (thread: string): Record<RequestSide, string> => ({ asker: requestShortId(thread, 'asker'), receiver: requestShortId(thread, 'receiver') });

export function parseShortId(text: string): string | undefined {
	const id = text.trim().toLowerCase();
	return SHORT_ID.test(id) ? id : undefined;
}
