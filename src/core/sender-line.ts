// The last paragraph of a prompt that a program or an agent sent through
// booster: one line that says that the user did not type it.

/** The paragraph as a pattern, where `newline` and `other` say how the text around it writes a newline and any other character. An apostrophe is a dot, since the shim has the pattern in single quotes. */
const paragraph = (newline: string, other: string): string => `${newline}${newline}Sent by ${other}*not by the user in booster.s window${other}*(${newline})*`;

/** At the end of a text in JSON, so with the quote that ends it; for bash and JavaScript both. */
export const SENDER_LINE_IN_JSON = `${paragraph('\\\\n', '[^"\\\\]')}"`;

const AT_END = new RegExp(`${paragraph('\\n', '[^"\\\\\\n]')}$`);

/** What the sender wrote. */
export const withoutSenderLine = (prompt: string): string => prompt.replace(AT_END, '');
