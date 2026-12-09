import { describe, expect, it } from "vitest";

import { createApp } from "../src/app";

const app = createApp();

describe("pulse API app", () => {
  describe("GET /", () => {
    it("returns service identifier", async () => {
      const res = await app.handle(new Request("http://localhost/"));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; service: string };
      expect(body.status).toBe("ok");
      expect(body.service).toBe("pulse-api");
    });
  });

  describe("GET /health", () => {
    it("returns ok from the shared observability health route", async () => {
      const res = await app.handle(new Request("http://localhost/health"));
      expect(res.status).toBe(200);
      const body = (await res.json()) as { status: string; service: string };
      expect(body.status).toBe("ok");
      expect(body.service).toBe("pulse-api");
    });
  });

  it("emits x-request-id on every response (plugin mounted)", async () => {
    const res = await app.handle(new Request("http://localhost/health"));
    expect(res.headers.get("x-request-id")).toBeTruthy();
  });

  describe("OpenAPI docs gate", () => {
    it("mounts the document by default (local, tests, the generator)", async () => {
      const res = await app.handle(new Request("http://localhost/openapi/json"));
      expect(res.status).toBe(200);
    });

    it("withholds the document when includeOpenapi is false", async () => {
      const noDocs = createApp({ includeOpenapi: false });
      const res = await noDocs.handle(new Request("http://localhost/openapi/json"));
      expect(res.status).toBe(404);
    });

    it("withholds the Scalar UI too, not just the document", async () => {
      const noDocs = createApp({ includeOpenapi: false });
      const res = await noDocs.handle(new Request("http://localhost/openapi"));
      expect(res.status).toBe(404);
    });

    it("still serves the rest of the app with the docs off", async () => {
      const noDocs = createApp({ includeOpenapi: false });
      const res = await noDocs.handle(new Request("http://localhost/health"));
      expect(res.status).toBe(200);
    });
  });
});
