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

// WARNING: happy-dom writes no text for a falsy `textContent`, so Solid 2's lone `0` child would draw nothing.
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

const runner = globalThis as { afterEach?: (fn: () => void) => void };
if (typeof runner.afterEach === "function") runner.afterEach(cleanup);
