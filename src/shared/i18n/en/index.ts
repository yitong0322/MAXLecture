// The English of every text of the interface, under the text in Chinese (see ../index.ts). Kept in one table per part of
// the app, so that work on two parts at once does not meet here; a key is in one of them only (a test checks).
//
// How the English is written: what an English-speaking student expects in a Mac app, short. Title Case in the menus of the
// desktop app, sentence case everywhere else. Placeholders as in the Chinese: {name}; a count: {n|card|cards}. A key
// "中文|ctx" is the English of 中文 where t() is given { ctx }.
import { CANVAS } from './canvas';
import { CHAT } from './chat';
import { COMMON } from './common';
import { DESKTOP } from './desktop';
import { LIBRARY } from './library';
import { PANELS } from './panels';
import { SAFETY } from './safety';
import { SERVER } from './server';
import { SETTINGS } from './settings';

/** Each table by its name, for the test that a key is in one table only. */
export const TABLES: Readonly<Record<string, Readonly<Record<string, string>>>> = { COMMON, LIBRARY, CANVAS, PANELS, SETTINGS, DESKTOP, SERVER, SAFETY, CHAT };

export const EN: Readonly<Record<string, string>> = Object.assign({}, ...Object.values(TABLES));
