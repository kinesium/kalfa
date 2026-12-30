// A text of a Task Record stands between the headings and the part names of the
// file. A line of it that reads as one of these gets a backslash there, as
// Markdown has it, and is read without it.
const READS_AS_STRUCTURE = String.raw`(?=\\*(?:## |\*\*[^*:\n]+:\*\*))`;
const BARE = new RegExp(`^${READS_AS_STRUCTURE}`, 'gm');
const MARKED = new RegExp(String.raw`^\\${READS_AS_STRUCTURE}`, 'gm');

export const toRecordText = (text: string): string => text.replace(BARE, '\\');

export const fromRecordText = (text: string): string => text.replace(MARKED, '');
