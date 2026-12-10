import {
  createRouter,
  memoryHistory,
  type MemoryHistoryAdapter,
  type RouteDefinition,
  type RouteSectionProps,
} from "@solidjs/router";
import { createComponent, type Component } from "solid-js";

import { render, type RenderOptions, type RenderResult } from "./index";

// WARNING: keep the router off the main entry; a package that does not list @solidjs/router loads its raw JSX and fails.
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
  const result = render(() => createComponent(Router, { children: root }), renderOptions);
  return { ...result, history };
}
