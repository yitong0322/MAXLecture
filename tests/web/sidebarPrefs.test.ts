// What the sidebar remembers on this computer.
import { beforeEach, describe, expect, it } from 'vitest';
import { SIDEBAR_DEFAULTS, useSidebarPrefs } from '../../src/web/store/sidebarPrefs';

const KEY = 'maxlec.sidebar.v1';
const prefs = () => useSidebarPrefs.getState();
const stored = () => JSON.parse(localStorage.getItem(KEY) ?? '{}').state;
const storeAs = (state: Record<string, unknown>) => localStorage.setItem(KEY, JSON.stringify({ state, version: 0 }));

beforeEach(() => {
  localStorage.clear();
  useSidebarPrefs.setState(SIDEBAR_DEFAULTS);
});

describe('the knowledge framework, second on the left', () => {
  it('starts shown, as wide as the documents sidebar', () => {
    expect(prefs()).toMatchObject({ frameworkOpen: true, frameworkWidth: 260 });
  });

  it('whether it is shown and how wide it is are remembered', () => {
    prefs().setFrameworkOpen(false);
    prefs().setFrameworkWidth(320);
    expect(prefs()).toMatchObject({ frameworkOpen: false, frameworkWidth: 320 });
    expect(stored()).toMatchObject({ frameworkOpen: false, frameworkWidth: 320 });
  });

  it('its width is kept between 200 and 480', () => {
    prefs().setFrameworkWidth(50);
    expect(prefs().frameworkWidth).toBe(200);
    prefs().setFrameworkWidth(9999);
    expect(prefs().frameworkWidth).toBe(480);
  });

  it('what an older version stored (the framework folded in the left sidebar) shows it and keeps the rest', async () => {
    storeAs({ open: false, width: 300, collapsedFolderIds: ['f'], lastDocumentId: 'a', knowledgeCollapsed: true });
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ frameworkOpen: true, frameworkWidth: 260, open: false, width: 300, collapsedFolderIds: ['f'], lastDocumentId: 'a' });
    expect(prefs()).not.toHaveProperty('knowledgeCollapsed');
  });

  it('comes back hidden and at the width it was left', async () => {
    storeAs({ open: true, width: 260, collapsedFolderIds: [], lastDocumentId: null, frameworkOpen: false, frameworkWidth: 360 });
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ frameworkOpen: false, frameworkWidth: 360 });
  });

  it('anything stored that makes no sense reads as shown, at the default width', async () => {
    storeAs({ frameworkOpen: 'yes', frameworkWidth: 'wide' });
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ frameworkOpen: true, frameworkWidth: 260 });
  });
});

describe('the chat on the right', () => {
  it('starts shown, 360 wide, and is the most important sidebar until another one is opened', () => {
    expect(prefs()).toMatchObject({ chatOpen: true, chatWidth: 360, recent: ['chat', 'documents', 'framework'] });
  });

  it('is kept between 280 and 560', () => {
    prefs().setChatWidth(10);
    expect(prefs().chatWidth).toBe(280);
    prefs().setChatWidth(9999);
    expect(prefs().chatWidth).toBe(560);
  });

  it('opening a sidebar makes it the most important; hiding one does not change the order', () => {
    prefs().setFrameworkOpen(true);
    expect(prefs().recent).toEqual(['framework', 'chat', 'documents']);
    prefs().setOpen(false);
    expect(prefs().recent).toEqual(['framework', 'chat', 'documents']);
    prefs().setOpen(true);
    expect(prefs().recent).toEqual(['documents', 'framework', 'chat']);
    prefs().setChatOpen(false);
    prefs().setChatOpen(true);
    expect(prefs().recent[0]).toBe('chat');
    expect(stored()).toMatchObject({ chatOpen: true, recent: ['chat', 'documents', 'framework'] });
  });

  it('what an older version stored shows the chat, and an order that makes no sense is the default one', async () => {
    storeAs({ open: true, width: 260, frameworkOpen: false, frameworkWidth: 300, recent: ['framework', 'bogus', 'framework'] });
    await useSidebarPrefs.persist.rehydrate();
    expect(prefs()).toMatchObject({ frameworkOpen: false, frameworkWidth: 300, chatOpen: true, chatWidth: 360, recent: ['framework', 'chat', 'documents'] });
  });
});
