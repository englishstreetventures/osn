// The repository's Solid test helper: the surface of `@solidjs/testing-library`
// that the tests use. `renderAt`, which mounts route definitions at a path in an
// in-memory router, is on `@tools/solid-testing/router`. Tests import from here
// rather than from a library pinned to one Solid major, so a Solid upgrade
// changes this package and not every test.
import { getQueriesForElement, type BoundFunctions, type queries } from "@testing-library/dom";
import { createComponent, type Component, type JSX } from "solid-js";
import { render as solidRender } from "solid-js/web";

export { fireEvent, isInaccessible, screen, waitFor, within } from "@testing-library/dom";

export type Ui = () => JSX.Element;

export interface RenderOptions {
  /** The element the tree draws into; a new `<div>` in `baseElement` otherwise. */
  container?: HTMLElement;
  /** The container's parent: `container` when one is given, else `document.body`. */
  baseElement?: HTMLElement;
  /** Wraps the tree, outside any router `renderAt` adds: a context provider, say. */
  wrapper?: Component<{ children: JSX.Element }>;
}

export type RenderResult = BoundFunctions<typeof queries> & {
  asFragment: () => string;
  container: HTMLElement;
  baseElement: HTMLElement;
  unmount: () => void;
};

type Mounted = { container: HTMLElement; dispose: () => void };

/** Runs `dispose` once however often it is called: `unmount` and then `cleanup` both call it. */
function once(dispose: () => void): () => void {
  let done = false;
  return () => {
    if (done) return;
    done = true;
    dispose();
  };
}

const mounted = new Set<Mounted>();

/** Draws `ui` into a container; `cleanup` disposes it and takes the container out. */
export function render(ui: Ui, options: RenderOptions = {}): RenderResult {
  const baseElement = options.baseElement ?? options.container ?? document.body;
  const container = options.container ?? baseElement.appendChild(document.createElement("div"));
  const { wrapper } = options;
  const tree: Ui = wrapper
    ? () =>
        createComponent(wrapper, {
          get children() {
            return createComponent(ui, {});
          },
        })
    : ui;
  const ref: Mounted = { container, dispose: once(solidRender(tree, container)) };
  mounted.add(ref);
  return {
    ...getQueriesForElement(container),
    asFragment: () => container.innerHTML,
    container,
    baseElement,
    unmount: ref.dispose,
  };
}

/** Disposes every tree `render` drew and takes out each container it made in `document.body`. */
export function cleanup(): void {
  for (const ref of mounted) {
    ref.dispose();
    if (ref.container.parentNode === document.body) document.body.removeChild(ref.container);
  }
  mounted.clear();
}

// Clean up after each test when the runner exposes `afterEach` as a global, as
// `@solidjs/testing-library` does; without globals each test file calls it.
const runner = globalThis as { afterEach?: (fn: () => void) => void };
if (typeof runner.afterEach === "function") runner.afterEach(cleanup);
