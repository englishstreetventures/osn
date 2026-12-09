import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const OURS = /^(@shared\/ui|@osn\/auth-ui|@cire\/ui)(\/|$)|^\.{1,2}\//;

function isComponentName(name: ESTree.JSXElementName): boolean {
  if (name.type === "JSXIdentifier") return /^[A-Z]/.test(name.name);
  return name.type === "JSXMemberExpression";
}

function rootIdentifier(name: ESTree.JSXElementName): string {
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") return rootIdentifier(name.object);
  return "";
}

function componentName(name: ESTree.JSXElementName): string {
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") {
    return `${componentName(name.object)}.${name.property.name}`;
  }
  return "component";
}

function baseUtilities(value: string): string[] {
  return value.split(/\s+/).filter((token) => token.length > 0 && /(^|:)base:/.test(token));
}

function classText(node: ESTree.Node | null | undefined, out: string[]): void {
  if (!node) return;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") out.push(node.value);
      return;
    case "TemplateLiteral":
      for (const quasi of node.quasis) out.push(quasi.value.raw);
      return;
    case "JSXExpressionContainer":
      classText(node.expression, out);
      return;
    case "ConditionalExpression":
      classText(node.consequent, out);
      classText(node.alternate, out);
      return;
    case "LogicalExpression":
      classText(node.left, out);
      classText(node.right, out);
      return;
    case "CallExpression":
      for (const argument of node.arguments) classText(argument, out);
      return;
    case "ArrayExpression":
      for (const element of node.elements) classText(element, out);
      return;
    case "ObjectExpression":
      for (const property of node.properties) {
        if (property.type === "Property") classText(property.key, out);
      }
      return;
    default:
      return;
  }
}

const CLASS_ATTRIBUTES = new Set(["class", "className", "classList"]);

/** Disallow the `base:` variant in a class passed to a component. */
export const noBaseVariantAtCallSiteRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow Tailwind's `base:` variant in a class passed to a component. `base:` compiles to `:where(&)` — zero specificity — so a component's defaults lose to a caller's PLAIN utility by design. A caller who writes `base:` too ties instead, and the tie is resolved by Tailwind's stylesheet order rather than by anything at the call site.",
    },
    messages: {
      baseAtCallSite:
        "`{{utility}}` is passed to <{{component}}>, and `base:` there does not do what it looks like. It compiles to `:where(…)`, the same zero specificity the component's own defaults have, so the two tie and Tailwind's stylesheet order decides — not this file. Drop the prefix: a plain utility wins every time.",
    },
  },
  createOnce(context) {
    let importSources = new Map<string, string>();

    return {
      Program() {
        importSources = new Map();
      },

      ImportDeclaration(node: ESTree.ImportDeclaration) {
        const source = node.source.value;
        if (typeof source !== "string") return;
        for (const specifier of node.specifiers) {
          importSources.set(specifier.local.name, source);
        }
      },

      JSXAttribute(node: ESTree.JSXAttribute) {
        if (node.name.type !== "JSXIdentifier") return;
        if (!CLASS_ATTRIBUTES.has(node.name.name)) return;

        const parent = node.parent;
        if (!parent || parent.type !== "JSXOpeningElement") return;
        if (!isComponentName(parent.name)) return;

        const source = importSources.get(rootIdentifier(parent.name));
        if (!source || !OURS.test(source)) return;

        const texts: string[] = [];
        classText(node.value, texts);

        for (const text of texts) {
          for (const utility of baseUtilities(text)) {
            context.report({
              node,
              messageId: "baseAtCallSite",
              data: { utility, component: componentName(parent.name) },
            });
          }
        }
      },
    };
  },
});
