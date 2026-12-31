// A web request that can cause a payment, read from the words after `curl`: a POST
// to a host and a path of the list. Where the address is certain and the method is
// not, it counts as a POST.
import type { Word } from '../shell/line.ts';
import type { PaymentRequest } from './steps.ts';

/** The short options of curl that take a value. */
const VALUED = new Set('AbcCdDeEFHKmoPQrtTuUwxXyYz');

export interface CurlRequest {
	/** It sends a POST, or can: what decides it is not certain. */
	posts: boolean;
	urls: Word[];
	/** The words in which an expansion is free, since they hold a header. */
	headers: ReadonlySet<Word>;
	/** Something that the line does not show decides a part of it, such as a file of options. */
	unclear: boolean;
}

const looksLikeUrl = ({ text }: Word): boolean => /^https?:\/\/|^[\w-]+(?:\.[\w-]+)+(?::\d+)?(?:[/?#]|$)/i.test(text);

export function readCurl(args: readonly Word[]): CurlRequest {
	const urls: Word[] = [];
	const headers = new Set<Word>();
	let method: Word | undefined;
	let [sends, sendsNothing, unclear] = [false, false, false];

	/** What the option means, by its short letter or its long name; `holder` is the word that its value stands in. */
	const take = (option: string, value: Word | undefined, holder: Word | undefined) => {
		if (option === 'X' || option === 'request') method = value;
		else if (/^(?:[dF]|data.*|json|form.*)$/.test(option)) sends = true;
		else if (/^(?:[GIT]|get|head|upload-file)$/.test(option)) sendsNothing = true;
		else if (option === 'K' || option === 'config') unclear = true;
		else if ((option === 'H' || option === 'header') && holder) headers.add(holder);
		else if (option === 'url' && value) urls.push(value);
	};

	for (let at = 0; at < args.length; at++) {
		const word = args[at]!;
		const { text, sure } = word;
		if (/^--[a-z]/.test(text)) {
			const [name = '', value] = text.slice(2).split(/=(.*)/s);
			const next = args[at + 1];
			take(name, value === undefined ? next : { text: value, sure }, value === undefined ? next : word);
			// Whether an option takes a value is not known of each: the next word is one when it is no option and no address.
			if (value === undefined && next && !next.text.startsWith('-') && (name === 'url' || !looksLikeUrl(next))) at++;
		} else if (/^-\w/.test(text)) {
			for (let place = 1; place < text.length; place++) {
				const letter = text[place]!;
				if (!VALUED.has(letter)) take(letter, undefined, undefined);
				else {
					const rest = text.slice(place + 1);
					const holder = rest || !sure ? word : args[++at];
					take(letter, rest || !sure ? { text: rest, sure } : holder, holder);
					break;
				}
			}
		} else if (looksLikeUrl(word) || (!sure && /^\/|^$/.test(text))) {
			urls.push(word);
			// `$OPTIONS` can be an address, and it can be `-X POST`.
			unclear ||= !text;
		} else unclear ||= !sure;
	}
	const isPost = method ? !method.sure || method.text.toUpperCase() === 'POST' : !sendsNothing && (sends || unclear);
	return { posts: isPost, urls, headers, unclear };
}

/** Whether the parts of a path are those of the pattern. In both `**` is any number of parts. */
function fits(parts: readonly string[], pattern: readonly string[], same: (part: string, wanted: string) => boolean): boolean {
	const [part, ...others] = parts;
	const [wanted, ...rest] = pattern;
	if (part === '**') return fits(others, pattern, same) || (wanted !== undefined && fits(parts, rest, same));
	if (wanted === undefined) return part === undefined;
	if (wanted === '**') return fits(parts, rest, same) || (part !== undefined && fits(others, pattern, same));
	return part !== undefined && same(part, wanted) && fits(others, rest, same);
}

/** Whether an expansion somewhere in `part`, whose place the word does not say, can make `wanted` of it. */
function canBecome(part: string, wanted: string): boolean {
	let found = 0;
	for (const letter of wanted) if (letter === part[found]) found++;
	return found === part.length;
}

/** Whether curl asks only this one address: braces and brackets make several of one. */
export const isOneAddress = ({ text, sure }: Word): boolean => sure && !/[{}[\]]/.test(text);

/** Whether the address is the one of the entry, or can be; `line` is the text around it, which can name the host that an expansion puts in. */
function isAt(word: Word, { url }: PaymentRequest, line: string): boolean {
	const [wantedHost = '', ...pattern] = url.split('/');
	const [place = ''] = word.text.replace(/^https?:\/\//i, '').split(/[?#]/);
	const [host = '', ...path] = place.replace(/^[^/@]*@/, '').split('/');
	const certain = isOneAddress(word);
	// An expansion between two slashes is one part or more, and one at the end can be none.
	const parts = certain ? path.filter(Boolean) : [...(path.at(-1) ? path : path.slice(0, -1)).flatMap((part) => (part ? [part] : ['*', '**'])), '**'];
	const same = (part: string, wanted: string) => wanted === '*' || part === wanted || (!certain && (part === '*' || canBecome(part, wanted) || /[{}[\]]/.test(part)));
	if (host.toLowerCase().replace(/:\d+$/, '') === wantedHost) return fits(parts, pattern, same);
	return !host && !word.sure && line.includes(wantedHost) && fits(['**', ...parts], pattern, same);
}

/** The entry that the request is one of. */
export const paidRequest = ({ posts, urls }: CurlRequest, requests: readonly PaymentRequest[], line: string): PaymentRequest | undefined => (posts ? requests.find((request) => urls.some((url) => isAt(url, request, line))) : undefined);
