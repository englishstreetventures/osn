import { cleanup, render } from "@solidjs/testing-library";
import "@testing-library/jest-dom/vitest";
import { afterEach, describe, expect, it } from "vitest";

import { Card, CardHeader } from "../src/ui/card";
import { Checkbox } from "../src/ui/checkbox";
import { Field, Fieldset } from "../src/ui/field";
import { Input } from "../src/ui/input";
import { meterPct } from "../src/ui/meter";
import { Table, Td } from "../src/ui/table";

afterEach(cleanup);

describe("Table cells", () => {
  it("keeps the native `align` attribute out of the way of the prop", () => {
    const { getByRole } = render(() => (
      <Table label="Budget">
        <tbody>
          <tr>
            <Td align="end">1,240</Td>
          </tr>
        </tbody>
      </Table>
    ));
    expect(getByRole("cell").getAttribute("align")).toBeNull();
  });
});

describe("meterPct", () => {
  it("reads a zero or missing maximum as empty, not as a division by zero", () => {
    expect(meterPct(5, 0)).toBe(0);
    expect(meterPct(5, Number.NaN)).toBe(0);
  });
});

describe("Field", () => {
  it("takes JSX for the label, for the labels that carry a lower-case qualifier", () => {
    const { getByRole } = render(() => (
      <Field
        label={
          <>
            events.csv <span>(optional)</span>
          </>
        }
      >
        {(field) => <Input {...field} />}
      </Field>
    ));
    expect(getByRole("textbox")).toHaveAccessibleName("events.csv (optional)");
  });

  it("gives two fields on the same screen two different ids", () => {
    const { getAllByRole } = render(() => (
      <>
        <Field label="First">{(field) => <Input {...field} />}</Field>
        <Field label="Second">{(field) => <Input {...field} />}</Field>
      </>
    ));
    const [a, b] = getAllByRole("textbox");
    expect(a?.id).not.toBe(b?.id);
  });
});

describe("Fieldset", () => {
  it("groups a set of checkboxes under one legend", () => {
    const { getByRole } = render(() => (
      <Fieldset legend="Categories">
        <Checkbox checked={false} onChange={() => {}} label="Florals" />
        <Checkbox checked onChange={() => {}} label="Catering" />
      </Fieldset>
    ));
    expect(getByRole("group", { name: /categories/i })).toBeInTheDocument();
    expect(getByRole("checkbox", { name: "Florals" })).not.toBeChecked();
    expect(getByRole("checkbox", { name: "Catering" })).toBeChecked();
  });
});

describe("Card", () => {
  it("adds no padding by default, so a composed card is not double-padded", () => {
    const { container } = render(() => (
      <Card>
        <CardHeader>Head</CardHeader>
      </Card>
    ));
    const card = container.firstElementChild!;
    expect([...card.classList].some((c) => /^base:p-\d/.test(c))).toBe(false);
  });

  it("gives each padding step a different class, or the prop is decoration", () => {
    const classes = (["sm", "md", "lg"] as const).map((padding) => {
      const { container, unmount } = render(() => <Card padding={padding}>body</Card>);
      const c = container.firstElementChild!.className;
      unmount();
      return c;
    });
    expect(new Set(classes).size).toBe(3);
  });
});
