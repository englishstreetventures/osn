import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import { afterEach, describe, expect, it, vi } from "vitest";

import DeleteListing from "../../src/components/DeleteListing";

afterEach(cleanup);

const REFUSED = "We couldn't delete your listing. Please try again.";

function setup() {
  const answers: ((why: string | null) => void)[] = [];
  const onDelete = vi.fn(() => new Promise<string | null>((resolve) => void answers.push(resolve)));
  render(() => <DeleteListing onDelete={onDelete} />);
  return { onDelete, answer: (why: string | null) => answers.shift()!(why) };
}

const button = (name: string) => screen.getByRole("button", { name });
const question = () => screen.queryByRole("heading", { name: "Delete this listing?" });
const refuse = async (built: ReturnType<typeof setup>) => {
  fireEvent.click(button("Delete listing"));
  fireEvent.click(button("Delete listing"));
  built.answer(REFUSED);
  expect(await screen.findByRole("alert")).toHaveTextContent(REFUSED);
};

describe("the question before a listing is deleted", () => {
  it.each<[string, () => void]>([
    ["Keep listing", () => void fireEvent.click(button("Keep listing"))],
    ["Escape", () => void fireEvent.keyDown(question()!, { key: "Escape" })],
  ])("goes with %s, and focus goes back to the button that asked", async (_, keep) => {
    const built = setup();
    await refuse(built);
    keep();
    expect(question()).not.toBeInTheDocument();
    expect(button("Delete listing")).toHaveFocus();
    expect(built.onDelete).toHaveBeenCalledTimes(1);

    fireEvent.click(button("Delete listing"));
    expect(question()).toHaveFocus();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("stays, and is asked once, while the listing is being deleted", async () => {
    const built = setup();
    await refuse(built);
    fireEvent.click(button("Delete listing"));
    const deleting = await screen.findByRole("button", { name: "Deleting…" });
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
    expect(deleting).toHaveAttribute("aria-disabled", "true");
    expect(button("Keep listing")).toHaveAttribute("aria-disabled", "true");

    fireEvent.click(deleting);
    fireEvent.click(button("Keep listing"));
    fireEvent.keyDown(question()!, { key: "Escape" });
    expect(question()).toBeInTheDocument();
    expect(built.onDelete).toHaveBeenCalledTimes(2);

    built.answer(REFUSED);
    await waitFor(() => expect(button("Delete listing")).not.toHaveAttribute("aria-disabled"));
    expect(screen.getByRole("alert")).toHaveTextContent(REFUSED);
  });
});
