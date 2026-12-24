// Pages of a PDF that are pictures of words (scans). The server reads their words during the import; the web asks for
// them when a page has few words of its own.

/** A page with fewer letters of its own than this may be a picture of words. */
export const SCANNED_TEXT_CHARS = 40;

/** Whether a page with this text of its own may be a picture of words. */
export const looksScanned = (text: string): boolean => text.replace(/\s+/g, '').length < SCANNED_TEXT_CHARS;

/** A page with fewer letters of its own than this may have words that were read on it: a scan can carry a library's
 * notice, which is longer than SCANNED_TEXT_CHARS. The server knows which pages were read. */
export const READ_WORDS_CHARS = 300;

/** Whether to ask for the words read on a page with this text of its own. */
export const mayHaveReadWords = (text: string): boolean => text.replace(/\s+/g, '').length < READ_WORDS_CHARS;
