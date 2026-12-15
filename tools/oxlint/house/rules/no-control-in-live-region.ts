import { defineRule } from "@oxlint/plugins";
import type { ESTree, Scope, Variable } from "@oxlint/plugins";

type Node = ESTree.Node;
type GetScope = (node: Node) => Scope;
type Named = Node & { name: string };

const LIVE_ROLES = new Set(["alert", "status", "log"]);

const CONTROL_ELEMENTS = new Set([
  "button",
  "a",
  "input",
  "select",
  "textarea",
  "summary",
  "iframe",
]);

const CONTROL_COMPONENTS = new Set(["Button", "NoticeAction", "A", "Link"]);

function elementName(name: ESTree.JSXElementName): string {
  if (name.type === "JSXIdentifier") return name.name;
  if (name.type === "JSXMemberExpression") {
    return `${elementName(name.object)}.${name.property.name}`;
  }
  if (name.type === "JSXNamespacedName") return `${name.namespace.name}:${name.name.name}`;
  return "";
}

function attributeName(item: ESTree.JSXAttribute): string {
  return item.name.type === "JSXIdentifier"
    ? item.name.name
    : `${item.name.namespace.name}:${item.name.name.name}`;
}

function attribute(
  opening: ESTree.JSXOpeningElement,
  ...keys: string[]
): ESTree.JSXAttribute | undefined {
  for (const item of opening.attributes) {
    if (item.type === "JSXAttribute" && keys.includes(attributeName(item))) return item;
  }
  return undefined;
}

function variableNamed(name: string, from: Node, getScope: GetScope): Variable | null {
  for (let scope: Scope | null = getScope(from); scope !== null; scope = scope.upper) {
    const variable = scope.set.get(name);
    if (variable !== undefined) return variable;
  }
  return null;
}

function constInitialiser(identifier: Named, getScope: GetScope): Node | null {
  const variable = variableNamed(identifier.name, identifier, getScope);
  if (variable === null || variable.defs.length !== 1) return null;
  const [definition] = variable.defs;
  if (definition === undefined || definition.type !== "Variable") return null;
  const { node: declarator, parent } = definition;
  if (parent?.type !== "VariableDeclaration" || parent.kind !== "const") return null;
  if (declarator.type !== "VariableDeclarator" || declarator.id.type !== "Identifier") return null;
  return declarator.init ?? null;
}

function strings(
  node: Node | null | undefined,
  out: string[],
  getScope: GetScope,
  depth = 0,
): boolean {
  if (!node) return true;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "string") out.push(node.value);
      return true;
    case "TemplateLiteral":
      if (node.expressions.length > 0) return false;
      out.push(node.quasis.map((q) => q.value.raw).join(""));
      return true;
    case "JSXExpressionContainer":
      return node.expression.type === "JSXEmptyExpression"
        ? true
        : strings(node.expression, out, getScope, depth);
    case "ConditionalExpression": {
      const consequent = strings(node.consequent, out, getScope, depth);
      const alternate = strings(node.alternate, out, getScope, depth);
      return consequent && alternate;
    }
    case "LogicalExpression": {
      const left = strings(node.left, out, getScope, depth);
      const right = strings(node.right, out, getScope, depth);
      return left && right;
    }
    case "Identifier": {
      if (node.name === "undefined") return true;
      if (depth > 2) return false;
      const init = constInitialiser(node, getScope);
      return init === null ? false : strings(init, out, getScope, depth + 1);
    }
    default:
      return false;
  }
}

function isLiteralFalse(value: ESTree.JSXAttribute["value"]): boolean {
  if (!value || value.type !== "JSXExpressionContainer") return false;
  const expression = value.expression;
  return expression.type === "Literal" && expression.value === false;
}

function liveRegion(opening: ESTree.JSXOpeningElement, getScope: GetScope): string | undefined {
  const name = elementName(opening.name);
  if (name === "output") return "<output>";
  if (name === "EmptyNote") return "<EmptyNote>, whose words sit in an <output>";
  if (name === "Notice") {
    const alert = attribute(opening, "alert");
    if (alert && !isLiteralFalse(alert.value)) return "<Notice alert>";
  }
  const role = attribute(opening, "role");
  if (role) {
    const values: string[] = [];
    strings(role.value, values, getScope);
    const live = values.find((value) => LIVE_ROLES.has(value));
    if (live) return `role="${live}"`;
  }
  const ariaLive = attribute(opening, "aria-live");
  if (ariaLive) {
    const values: string[] = [];
    const known = strings(ariaLive.value, values, getScope);
    if (!known || values.length === 0 || values.some((value) => value !== "off")) {
      return "aria-live";
    }
  }
  return undefined;
}

function numbers(node: Node | null | undefined, out: number[]): boolean {
  if (!node) return false;
  switch (node.type) {
    case "Literal":
      if (typeof node.value === "number") {
        out.push(node.value);
        return true;
      }
      if (typeof node.value === "string" && node.value.trim() !== "") {
        out.push(Number(node.value));
        return true;
      }
      return false;
    case "UnaryExpression":
      if (node.operator === "-" && node.argument.type === "Literal") {
        const value = node.argument.value;
        if (typeof value === "number") {
          out.push(-value);
          return true;
        }
      }
      return false;
    case "JSXExpressionContainer":
      return node.expression.type !== "JSXEmptyExpression" && numbers(node.expression, out);
    case "ConditionalExpression": {
      const consequent = numbers(node.consequent, out);
      const alternate = numbers(node.alternate, out);
      return consequent && alternate;
    }
    default:
      return false;
  }
}

function reachable(value: ESTree.JSXAttribute["value"]): boolean {
  const out: number[] = [];
  if (!numbers(value, out)) return true;
  return out.some((n) => !(n < 0));
}

function children(node: Node): Node[] {
  const out: Node[] = [];
  for (const [key, value] of Object.entries(node)) {
    if (key === "parent") continue;
    if (Array.isArray(value)) {
      for (const item of value) {
        if (item && typeof item === "object" && "type" in item) out.push(item);
      }
    } else if (value && typeof value === "object" && "type" in value) {
      out.push(value);
    }
  }
  return out;
}

function controlWithin(node: Node, getScope: GetScope, depth: number): string | undefined {
  if (node.type === "JSXOpeningElement") {
    const control = controlLabel(node, getScope, depth);
    if (control) return control;
  }
  for (const child of children(node)) {
    const control = controlWithin(child, getScope, depth);
    if (control) return control;
  }
  return undefined;
}

function componentBody(name: string, from: Node, getScope: GetScope): Node | null {
  if (!/^[A-Z]/.test(name) || name.includes(".")) return null;
  const variable = variableNamed(name, from, getScope);
  if (variable === null || variable.defs.length !== 1) return null;
  const [definition] = variable.defs;
  if (definition === undefined) return null;
  if (definition.type === "FunctionName") return definition.node;
  if (definition.type !== "Variable") return null;
  const { node: declarator } = definition;
  if (declarator.type !== "VariableDeclarator") return null;
  const init = declarator.init;
  if (init?.type === "ArrowFunctionExpression" || init?.type === "FunctionExpression") return init;
  return null;
}

function controlLabel(
  opening: ESTree.JSXOpeningElement,
  getScope: GetScope,
  depth = 0,
): string | undefined {
  const name = elementName(opening.name);
  if (CONTROL_ELEMENTS.has(name) || CONTROL_COMPONENTS.has(name)) return name;
  if (attribute(opening, "onClick", "on:click")) return `${name} onClick`;
  const tabindex = attribute(opening, "tabindex", "tabIndex");
  if (tabindex && reachable(tabindex.value)) return `${name} tabindex`;
  if (depth > 0) return undefined;
  const body = componentBody(name, opening, getScope);
  if (body === null) return undefined;
  const inner = controlWithin(body, getScope, depth + 1);
  return inner ? `${name}>, which draws <${inner}` : undefined;
}

function regionAround(node: Node, getScope: GetScope): string | undefined {
  let child: Node = node;
  for (let ancestor = child.parent; ancestor; ancestor = ancestor.parent) {
    if (ancestor.type === "JSXElement" && child !== ancestor.openingElement) {
      const region = liveRegion(ancestor.openingElement, getScope);
      if (region) return region;
    }
    child = ancestor;
  }
  return undefined;
}

function heldIdentifiers(node: Node, out: Named[]): void {
  switch (node.type) {
    case "Identifier":
      out.push(node);
      return;
    case "ConditionalExpression":
      heldIdentifiers(node.consequent, out);
      heldIdentifiers(node.alternate, out);
      return;
    case "LogicalExpression":
      heldIdentifiers(node.left, out);
      heldIdentifiers(node.right, out);
      return;
    case "ArrayExpression":
      for (const element of node.elements) {
        if (element && element.type !== "SpreadElement") heldIdentifiers(element, out);
      }
      return;
    case "ParenthesizedExpression":
      heldIdentifiers(node.expression, out);
      return;
    default:
      return;
  }
}

/** Disallow a control inside a live region. */
export const noControlInLiveRegionRule = defineRule({
  meta: {
    type: "problem",
    docs: {
      description:
        "Disallow a button, link, field, frame or anything with an `onClick` or a reachable `tabindex` inside a live region (`role` alert, status or log, `aria-live`, `<output>`, `<Notice alert>`). An open `Dialog` leaves every live region on the page readable and operable so its announcements still reach a screen reader, so a control inside one stays pressable behind the dialog.",
    },
    messages: {
      controlInLiveRegion:
        "<{{control}}> sits inside a live region ({{region}}). An open Dialog leaves every live region on the page readable and operable, so this control stays pressable behind it. Move the control out of the region; a <Notice> takes it as its `action`, which it draws after the words and outside the region.",
    },
  },
  createOnce(context) {
    const getScope: GetScope = (node) => context.sourceCode.getScope(node);
    return {
      JSXOpeningElement(node: ESTree.JSXOpeningElement) {
        const control = controlLabel(node, getScope);
        if (!control) return;
        const region = regionAround(node.parent, getScope);
        if (!region) return;
        context.report({ node, messageId: "controlInLiveRegion", data: { control, region } });
      },
      JSXExpressionContainer(node: ESTree.JSXExpressionContainer) {
        if (node.expression.type === "JSXEmptyExpression") return;
        const held: Named[] = [];
        heldIdentifiers(node.expression, held);
        for (const identifier of held) {
          const init = constInitialiser(identifier, getScope);
          if (init === null) continue;
          if (init.type !== "JSXElement" && init.type !== "JSXFragment") continue;
          const control = controlWithin(init, getScope, 0);
          if (!control) continue;
          const region = regionAround(node, getScope);
          if (!region) return;
          context.report({
            node: identifier,
            messageId: "controlInLiveRegion",
            data: { control, region },
          });
        }
      },
    };
  },
});
