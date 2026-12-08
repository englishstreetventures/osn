// `renderAt`: mounts route definitions at a path in an in-memory router. It
// lives on its own entry, `@tools/solid-testing/router`, because importing
// `@solidjs/router` needs a package that depends on it: `@solidjs/vite-plugin`
// sends the router through Vite's transform only for a package that lists it,
// and a package that does not would load the router's raw JSX and fail. The
// router is a peer, so `renderAt` and the app under test share one router.
import {
  createRouter,
  memoryHistory,
  type MemoryHistoryAdapter,
  type RouteDefinition,
  type RouteSectionProps,
} from "@solidjs/router";
import { createComponent, type Component } from "solid-js";

import { render, type RenderOptions, type RenderResult } from "./index";

export type MemoryHistory = MemoryHistoryAdapter;

export interface RenderAtOptions extends RenderOptions {
  /** Drawn inside the router around every route, so it can read the location. */
  root?: Component<RouteSectionProps>;
}

/**
 * Mounts `routes` at `path` in an in-memory router, with `root` inside the
 * router and `wrapper` outside it. `history` is the router's: `get` reads the
 * current path and `set` moves it.
 */
export function renderAt(
  path: string,
  routes: RouteDefinition | RouteDefinition[],
  options: RenderAtOptions = {},
): RenderResult & { history: MemoryHistory } {
  const { root, ...renderOptions } = options;
  const history = memoryHistory(path);
  const Router = createRouter({ routes: Array.isArray(routes) ? routes : [routes], history });
  // The router's render-prop child is the root: it gets the matched route as
  // `props.children`. With no root, the router draws the route alone.
  const result = render(() => createComponent(Router, { children: root }), renderOptions);
  return { ...result, history };
}
