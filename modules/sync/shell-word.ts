/** A word of a command for a shell. Without quotes, in which a shell would not read the `~` that a reader can put in the place of the home. */
export const shellWord = (word: string): string => word.replace(/[^\w@%+=:,./-]/g, '\\$&');
