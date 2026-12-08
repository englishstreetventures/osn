import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, Variable } from "@oxlint/plugins";

const CHECKED: ReadonlySet<string> = new Set(["inArray", "notInArray"]);

const SUBQUERY_METHODS: ReadonlySet<string> = new Set([
  "select",
  "selectDistinct",
  "selectDistinctOn",
]);

const BUILDER_STEPS: ReadonlySet<string> = new Set([
  "from",
  "where",
  "innerJoin",
  "leftJoin",
  "rightJoin",
  "fullJoin",
  "crossJoin",
  "groupBy",
  "having",
  "orderBy",
  "limit",
  "offset",
  "as",
  "$dynamic",
  "union",
  "unionAll",
  "intersect",
  "except",
]);

const JSON_EACH_SOURCE = /^@shared\/db-utils(\/|$)|(^|\/)jsonEach(\.ts)?$/;

const MAX_DEPTH = 4;

const DRIZZLE = /^drizzle-orm(\/|$)/;

type Node = ESTree.Node;
type Identifier = Extract<Node, { type: "Identifier" }>;
type GetScope = (node: Node) => Scope;

function unwrap(node: Node): Node {
  let current = node;
  for (;;) {
    switch (current.type) {
      case "TSAsExpression":
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
      case "TSTypeAssertion":
      case "ParenthesizedExpression":
        current = current.expression;
        break;
      default:
        return current;
    }
  }
}

function hasConstAssertion(node: Node): boolean {
  let current = node;
  for (;;) {
    switch (current.type) {
      case "TSAsExpression": {
        const annotation = current.typeAnnotation;
        if (
          annotation.type === "TSTypeReference" &&
          annotation.typeName.type === "Identifier" &&
          annotation.typeName.name === "const"
        ) {
          return true;
        }
        current = current.expression;
        break;
      }
      case "TSSatisfiesExpression":
      case "TSNonNullExpression":
      case "TSTypeAssertion":
      case "ParenthesizedExpression":
        current = current.expression;
        break;
      default:
        return false;
    }
  }
}

function resolve(identifier: Identifier, getScope: GetScope): Variable | null {
  for (let scope: Scope | null = getScope(identifier); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(identifier.name);
    if (variable !== undefined) return variable;
  }
  return null;
}

function constInitialiser(node: Node, getScope: GetScope): Node | null {
  if (node.type !== "Identifier") return null;
  const variable = resolve(node, getScope);
  if (variable === null || variable.defs.length !== 1) return null;
  const [definition] = variable.defs;
  if (definition === undefined || definition.type !== "Variable") return null;
  const { node: declarator, parent } = definition;
  if (parent?.type !== "VariableDeclaration" || parent.kind !== "const") return null;
  if (declarator.type !== "VariableDeclarator" || declarator.id.type !== "Identifier") return null;
  return declarator.init ?? null;
}

function isFixedTuple(node: Node, depth: number, getScope: GetScope): boolean {
  const inner = unwrap(node);
  if (inner.type === "ArrayExpression") return isBounded(inner, depth + 1, getScope);
  const init = constInitialiser(inner, getScope);
  if (init === null) return false;
  return (
    hasConstAssertion(init) &&
    unwrap(init).type === "ArrayExpression" &&
    isBounded(init, depth + 1, getScope)
  );
}

function isJsonEachIn(call: ESTree.CallExpression, getScope: GetScope): boolean {
  const { callee } = call;
  if (callee.type !== "Identifier") return false;
  const definition = resolve(callee, getScope)?.defs[0];
  if (definition === undefined || definition.type !== "ImportBinding") return false;
  const { node: specifier, parent } = definition;
  if (specifier.type !== "ImportSpecifier" || parent?.type !== "ImportDeclaration") return false;
  const imported =
    specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value;
  return (
    imported === "jsonEachIn" &&
    typeof parent.source.value === "string" &&
    JSON_EACH_SOURCE.test(parent.source.value)
  );
}

function isSubqueryChain(call: ESTree.CallExpression): boolean {
  let current: Node = call;
  while (current.type === "CallExpression") {
    const callee: Node = current.callee;
    if (callee.type !== "MemberExpression" || callee.property.type !== "Identifier") return false;
    const method = callee.property.name;
    if (SUBQUERY_METHODS.has(method)) return true;
    if (!BUILDER_STEPS.has(method)) return false;
    current = callee.object;
  }
  return false;
}

function hasUnboundedJoin(node: Node): boolean {
  switch (node.type) {
    case "CallExpression": {
      const { callee } = node;
      if (
        callee.type === "MemberExpression" &&
        callee.object.type === "Identifier" &&
        callee.object.name === "sql" &&
        callee.property.type === "Identifier" &&
        callee.property.name === "join"
      ) {
        const [first] = node.arguments;
        if (first === undefined || unwrap(first).type !== "ArrayExpression") return true;
      }
      return node.arguments.some((argument) => hasUnboundedJoin(argument));
    }
    case "TaggedTemplateExpression":
      return node.quasi.expressions.some(hasUnboundedJoin);
    case "ArrayExpression":
      return node.elements.some((element) => element !== null && hasUnboundedJoin(element));
    case "SpreadElement":
      return hasUnboundedJoin(node.argument);
    default:
      return false;
  }
}

function isBoundedHelperCall(call: ESTree.CallExpression, depth: number, getScope: GetScope) {
  const init = constInitialiser(call.callee, getScope);
  if (init === null) return false;
  const fn = unwrap(init);
  if (fn.type !== "ArrowFunctionExpression" || fn.body.type === "BlockStatement") return false;
  return isBounded(fn.body, depth + 1, getScope);
}

function isBounded(node: Node, depth: number, getScope: GetScope): boolean {
  if (depth > MAX_DEPTH) return false;
  const inner = unwrap(node);
  switch (inner.type) {
    case "ArrayExpression":
      return inner.elements.every(
        (element) =>
          element !== null &&
          (element.type !== "SpreadElement" || isFixedTuple(element.argument, depth, getScope)),
      );
    case "CallExpression":
      return (
        isJsonEachIn(inner, getScope) ||
        isSubqueryChain(inner) ||
        isBoundedHelperCall(inner, depth, getScope)
      );
    case "TaggedTemplateExpression":
      return (
        inner.tag.type === "Identifier" && inner.tag.name === "sql" && !hasUnboundedJoin(inner)
      );
    case "ConditionalExpression":
      return (
        isBounded(inner.consequent, depth, getScope) && isBounded(inner.alternate, depth, getScope)
      );
    case "Identifier": {
      const init = constInitialiser(inner, getScope);
      if (init === null) return false;
      if (unwrap(init).type === "ArrayExpression") {
        return hasConstAssertion(init) && isBounded(init, depth + 1, getScope);
      }
      return isBounded(init, depth + 1, getScope);
    }
    default:
      return false;
  }
}

function drizzleFunction(callee: Node, getScope: GetScope): string | null {
  if (callee.type !== "Identifier") return null;
  const variable = resolve(callee, getScope);
  const definition = variable?.defs[0];
  if (definition === undefined || definition.type !== "ImportBinding") return null;
  const { node: specifier, parent } = definition;
  if (specifier.type !== "ImportSpecifier" || parent?.type !== "ImportDeclaration") return null;
  if (typeof parent.source.value !== "string" || !DRIZZLE.test(parent.source.value)) return null;
  const imported =
    specifier.imported.type === "Identifier" ? specifier.imported.name : specifier.imported.value;
  return CHECKED.has(imported) ? imported : null;
}

function quote(text: string): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > 60 ? `${flat.slice(0, 57)}...` : flat;
}

/** Disallow a variable-length list as the second argument to drizzle's `inArray`/`notInArray`. */
export const noUnboundedInArrayRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow passing drizzle's `inArray` / `notInArray` a list whose length the source does not fix. Each element is one bound parameter, D1 allows 100 per statement, and bun:sqlite allows 999, so the overflow shows only in production. Pass `jsonEachIn(list)` (one bound JSON parameter) or a subquery.",
    },
    messages: {
      unboundedList:
        "`{{fn}}` binds one parameter per element of `{{list}}`, and D1 allows 100 in a statement — bun:sqlite allows 999, so no test sees it. Pass `jsonEachIn({{list}})` from @shared/db-utils (one bound JSON parameter) or a subquery. If a cap the code enforces keeps the whole statement under 100, suppress this line with a reason that states the maximum and names the cap.",
    },
  },
  createOnce(context) {
    const getScope: GetScope = (node) => context.sourceCode.getScope(node);
    return {
      CallExpression(node: ESTree.CallExpression) {
        const fn = drizzleFunction(node.callee, getScope);
        if (fn === null) return;
        const list = node.arguments[1];
        if (list === undefined || list.type === "SpreadElement") return;
        if (isBounded(list, 0, getScope)) return;
        context.report({
          node: list,
          messageId: "unboundedList",
          data: { fn, list: quote(context.sourceCode.getText(list)) },
        });
      },
    };
  },
});
