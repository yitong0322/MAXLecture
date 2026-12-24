import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, beforeEach } from 'vitest';

afterEach(() => cleanup());

// Every test starts in a window of the app's default size. (jsdom's own 1024 is narrower than the app is
// meant for by default, and a test that resizes the window must not leave it that way for the next one.)
beforeEach(() => {
  Object.defineProperty(window, 'innerWidth', { configurable: true, writable: true, value: 1440 });
  Object.defineProperty(window, 'innerHeight', { configurable: true, writable: true, value: 920 });
});

// React Flow needs ResizeObserver / DOMMatrix in jsdom.
class ResizeObserverStub {
  observe() {}
  unobserve() {}
  disconnect() {}
}
const g = globalThis as Record<string, unknown>;
if (!g.ResizeObserver) g.ResizeObserver = ResizeObserverStub;
if (!g.DOMMatrixReadOnly) {
  g.DOMMatrixReadOnly = class {
    m22 = 1;
    constructor(_t?: string) {}
  };
}
// jsdom lays nothing out, so words have no place in it; tests that need one give them their own (helpers/pageText.ts).
Range.prototype.getClientRects ??= () => [] as unknown as DOMRectList;
