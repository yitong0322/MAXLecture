// The app window shows MaxLec and nothing else. Links to the web open in the user's browser.
import { describe, expect, it } from 'vitest';
import { decideNavigation, decideNewWindow } from '../../desktop/navigation';

const APP = 'http://127.0.0.1:43020';

describe('decideNavigation (the window is asked to go somewhere)', () => {
  it('stays in the app', () => {
    expect(decideNavigation(`${APP}/`, APP)).toBe('allow');
    expect(decideNavigation(`${APP}/?q=abc`, APP)).toBe('allow');
  });

  it('sends any web address the app links to, to the browser', () => {
    for (const url of ['https://example.com/article', 'http://example.com/article', 'http://127.0.0.1:9999/', 'mailto:someone@example.com']) {
      expect(decideNavigation(url, APP)).toBe('external');
    }
  });

  it('refuses everything else', () => {
    for (const url of ['file:///etc/passwd', 'javascript:alert(1)', 'not a url']) expect(decideNavigation(url, APP)).toBe('deny');
  });
});

describe('decideNewWindow (a page asks for a new window)', () => {
  it("opens the app's own print page in a window of the app", () => {
    for (const url of [`blob:${APP}/0d5c7d9e-1111-2222-3333-444455556666`, 'about:blank', `${APP}/print`]) expect(decideNewWindow(url, APP)).toBe('allow');
  });

  it('opens links from the app in the browser', () => {
    expect(decideNewWindow('https://www.youtube.com/watch?v=abc', APP)).toBe('external');
    expect(decideNewWindow('http://example.com/', APP)).toBe('external');
  });

  it('refuses other schemes', () => {
    for (const url of ['file:///etc/passwd', 'blob:https://evil.example/abc', 'garbage']) expect(decideNewWindow(url, APP)).toBe('deny');
  });
});
