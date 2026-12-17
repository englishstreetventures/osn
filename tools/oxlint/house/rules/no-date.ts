import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope } from "@oxlint/plugins";

type Node = ESTree.Node;

const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(["globalThis", "window"]);

const CLOCK_METHODS: ReadonlyMap<string, string> = new Map([
  ["now", "Read the clock with `Temporal.Now.instant().epochMilliseconds`"],
  ["parse", "Parse with `Temporal.Instant.from(iso)` or `Temporal.PlainDate.from(text)`"],
  ["UTC", 'Build the value with `Temporal.PlainDateTime.from({…}).toZonedDateTime("UTC")`'],
]);

function isGlobal(name: string, node: Node, getScope: (node: Node) => Scope): boolean {
  for (let scope: Scope | null = getScope(node); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(name);
    if (variable !== undefined) return variable.defs.length === 0;
  }
  return true;
}

function propertyName(node: ESTree.MemberExpression): string | null {
  const { property } = node;
  if (!node.computed) return property.type === "Identifier" ? property.name : null;
  return property.type === "Literal" && typeof property.value === "string" ? property.value : null;
}

function isDateReference(node: Node, getScope: (node: Node) => Scope): boolean {
  if (node.type === "Identifier") return node.name === "Date" && isGlobal("Date", node, getScope);
  if (node.type !== "MemberExpression" || propertyName(node) !== "Date") return false;
  const { object } = node;
  return (
    object.type === "Identifier" &&
    GLOBAL_OBJECTS.has(object.name) &&
    isGlobal(object.name, object, getScope)
  );
}

/** Disallow making a `Date` or reading the clock through `Date`; Temporal from `@shared/temporal` replaces both. */
export const noDateRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow `new Date()`, `Date()`, `Date.now`, `Date.parse` and `Date.UTC`. New code takes its dates and times from Temporal, imported from @shared/temporal.",
    },
    messages: {
      construct:
        "`Date` is how this code reads the clock or a timestamp. Use Temporal from `@shared/temporal`: `Temporal.Now.instant()` for now, `Temporal.Instant.fromEpochMilliseconds(ms)` or `Temporal.Instant.from(iso)` for a stored value (wiki/shared/dates-and-times.md).",
      method:
        "`Date.{{method}}` reads time through `Date`. {{instead}}, with Temporal from `@shared/temporal` (wiki/shared/dates-and-times.md).",
    },
  },
  createOnce(context) {
    const getScope = (node: Node): Scope => context.sourceCode.getScope(node);
    return {
      NewExpression(node) {
        if (isDateReference(node.callee, getScope)) {
          context.report({ node, messageId: "construct" });
        }
      },
      CallExpression(node) {
        if (isDateReference(node.callee, getScope)) {
          context.report({ node, messageId: "construct" });
        }
      },
      MemberExpression(node) {
        const method = propertyName(node);
        if (method === null || !isDateReference(node.object, getScope)) return;
        const instead = CLOCK_METHODS.get(method);
        if (instead === undefined) return;
        context.report({ node, messageId: "method", data: { method, instead } });
      },
    };
  },
});
