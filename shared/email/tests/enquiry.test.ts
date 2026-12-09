import { describe, it, expect } from "vitest";

import { renderTemplate } from "../src/templates";

describe("enquiry email templates", () => {
  it("enquiry-new (claimed) omits the claim CTA and includes the message + thread url", () => {
    const r = renderTemplate("enquiry-new", {
      vendorName: "Bloom Co",
      weddingName: "Sam & Alex",
      message: "Are you free June 2027?",
      threadUrl: "https://host.example/enquiries/enq_1",
      unclaimed: false,
    });
    expect(r.subject).toContain("Sam & Alex");
    expect(r.text).toContain("Are you free June 2027?");
    expect(r.text).toContain("https://host.example/enquiries/enq_1");
    expect(r.text).not.toContain("Claim your listing");
  });

  it("enquiry-new (unclaimed) includes the claim CTA + claimUrl", () => {
    const r = renderTemplate("enquiry-new", {
      vendorName: "Bloom Co",
      weddingName: "Sam & Alex",
      message: "Hi",
      threadUrl: "https://host.example/enquiries/enq_1",
      unclaimed: true,
      claimUrl: "https://vendor.example/claim/tok_9",
    });
    expect(r.text).toContain("Claim your listing");
    expect(r.text).toContain("https://vendor.example/claim/tok_9");
  });

  it("enquiry-new (email only) carries the couple's name, address and message, and no thread link", () => {
    const r = renderTemplate("enquiry-new", {
      emailOnly: true,
      vendorName: "Bloom Co",
      weddingName: "Sam and Alex",
      message: "Are you free June 2027?",
      coupleEmail: "sam@couple.example",
    });
    expect(r.subject).toContain("Sam and Alex");
    for (const body of [r.text, r.html]) {
      expect(body).toContain("Sam and Alex");
      expect(body).toContain("sam@couple.example");
      expect(body).toContain("Are you free June 2027?");
      expect(body).toContain("Vendor Pro");
      expect(body).not.toContain("/enquiries/");
      expect(body).not.toContain("Claim your listing");
    }
  });

  it("enquiry-new (email only) escapes the couple's address and message in the HTML", () => {
    const r = renderTemplate("enquiry-new", {
      emailOnly: true,
      vendorName: "Bloom Co",
      weddingName: "Sam & Alex",
      message: "<b>hi</b>",
      coupleEmail: "a<b>@couple.example",
    });
    expect(r.html).not.toContain("<b>hi</b>");
    expect(r.html).not.toContain("a<b>@");
  });

  it("enquiry-new (email only, without the couple's address) names no address and asks the vendor to subscribe to reply in Cire", () => {
    const r = renderTemplate("enquiry-new", {
      emailOnly: true,
      vendorName: "Bloom Co",
      weddingName: "Sam and Alex",
      message: "Are you free June 2027?",
    });
    expect(r.subject).toContain("Sam and Alex");
    for (const body of [r.text, r.html]) {
      expect(body).toContain("Sam and Alex");
      expect(body).toContain("Are you free June 2027?");
      expect(body).toContain("does not include their contact details");
      expect(body).toContain("Subscribe to Cire Vendor Pro");
      expect(body).not.toContain("@");
      expect(body).not.toContain("Reply to them");
      expect(body).not.toContain("/enquiries/");
    }
  });

  it("enquiry-new (email only, without the couple's address) escapes every value in the HTML", () => {
    const r = renderTemplate("enquiry-new", {
      emailOnly: true,
      vendorName: "<i>Bloom</i>",
      weddingName: "<u>Sam</u>",
      message: "<b>hi</b>",
    });
    for (const raw of ["<i>Bloom</i>", "<u>Sam</u>", "<b>hi</b>"])
      expect(r.html).not.toContain(raw);
  });

  it("enquiry-quote formats the amount + optional note", () => {
    const r = renderTemplate("enquiry-quote", {
      vendorName: "Bloom Co",
      amountFormatted: "$1,200.00",
      note: "Includes delivery",
      threadUrl: "https://host.example/enquiries/enq_1",
    });
    expect(r.subject).toContain("quote");
    expect(r.text).toContain("$1,200.00");
    expect(r.text).toContain("Includes delivery");
  });

  it("escapes HTML in user-supplied fields", () => {
    const r = renderTemplate("enquiry-reply", {
      recipientName: "Bloom Co",
      senderName: "Sam & Alex",
      message: "<script>alert(1)</script>",
      threadUrl: "https://host.example/enquiries/enq_1",
    });
    expect(r.html).not.toContain("<script>alert(1)</script>");
    expect(r.html).toContain("&lt;script&gt;");
  });
});
