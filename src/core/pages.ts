/** The setup of the CI's test jobs (.github/actions/setup) takes these away, so a test that reads one fails. */
const PAGE = /^(?:docs\/(?:[\w.-]+\/)*[\w.-]+\.md|CONTEXT\.md)$/;

/** Whether all of these changed files are pages, which no build and no test reads; no file at all is no answer, so it is not. */
export const onlyPages = (paths: readonly string[]): boolean => paths.length > 0 && paths.every((path) => PAGE.test(path));
