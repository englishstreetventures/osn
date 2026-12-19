import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

function keyName(node: ESTree.ObjectProperty | ESTree.ObjectMethodProperty): string | null {
  const { key } = node;
  if (key.type === "Identifier" && !node.computed) return key.name;
  return key.type === "Literal" && typeof key.value === "string" ? key.value : null;
}

function lists(elements: ESTree.ArrayExpression["elements"], name: string): boolean {
  return elements.some(
    (element) => element !== null && element.type === "Literal" && element.value === name,
  );
}

/** Require a fake-timer `toFake` list that fakes `Date` to fake `Temporal` too. */
export const fakeTemporalWithDateRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        'Require `"Temporal"` in a `toFake` list that holds `"Date"`, so code that reads the clock through Temporal sees the same fake time as code that reads it through Date.',
    },
    messages: {
      missingTemporal:
        'This `toFake` list fakes `Date` but not `Temporal`, so `Temporal.Now` keeps reading the real clock. Add `"Temporal"` (wiki/shared/dates-and-times.md).',
    },
  },
  createOnce(context) {
    const check = (node: ESTree.ObjectProperty | ESTree.ObjectMethodProperty): void => {
      if (keyName(node) !== "toFake" || node.value.type !== "ArrayExpression") return;
      const { elements } = node.value;
      if (!lists(elements, "Date") || lists(elements, "Temporal")) return;
      context.report({ node: node.value, messageId: "missingTemporal" });
    };
    return {
      ObjectExpression(node) {
        for (const property of node.properties) {
          if (property.type === "Property") check(property);
        }
      },
    };
  },
});
