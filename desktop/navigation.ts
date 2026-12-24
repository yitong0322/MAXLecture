// Where the app window may go. Pure rules; desktop/main.ts applies them to every page it hosts.
//
// The window shows MaxLec (the local server's pages) and nothing else. Links to the web open in the user's browser.

export type NavDecision = 'allow' | 'external' | 'deny';

function parse(url: string): URL | null {
  try {
    return new URL(url);
  } catch {
    return null;
  }
}

/** True for the app's own pages, including blob: pages it created. */
function isApp(url: URL, appOrigin: string): boolean {
  return url.origin === appOrigin;
}

/** The window is asked to load `target`. */
export function decideNavigation(target: string, appOrigin: string): NavDecision {
  const to = parse(target);
  if (!to) return 'deny';
  if (isApp(to, appOrigin) && to.protocol !== 'blob:') return 'allow';
  if (to.protocol === 'https:' || to.protocol === 'http:' || to.protocol === 'mailto:') return 'external';
  return 'deny';
}

/** A page of the app asks for a new window showing `target`. */
export function decideNewWindow(target: string, appOrigin: string): NavDecision {
  if (target === 'about:blank') return 'allow';
  const to = parse(target);
  if (!to) return 'deny';
  if (isApp(to, appOrigin)) return 'allow';
  if (to.protocol === 'https:' || to.protocol === 'http:') return 'external';
  return 'deny';
}
