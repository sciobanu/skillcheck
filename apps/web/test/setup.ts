import "@testing-library/jest-dom/vitest";
import { cleanup, configure } from "@testing-library/react";
import { afterEach } from "vitest";

afterEach(cleanup);

// The first test of a file waits for a lazy route and its cold imports (1 to 1.5 s on an idle machine, several times
// that under a parallel run); the 1 s default made "findBy" fail now and then.
configure({ asyncUtilTimeout: 5000 });

// jsdom has no matchMedia, ResizeObserver or scrollIntoView; Mantine uses them.
window.matchMedia ??= (query: string) =>
  ({
    matches: false,
    media: query,
    onchange: null,
    addListener: () => {},
    removeListener: () => {},
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => false,
  }) as MediaQueryList;
globalThis.ResizeObserver ??= class {
  observe() {}
  unobserve() {}
  disconnect() {}
};
Element.prototype.scrollIntoView ??= () => {};
