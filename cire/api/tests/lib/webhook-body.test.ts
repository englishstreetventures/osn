import { describe, it, expect } from "bun:test";

import { MAX_EVENT_BYTES, readBoundedText } from "../../src/lib/webhook-body";

function streamed(chunks: Uint8Array[]): Request {
  const body = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(chunk);
      controller.close();
    },
  });
  return new Request("http://localhost/hook", {
    method: "POST",
    body,
    duplex: "half",
  } as RequestInit & { duplex: "half" });
}

const utf8 = (s: string) => new TextEncoder().encode(s);

describe("readBoundedText", () => {
  it("returns an empty string when there is no body at all", async () => {
    const req = new Request("http://localhost/hook", { method: "POST" });
    expect(await readBoundedText(req, MAX_EVENT_BYTES)).toBe("");
  });

  it("gives up past the bound rather than buffering the whole body", async () => {
    const chunk = utf8("x".repeat(64));
    expect(await readBoundedText(streamed([chunk, chunk, chunk]), 100)).toBeNull();
  });

  it("bounds on BYTES, not UTF-16 code units", async () => {
    const body = utf8("日".repeat(10));
    expect(body.byteLength).toBe(30);
    expect(await readBoundedText(streamed([body]), 20)).toBeNull();
    expect(await readBoundedText(streamed([body]), 40)).toBe("日".repeat(10));
  });

  it("decodes a character split across two chunks as one character", async () => {
    const bytes = utf8("é");
    expect(bytes.byteLength).toBe(2);
    const text = await readBoundedText(
      streamed([bytes.slice(0, 1), bytes.slice(1)]),
      MAX_EVENT_BYTES,
    );
    expect(text).toBe("é");
    expect(text).not.toContain("�");
  });

  it("admits a body exactly on the bound and refuses one byte past it", async () => {
    expect(await readBoundedText(streamed([utf8("abcd")]), 4)).toBe("abcd");
    expect(await readBoundedText(streamed([utf8("abcde")]), 4)).toBeNull();
  });
});
