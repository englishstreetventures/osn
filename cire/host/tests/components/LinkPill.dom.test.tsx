import { cleanup, render, screen } from "@tools/solid-testing";
import { afterEach, describe, expect, it } from "vitest";

import { Globe } from "../../src/components/icons";
import { LinkPill } from "../../src/components/LinkPill";

afterEach(cleanup);

describe("LinkPill", () => {
  it.each([
    ["a script", "javascript:alert(1)"],
    ["a data document", "data:text/html,<script>alert(1)</script>"],
    ["a relative path", "/vendors/acme"],
    ["no address at all", ""],
  ])("draws nothing for %s", (_label, href) => {
    render(() => <LinkPill href={href} label="Website" />);
    expect(screen.queryByRole("link")).toBeNull();
  });

  it.each(["https://acme.example/", "http://localhost:4321/cire/invite?slug=a"])(
    "links %s in a new tab with no opener handle",
    (href) => {
      render(() => <LinkPill href={href} label="Website" />);
      const link = screen.getByRole("link");
      expect(link.getAttribute("href")).toBe(href);
      expect(link.getAttribute("target")).toBe("_blank");
      expect(link.getAttribute("rel")).toBe("noopener noreferrer");
    },
  );

  it("is named by its word, once, with a mark and without", () => {
    render(() => (
      <>
        <LinkPill href="https://acme.example/" mark={Globe} label="Website" />
        <LinkPill href="https://acme.example/napkins" label="Link" />
      </>
    ));
    for (const name of ["Website (opens in a new tab)", "Link (opens in a new tab)"]) {
      expect(screen.getByRole("link", { name, description: "" })).toBeTruthy();
    }
    expect(document.querySelector("[title]")).toBeNull();
  });
});
