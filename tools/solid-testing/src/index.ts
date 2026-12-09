// The repository's Solid test helper: the surface of `@solidjs/testing-library`
// that the tests use. `renderAt`, which mounts route definitions at a path in an
// in-memory router, is on `@tools/solid-testing/router`. Tests import from here
// rather than from a library pinned to one Solid major, so a Solid upgrade
// changes this package and not every test.
//
// Solid 2 applies a setter's value at the next microtask flush, not at once.
// `render` and every `fireEvent` call run `flush()` before they return, so a
// test reads what the tree draws straight after them, as it did on Solid 1.

import { render as solidRender, type JSX } from "@solidjs/web";
import {
  fireEvent as domFireEvent,
  getQueriesForElement,
  type BoundFunctions,
  type EventType,
  type FireFunction,
  type FireObject,
  type queries,
} from "@testing-library/dom";
import { createComponent, flush, type Component } from "solid-js";

export { isInaccessible, screen, waitFor, within } from "@testing-library/dom";

// happy-dom's `textContent` setter writes no text for a falsy value, so `0`
// leaves the element empty where a browser writes "0". Solid 2 draws a lone
// number child that way, and its next write then finds no text node to
// change. Under happy-dom the value goes in as the string the DOM makes of it.
if (typeof navigator !== "undefined" && navigator.userAgent.includes("HappyDOM")) {
  const text = Object.getOwnPropertyDescriptor(Element.prototype, "textContent");
  if (text?.set && text.get) {
    const write = text.set;
    Object.defineProperty(Element.prototype, "textContent", {
      ...text,
      set(this: Element, value: unknown) {
        write.call(this, value == null ? value : String(value));
      },
    });
  }
}

function flushed<Args extends unknown[], R>(fire: (...args: Args) => R): (...args: Args) => R {
  return (...args) => {
    const dispatched = fire(...args);
    flush();
    return dispatched;
  };
}

const fireOnce: FireFunction = domFireEvent;

// `Object.keys` lists exactly `domFireEvent`'s event methods, one per `EventType`.
const fireMethods = Object.fromEntries(
  Object.keys(domFireEvent).map((name) => [name, flushed(domFireEvent[name as EventType])]),
) as FireObject;

/** `@testing-library/dom`'s `fireEvent`, each call followed by `flush()`. */
export const fireEvent: FireFunction & FireObject = Object.assign(flushed(fireOnce), fireMethods);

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
  flush();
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
