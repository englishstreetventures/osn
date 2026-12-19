import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope } from "@oxlint/plugins";

type Node = ESTree.Node;

const GLOBAL_OBJECTS: ReadonlySet<string> = new Set(["globalThis", "window", "self"]);

const REFLECT_CALLS: ReadonlySet<string> = new Set(["construct", "apply"]);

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

function keyName(key: Node, computed: boolean): string | null {
  if (!computed && key.type === "Identifier") return key.name;
  return key.type === "Literal" && typeof key.value === "string" ? key.value : null;
}

function propertyName(node: ESTree.MemberExpression): string | null {
  return keyName(node.property, node.computed);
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

function isReflectOnDate(node: ESTree.CallExpression, getScope: (node: Node) => Scope): boolean {
  const { callee } = node;
  if (callee.type !== "MemberExpression") return false;
  const method = propertyName(callee);
  if (method === null || !REFLECT_CALLS.has(method)) return false;
  const { object } = callee;
  if (object.type !== "Identifier" || object.name !== "Reflect") return false;
  if (!isGlobal("Reflect", object, getScope)) return false;
  const [target] = node.arguments;
  return target !== undefined && isDateReference(target, getScope);
}

function destructuredFrom(
  pattern: ESTree.ObjectPattern | ESTree.ObjectAssignmentTarget,
): Node | null {
  const { parent } = pattern;
  if (parent.type === "VariableDeclarator" && parent.id === pattern) return parent.init;
  if (parent.type === "AssignmentExpression" && parent.left === pattern) return parent.right;
  if (parent.type === "AssignmentPattern" && parent.left === pattern) return parent.right;
  return null;
}

/**
 * Disallow making a `Date` or reading the clock through `Date`, bare or
 * through `globalThis`, `window` or `self`, destructured or passed to
 * `Reflect.construct` or `Reflect.apply`; Temporal from `@shared/temporal`
 * replaces both.
 */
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
        if (isDateReference(node.callee, getScope) || isReflectOnDate(node, getScope)) {
          context.report({ node, messageId: "construct" });
        }
      },
      ObjectPattern(node) {
        const source = destructuredFrom(node);
        if (source === null || !isDateReference(source, getScope)) return;
        for (const property of node.properties) {
          if (property.type !== "Property") continue;
          const method = keyName(property.key, property.computed);
          const instead = method === null ? undefined : CLOCK_METHODS.get(method);
          if (method === null || instead === undefined) continue;
          context.report({ node: property, messageId: "method", data: { method, instead } });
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
