import { cleanup, render, screen } from "@solidjs/testing-library";
import { afterEach, describe, expect, it } from "vitest";

import { encodeQr } from "../../src/lib/qr";
import { QrCode } from "../../src/ui/qr-code";

const URI = "otpauth://totp/Musubi:alice@example.com?secret=JBSWY3DPEHPK3PXPJBSWY3DPEHPK3PXP";
const LABEL = "QR code for your authenticator app. Cannot scan it? Use the setup key below.";

const QUIET_ZONE = 4;

afterEach(() => cleanup());

describe("QrCode", () => {
  it("renders one labelled graphic rather than hundreds of shapes", () => {
    render(() => <QrCode value={URI} label={LABEL} />);
    const svg = screen.getByRole("img", { name: LABEL });
    expect(svg.tagName.toLowerCase()).toBe("svg");
    expect(svg.querySelectorAll("path")).toHaveLength(1);
    expect(svg.querySelectorAll("rect")).toHaveLength(1);
  });

  it("surrounds the symbol with the quiet zone a scanner needs", () => {
    render(() => <QrCode value={URI} label={LABEL} />);
    const svg = screen.getByRole("img", { name: LABEL });
    const side = encodeQr(URI).size + QUIET_ZONE * 2;
    expect(svg.getAttribute("viewBox")).toBe(`0 0 ${side} ${side}`);
  });

  it("paints its own light ground instead of inheriting the page's", () => {
    render(() => <QrCode value={URI} label={LABEL} />);
    const svg = screen.getByRole("img", { name: LABEL });
    expect(svg.querySelector("rect")?.getAttribute("fill")).toBe("#fff");
    expect(svg.querySelector("path")?.getAttribute("fill")).toBe("#000");
  });

  it("draws a dark module for every dark module in the symbol", () => {
    render(() => <QrCode value={URI} label={LABEL} />);
    const drawn = (
      screen.getByRole("img", { name: LABEL }).querySelector("path")?.getAttribute("d") ?? ""
    ).match(/M/g)?.length;
    const expected = encodeQr(URI).modules.flat().filter(Boolean).length;
    expect(drawn).toBe(expected);
  });

  it("renders nothing at all when the payload cannot be encoded", () => {
    const { container } = render(() => <QrCode value={"a".repeat(500)} label={LABEL} />);
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.queryByRole("img")).toBeNull();
  });
});
