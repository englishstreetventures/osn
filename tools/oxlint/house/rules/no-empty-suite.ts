import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const DECLARES_NOTHING = new Set([
  "afterAll",
  "afterEach",
  "beforeAll",
  "beforeEach",
  "clearTimeout",
  "expect",
  "jest",
  "setTimeout",
  "vi",
]);

function rootName(callee: ESTree.Node): string | null {
  let node = callee;
  while (true) {
    if (node.type === "MemberExpression") node = node.object;
    else if (node.type === "CallExpression") node = node.callee;
    else if (node.type === "TaggedTemplateExpression") node = node.tag;
    else return node.type === "Identifier" ? node.name : null;
  }
}

function runsWithSuite(call: ESTree.Node, suite: ESTree.Node | null): boolean {
  for (let node = call.parent; node && node !== suite; node = node.parent) {
    if (
      node.type !== "ArrowFunctionExpression" &&
      node.type !== "FunctionExpression" &&
      node.type !== "FunctionDeclaration"
    ) {
      continue;
    }
    const { parent } = node;
    if (parent === suite) continue;
    if (parent.type !== "CallExpression") return false;
    if (DECLARES_NOTHING.has(rootName(parent.callee) ?? "")) return false;
  }
  return true;
}

/**
 * Disallow a test file, or a `describe`, that declares no test. Vitest fails
 * one; `bun test` passes it. A bare call to a helper counts, since the helper
 * may declare the tests, unless a hook or another function holds the call.
 */
export const noEmptySuiteRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow a test file or a describe block that declares no test, which `bun test` reports as a pass.",
    },
    messages: {
      emptyFile:
        "This test file declares no test, and `bun test` passes it all the same. Write the test, or delete the file.",
      emptySuite:
        "This describe declares no test, and `bun test` passes it all the same. Write the test, or delete the block.",
    },
  },
  createOnce(context) {
    let open: { readonly node: ESTree.CallExpression | null; holdsTest: boolean }[] = [];
    const isSuite = (node: ESTree.CallExpression) =>
      rootName(node.callee) === "describe" &&
      node.arguments.some(
        (one) => one.type === "ArrowFunctionExpression" || one.type === "FunctionExpression",
      );

    return {
      Program() {
        open = [{ node: null, holdsTest: false }];
      },
      CallExpression(node) {
        if (isSuite(node)) {
          open.push({ node, holdsTest: false });
          return;
        }
        const name = rootName(node.callee);
        const suite = open.at(-1);
        if (name === null || suite === undefined) return;
        if (
          /^(?:it|test)$|It$|Test$/.test(name) ||
          (node.parent.type === "ExpressionStatement" &&
            node.callee.type === "Identifier" &&
            !DECLARES_NOTHING.has(name) &&
            runsWithSuite(node, suite.node))
        ) {
          suite.holdsTest = true;
        }
      },
      "CallExpression:exit"(node) {
        if (open.length < 2 || open.at(-1)?.node !== node) return;
        const suite = open.pop();
        if (suite?.holdsTest === false) context.report({ node, messageId: "emptySuite" });
        const outer = open.at(-1);
        if (outer !== undefined) outer.holdsTest = true;
      },
      "Program:exit"(node) {
        if (open[0]?.holdsTest === false) context.report({ node, messageId: "emptyFile" });
      },
    };
  },
});
