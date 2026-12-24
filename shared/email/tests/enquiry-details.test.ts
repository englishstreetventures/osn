import { describe, expect, it } from "vitest";

import { renderTemplate } from "../src/templates";

const thread = {
  vendorName: "Bloom Co",
  weddingName: "Sam and Alex",
  message: "Are you free?",
  threadUrl: "https://host.example/enquiries/enq_1",
  unclaimed: false,
} as const;
const emailOnly = {
  emailOnly: true,
  vendorName: "Bloom Co",
  weddingName: "Sam and Alex",
  message: "Are you free?",
  coupleEmail: "sam@couple.example",
} as const;

describe.each([
  ["a thread", thread],
  ["an email-only enquiry", emailOnly],
] as const)("enquiry-new details on %s", (_label, data) => {
  it("prints each detail under its label, after the message, in text and HTML", () => {
    const mail = renderTemplate("enquiry-new", {
      ...data,
      details: [
        { label: "Events", values: ["Ceremony on Sat, 6 Mar 2027", "Sun, 7 Mar 2027"] },
        { label: "Area", values: ["Bowral"] },
      ],
    });
    expect(mail.text).toContain(
      "Are you free?\n\nEvents: Ceremony on Sat, 6 Mar 2027; Sun, 7 Mar 2027\nArea: Bowral\n",
    );
    expect(mail.html.indexOf("Bowral")).toBeGreaterThan(mail.html.indexOf("Are you free?"));
    for (const words of ["Events", "Ceremony on Sat, 6 Mar 2027", "Sun, 7 Mar 2027", "Area"]) {
      expect(mail.html).toContain(words);
    }
  });

  it("escapes what the couple typed", () => {
    const mail = renderTemplate("enquiry-new", {
      ...data,
      details: [{ label: "Area", values: [`<img src=x onerror="a()"> & <b>`] }],
    });
    expect(mail.html).not.toContain("<img");
    expect(mail.html).not.toContain("<b>");
    expect(mail.html).toContain("&lt;img src=x");
    expect(mail.html).toContain("&amp; &lt;b&gt;");
  });

  it("is the same mail as before with no details", () => {
    const before = renderTemplate("enquiry-new", data);
    expect(renderTemplate("enquiry-new", { ...data, details: [] })).toEqual(before);
    expect(before.html).not.toContain("<ul");
  });
});
