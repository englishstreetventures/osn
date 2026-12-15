import { defineRule } from "@oxlint/plugins";
import type { ESTree } from "@oxlint/plugins";

const LIVE_ROLES = new Set(["alert", "status", "log"]);

const CONTROL_ELEMENTS = new Set(["button", "a", "input", "select", "textarea", "summary"]);

const CONTROL_COMPONENTS = new Set(["Button", "NoticeAction", "A", "Link"]);

function elementName(name: ESTree.JSXElementName): string {
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") {
    return `${elementName(name.object)}.${name.property.name}`;
  }
  return "";
}

function attribute(
  opening: ESTree.JSXOpeningElement,
  key: string,
): ESTree.JSXAttribute | undefined {
  for (const item of opening.attributes) {
    if (
      item.type === "JSXAttribute" &&
      item.name.type === "JSXIdentifier" &&
      item.name.name === key
    ) {
      return item;
    }
  }
  return undefined;
}

function strings(node: ESTree.Node | null | undefined, out: string[]): void {
  if (!node) return;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") out.push(node.value);
      return;
    case "TemplateLiteral":
      if (node.expressions.length === 0) out.push(node.quasis.map((q) => q.value.raw).join(""));
      return;
    case "JSXExpressionContainer":
      strings(node.expression, out);
      return;
    case "ConditionalExpression":
      strings(node.consequent, out);
      strings(node.alternate, out);
      return;
    case "LogicalExpression":
      strings(node.left, out);
      strings(node.right, out);
      return;
    default:
      return;
  }
}

function isLiteralFalse(value: ESTree.JSXAttribute["value"]): boolean {
  if (!value || value.type !== "JSXExpressionContainer") return false;
  const expression = value.expression;
  return expression.type === "Literal" && expression.value === false;
}

function liveRegion(opening: ESTree.JSXOpeningElement): string | undefined {
  const name = elementName(opening.name);
  if (name === "output") return "<output>";
  if (name === "Notice") {
    const alert = attribute(opening, "alert");
    if (alert && !isLiteralFalse(alert.value)) return "<Notice alert>";
  }
  const role = attribute(opening, "role");
  if (role) {
    const values: string[] = [];
    strings(role.value, values);
    const live = values.find((value) => LIVE_ROLES.has(value));
    if (live) return `role="${live}"`;
  }
  const ariaLive = attribute(opening, "aria-live");
  if (ariaLive) {
    const values: string[] = [];
    strings(ariaLive.value, values);
    if (values.length === 0 || values.some((value) => value !== "off")) return "aria-live";
  }
  return undefined;
}

function isControl(name: string): boolean {
  return CONTROL_ELEMENTS.has(name) || CONTROL_COMPONENTS.has(name);
}

/** Disallow a control inside a live region. */
export const noControlInLiveRegionRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow a button, link or field inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`). An open `Dialog` leaves every live region on the page readable and operable so its announcements still reach a screen reader, so a control inside one stays pressable behind the dialog.",
    },
    messages: {
      controlInLiveRegion:
        "<{{control}}> sits inside a live region ({{region}}). An open Dialog leaves every live region on the page readable and operable, so this control stays pressable behind it. Move the control out of the region; a <Notice> takes it as its `action`, which it draws after the words and outside the region.",
    },
  },
  createOnce(context) {
    return {
      JSXOpeningElement(node: ESTree.JSXOpeningElement) {
        const control = elementName(node.name);
        if (!isControl(control)) return;
        let child: ESTree.Node = node.parent;
        for (let ancestor = child.parent; ancestor; ancestor = ancestor.parent) {
          if (ancestor.type === "JSXElement" && child !== ancestor.openingElement) {
            const region = liveRegion(ancestor.openingElement);
            if (region) {
              context.report({
                node,
                messageId: "controlInLiveRegion",
                data: { control, region },
              });
              return;
            }
          }
          child = ancestor;
        }
      },
    };
  },
});
