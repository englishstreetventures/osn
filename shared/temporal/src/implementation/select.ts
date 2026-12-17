import { Intl as PolyfillIntl, Temporal as Polyfill } from "temporal-polyfill/implementation";

/** The Temporal namespace object. */
export type Namespace = typeof Polyfill;

/** The `Intl.DateTimeFormat` constructor, typed to take Temporal values. */
export type Format = typeof PolyfillIntl.DateTimeFormat;

/** What an entry exports: `Temporal` and the `DateTimeFormat` that formats its values. */
export interface Selection {
  readonly Temporal: Namespace;
  readonly DateTimeFormat: Format;
}

interface Candidate {
  readonly Now?: { readonly instant?: unknown };
}

const isNamespace = (candidate: Candidate | undefined): candidate is Namespace =>
  typeof candidate?.Now?.instant === "function";

/**
 * The runtime's own `globalThis.Temporal` when it is a Temporal namespace,
 * one whose `Now.instant` is a function, else the polyfill.
 */
export const found = (): Namespace => {
  const { Temporal: candidate } = globalThis as { Temporal?: Candidate };
  return isNamespace(candidate) ? candidate : Polyfill;
};

/**
 * The `DateTimeFormat` that formats `namespace`'s values: the polyfill's
 * `Intl.DateTimeFormat` for the polyfill, since native `Intl.DateTimeFormat`
 * throws on its objects, and the runtime's own otherwise.
 */
export const formatFor = (namespace: Namespace): Format =>
  namespace === Polyfill ? PolyfillIntl.DateTimeFormat : (Intl.DateTimeFormat as Format);

/**
 * `Temporal` and a matching `DateTimeFormat` that ask `current` which
 * implementation to use on every access. Neither touches a global: the
 * polyfill comes from temporal-polyfill's side-effect-free module.
 */
export function select(current: () => Namespace): Selection {
  const format = (): Format => formatFor(current());
  return {
    Temporal: new Proxy(Polyfill, {
      get: (_target, key: keyof Namespace) => current()[key],
    }),
    DateTimeFormat: new Proxy(PolyfillIntl.DateTimeFormat, {
      construct: (_target, args: ConstructorParameters<Format>) => new (format())(...args),
      apply: (_target, _receiver, args: Parameters<Format>) => format()(...args),
      get: (target, key: keyof Format) => (key === "prototype" ? target.prototype : format()[key]),
    }),
  };
}
