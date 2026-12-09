import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

type FunctionLike = ESTree.Function | ESTree.ArrowFunctionExpression;

const functionKinds: ReadonlySet<string> = new Set([
  "ArrowFunctionExpression",
  "FunctionDeclaration",
  "FunctionExpression",
  "TSDeclareFunction",
  "TSEmptyBodyFunctionExpression",
]);

function isFunctionLike(node: ESTree.Node): node is FunctionLike {
  return functionKinds.has(node.type);
}

function boundName(fn: FunctionLike): string | null {
  if (fn.id !== null) return fn.id.name;
  const parent = fn.parent;
  if (parent.type === "VariableDeclarator" && parent.id.type === "Identifier") {
    return parent.id.name;
  }
  if (parent.type === "AssignmentExpression" && parent.left.type === "Identifier") {
    return parent.left.name;
  }
  if (parent.type === "Property" && !parent.computed && parent.key.type === "Identifier") {
    return parent.key.name;
  }
  if (
    (parent.type === "MethodDefinition" || parent.type === "TSAbstractMethodDefinition") &&
    !parent.computed &&
    parent.key.type === "Identifier"
  ) {
    return parent.key.name;
  }
  if (
    (parent.type === "PropertyDefinition" || parent.type === "TSAbstractPropertyDefinition") &&
    !parent.computed &&
    parent.key.type === "Identifier"
  ) {
    return parent.key.name;
  }
  return null;
}

function enclosingNamedFunction(node: ESTree.Node): FunctionLike | null {
  let current: ESTree.Node | null = node.parent;
  while (current !== null && current.type !== "Program") {
    if (isFunctionLike(current) && boundName(current) !== null) return current;
    current = current.parent;
  }
  return null;
}

const exemptNamePattern = /^(peekCached|hasCached)[A-Z]/;

function isTopLevelExported(fn: FunctionLike): boolean {
  let current: ESTree.Node | null = fn.parent;
  let exported = false;
  while (current !== null) {
    if (isFunctionLike(current)) return false;
    if (current.type === "ExportNamedDeclaration") exported = true;
    if (current.type === "Program") return exported;
    current = current.parent;
  }
  return false;
}

function isExemptRead(node: ESTree.Node): boolean {
  const fn = enclosingNamedFunction(node);
  if (fn === null) return false;
  const name = boundName(fn);
  return name !== null && exemptNamePattern.test(name) && isTopLevelExported(fn);
}

function isCacheGetCall(node: ESTree.Node): node is ESTree.CallExpression {
  if (node.type !== "CallExpression") return false;
  const callee = node.callee;
  if (callee.type !== "MemberExpression" || callee.computed) return false;
  if (callee.object.type !== "Identifier" || callee.object.name !== "cache") return false;
  if (callee.property.type !== "Identifier" || callee.property.name !== "get") return false;
  return true;
}

function isNegatedReturnGuard(statement: ESTree.Statement, name: string): boolean {
  if (statement.type !== "IfStatement") return false;
  const test = statement.test;
  if (test.type !== "UnaryExpression" || test.operator !== "!") return false;
  if (test.argument.type !== "Identifier" || test.argument.name !== name) return false;
  const consequent = statement.consequent;
  if (consequent.type === "ReturnStatement") return true;
  return (
    consequent.type === "BlockStatement" &&
    consequent.body.length === 1 &&
    consequent.body[0].type === "ReturnStatement"
  );
}

function statementListOf(node: ESTree.Node): readonly ESTree.Node[] | null {
  if (node.type === "Program" || node.type === "BlockStatement") return node.body;
  return null;
}

interface CacheGetBinding {
  idArgument: ESTree.Node | undefined;
  guarded: boolean;
}

function resolveCacheGetBinding(node: ESTree.Node, name: string): CacheGetBinding | null {
  let child: ESTree.Node = node;
  let current: ESTree.Node | null = node.parent;
  let idArgument: ESTree.Node | undefined;
  let found = false;
  let guarded = false;

  while (current !== null) {
    const body = statementListOf(current);
    if (body !== null) {
      const index = body.indexOf(child);
      if (index !== -1) {
        for (let i = 0; i < index; i++) {
          const statement = body[i];
          if (!found && statement.type === "VariableDeclaration" && statement.kind === "const") {
            for (const declarator of statement.declarations) {
              if (
                declarator.id.type === "Identifier" &&
                declarator.id.name === name &&
                declarator.init !== null &&
                isCacheGetCall(declarator.init)
              ) {
                found = true;
                idArgument = declarator.init.arguments[0];
              }
            }
          }
          if (
            !guarded &&
            statement.type === "IfStatement" &&
            isNegatedReturnGuard(statement, name)
          ) {
            guarded = true;
          }
        }
      }
    }
    if (isFunctionLike(current)) break;
    child = current;
    current = current.parent;
  }

  return found ? { idArgument, guarded } : null;
}

/** Disallow a non-minting, non-subscribing cache read outside the two function
 *  shapes where it's deliberate. */
export const noNonSubscribingStoreReadRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow `cache.get(id)?.accessor()` — directly, or split across an intermediate `const entry = cache.get(id)` — outside a peekCached*/hasCached* function in a `*-store.ts` organiser cache. Unlike `entryFor(id).accessor()`, this form does not mint the cache entry: when it is absent the read short-circuits before the accessor runs, so a tracked read here registers zero dependencies and never re-runs once the entry is created.",
    },
    messages: {
      nonSubscribingStoreRead:
        "`cache.get({{id}})?.{{accessor}}()` doesn't subscribe: when the entry for {{id}} is absent, the read short-circuits before `{{accessor}}` ever runs, so a tracked read here registers no dependency and never re-runs once the entry is created. Use `entryFor({{id}}).{{accessor}}()` — the subscribing form — instead. This non-minting read is only legitimate inside a `peekCached*`/`hasCached*` function.",
    },
  },
  createOnce(context) {
    return {
      CallExpression(node) {
        if (node.arguments.length !== 0) return;

        const callee = node.callee;
        if (callee.type !== "MemberExpression" || callee.computed) return;
        if (callee.property.type !== "Identifier") return;
        const accessor = callee.property.name;

        let idArgument: ESTree.Node | undefined;

        if (callee.optional) {
          const object = callee.object;
          if (isCacheGetCall(object)) {
            idArgument = object.arguments[0];
          } else if (object.type === "Identifier") {
            const binding = resolveCacheGetBinding(node, object.name);
            if (binding === null) return;
            idArgument = binding.idArgument;
          } else {
            return;
          }
        } else {
          const object = callee.object;
          if (object.type !== "Identifier") return;
          const binding = resolveCacheGetBinding(node, object.name);
          if (binding === null || !binding.guarded) return;
          idArgument = binding.idArgument;
        }

        if (isExemptRead(node)) return;

        const id = idArgument === undefined ? "id" : context.sourceCode.getText(idArgument);
        context.report({
          node,
          messageId: "nonSubscribingStoreRead",
          data: { id, accessor },
        });
      },
    };
  },
});
