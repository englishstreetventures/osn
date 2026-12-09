import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

import {
  checkDeclaration,
  checkString,
  formatLiterals,
  MOTION_ADVICE,
  motionProperty,
  themeEasingsFor,
} from "../../../../scripts/lib/motion-literals.ts";

function templateText(node: ESTree.TemplateLiteral): string {
  return node.quasis
    .map((quasi) => quasi.value.cooked ?? quasi.value.raw)
    .join(" var(--interpolated) ");
}

function stringValue(node: ESTree.Node | null | undefined): string | undefined {
  if (!node) return undefined;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  if (node.type === "TemplateLiteral") return templateText(node);
  return undefined;
}

function staticName(node: ESTree.Node, computed: boolean): string | undefined {
  if (!computed && node.type === "Identifier") return node.name;
  if (node.type === "Literal" && typeof node.value === "string") return node.value;
  return undefined;
}

/** Disallow a literal duration, delay or easing where a motion token belongs. */
export const noLiteralMotionRule = defineRule({
  meta: {
    type: "suggestion",
    docs: {
      description:
        "Disallow a literal duration, delay or easing in a transition or animation, a Tailwind duration-*, delay-*, ease-linear or arbitrary motion class, a named ease-* that reads Tailwind's stock curve, and `transition: all`. A motion takes its timing from a token chosen by its job, so it follows the app's pace.",
    },
    messages: {
      literal: "`{{text}}` writes {{literals}}. {{advice}}",
    },
  },
  createOnce(context) {
    let themeEasings = themeEasingsFor("");

    const report = (node: ESTree.Node, text: string, literals: readonly string[]): void => {
      context.report({
        node,
        messageId: "literal",
        data: { text, literals: formatLiterals(literals), advice: MOTION_ADVICE },
      });
    };

    const declaration = (node: ESTree.Node, property: string, value: string): void => {
      const literals = checkDeclaration(property, value);
      if (literals.length > 0) report(node, `${property}: ${value}`, literals);
    };

    const text = (node: ESTree.Node, value: string): void => {
      for (const finding of checkString(value, themeEasings)) {
        report(node, finding.text, finding.literals);
      }
    };

    return {
      before() {
        themeEasings = themeEasingsFor(context.filename);
      },

      Literal(node) {
        if (typeof node.value === "string") text(node, node.value);
      },

      TemplateLiteral(node) {
        text(node, templateText(node));
      },

      Property(node) {
        if (node.type !== "Property" || node.parent.type !== "ObjectExpression") return;
        const name = staticName(node.key, node.computed);
        const property = name === undefined ? undefined : motionProperty(name);
        const value = stringValue(node.value);
        if (property !== undefined && value !== undefined) declaration(node.value, property, value);
      },

      AssignmentExpression(node) {
        const target = node.left;
        if (target.type !== "MemberExpression") return;
        const owner = target.object;
        if (
          owner.type !== "MemberExpression" ||
          staticName(owner.property, owner.computed) !== "style"
        ) {
          return;
        }
        const name = staticName(target.property, target.computed);
        const property = name === undefined ? undefined : motionProperty(name);
        const value = stringValue(node.right);
        if (property !== undefined && value !== undefined) declaration(node.right, property, value);
      },

      CallExpression(node) {
        const callee = node.callee;
        if (callee.type !== "MemberExpression") return;
        if (staticName(callee.property, callee.computed) !== "setProperty") return;
        const [first, second] = node.arguments;
        const name = stringValue(first);
        const property = name === undefined ? undefined : motionProperty(name);
        const value = stringValue(second);
        if (property !== undefined && value !== undefined && second) {
          declaration(second, property, value);
        }
      },
    };
  },
});
