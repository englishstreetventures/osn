import type { JSX } from "@solidjs/web";
import { cleanup, fireEvent, render, screen, waitFor, within } from "@tools/solid-testing";
import { createSignal } from "solid-js";
import { afterEach, expect, it, vi } from "vitest";

import "../../../src/styles/global.css";

const { loadFrameDrawing } = vi.hoisted(() => ({
  loadFrameDrawing: vi.fn<(id: string) => Promise<() => JSX.Element>>(),
}));

vi.mock("../../../src/components/invite/frames/load", () => ({ loadFrameDrawing }));

import FramePicker from "../../../src/components/invite/FramePicker";

const NAMES = ["Classic", "Gala", "Atelier"];

function openPicker(currentId: () => string = () => "classic") {
  const onSelect = vi.fn();
  const { container } = render(() => (
    <FramePicker
      entitlements={[]}
      currentId={currentId()}
      saving={false}
      onSelect={onSelect}
      previewHref={(id) => `https://invites.example/preview?frame=${id}`}
    />
  ));
  return { onSelect, drawings: () => container.querySelectorAll("svg[viewBox='0 0 120 84']") };
}

const card = (name: string) => screen.getByRole("radio", { name: new RegExp(`^${name}`) });
const places = () =>
  NAMES.flatMap((name) => [card(name), within(card(name)).getByText(name)]).map((el) => {
    const { x, y, width, height } = el.getBoundingClientRect();
    return { x, y, width, height };
  });

afterEach(() => {
  cleanup();
  loadFrameDrawing.mockReset();
});

it("D1: keeps each drawing's place, so nothing moves when the drawings land", async () => {
  let land!: () => void;
  const landed = new Promise<void>((resolve) => (land = resolve));
  loadFrameDrawing.mockImplementation(async (id) => {
    await landed;
    return () => (
      <svg data-drawing={id} viewBox="0 0 120 84" width="120" height="84" aria-hidden="true" />
    );
  });
  const { drawings } = openPicker();
  expect(drawings()).toHaveLength(0);
  const before = places();
  for (const { height } of before.filter((_, at) => at % 2 === 0)) {
    expect(height).toBeGreaterThan(84);
  }

  land();
  await waitFor(() => expect(drawings()).toHaveLength(NAMES.length));
  expect(places()).toEqual(before);
  for (const drawing of drawings()) {
    const { width, height } = drawing.getBoundingClientRect();
    expect([width, height]).toEqual([120, 84]);
  }
  expect(
    NAMES.map((name) =>
      card(name).querySelector("svg[data-drawing]")?.getAttribute("data-drawing"),
    ),
  ).toEqual(["classic", "gala", "atelier"]);
});

it("D2: keeps every card's place, name and choice when the drawings fail", async () => {
  loadFrameDrawing.mockRejectedValue(new Error("the file is gone"));
  const { onSelect, drawings } = openPicker();
  await waitFor(() => expect(loadFrameDrawing).toHaveBeenCalledTimes(NAMES.length));
  expect(drawings()).toHaveLength(0);
  for (const name of NAMES) {
    expect(card(name).getBoundingClientRect().height).toBeGreaterThan(84);
  }
  fireEvent.click(card("Gala"));
  expect(onSelect).toHaveBeenCalledWith("gala");
});

it("D3: asks again for drawings that failed when the chosen frame changes, and only for those", async () => {
  const [currentId, setCurrentId] = createSignal("classic");
  loadFrameDrawing.mockRejectedValue(new Error("the file is gone"));
  const { drawings } = openPicker(currentId);
  await waitFor(() => expect(loadFrameDrawing).toHaveBeenCalledTimes(NAMES.length));

  loadFrameDrawing.mockResolvedValue(() => <svg viewBox="0 0 120 84" aria-hidden="true" />);
  setCurrentId("gala");
  await waitFor(() => expect(drawings()).toHaveLength(NAMES.length));

  const asked = loadFrameDrawing.mock.calls.length;
  setCurrentId("atelier");
  await waitFor(() => expect(card("Atelier").getAttribute("aria-checked")).toBe("true"));
  expect(loadFrameDrawing).toHaveBeenCalledTimes(asked);
});
