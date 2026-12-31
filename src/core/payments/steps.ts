// What kalfa knows as a payment: shell commands, web requests and tools of MCP
// servers, each with what it buys. kalfa's own are in own-steps.ts; the user adds
// more under `payments:` in the machine settings, and a repository in its
// `kalfa.yaml`, in the same form. They are joined, so an entry can only refuse more.
import { z } from 'zod';

// They become part of a regular expression and of a line in the event table, so each is one plain word.
const plain = (form: RegExp, message: string) => z.string().max(200).regex(form, message);
const flag = plain(/^--?[A-Za-z][\w-]*(?:=[\w.:/@-]+)?$/, 'a flag is --name or --name=value');
const buys = z.string().trim().min(1).max(200).regex(/^[^\n]*$/, 'one line');

const command = z.strictObject({
	/** The name of the program, without its folder. */
	program: plain(/^[\w.+-]+$/, 'the name of a program, without its folder'),
	/** The words that decide, in this order; one with a slash also counts as the end of a longer path. */
	words: z.array(plain(/^[\w.][\w.:/@+-]*$/, 'one plain word, no flag')).max(6).default([]),
	/** The flags without which it buys nothing. */
	flags: z.array(flag).max(3).default([]),
	/** The flags with one of which it buys nothing. */
	unless: z.array(flag).max(6).default([]),
	/** It is an apply of Terraform, which buys nothing where the folder has only providers that are known to be free. */
	'by-provider': z.boolean().default(false),
	buys,
});

const request = z.strictObject({
	/** The host and the path of a POST, where `*` is one part of the path and `**` any number of them. */
	url: plain(/^[a-z0-9.-]+(?:\/(?:\*\*?|[\w.:@-]+))+$/, 'a host in lower case and a path, such as api.shop.example/v1/orders/*/pay'),
	buys,
});

const tool = z.strictObject({
	/** The tool's own name, without `mcp__` and its server, which can have any name. */
	tool: plain(/^[\w.-]+$/, "a tool's own name, without its server"),
	buys,
});

export const paymentSteps = z.strictObject({ commands: z.array(command).default([]), requests: z.array(request).default([]), tools: z.array(tool).default([]) });

export type PaymentSteps = z.infer<typeof paymentSteps>;
export type PaymentCommand = PaymentSteps['commands'][number];
export type PaymentRequest = PaymentSteps['requests'][number];

/** Every step of `lists`. */
export const joinSteps = (...lists: readonly (PaymentSteps | undefined)[]): PaymentSteps => {
	const given = lists.filter((list) => list !== undefined);
	return { commands: given.flatMap(({ commands }) => commands), requests: given.flatMap(({ requests }) => requests), tools: given.flatMap(({ tools }) => tools) };
};
