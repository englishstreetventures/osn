import { describe, it, expect, afterEach } from "bun:test";

import { Temporal } from "@shared/temporal";
import { isoToEpochMilliseconds } from "@shared/temporal/iso";
import { Effect, Exit } from "effect";

import { httpDate } from "../../src/lib/http-date";
import { CIRE_METRICS } from "../../src/metrics";
import type { StoredAsset } from "../../src/services/invite-assets";
import { AssetsR2Service, createAssetsStub } from "../../src/services/invite-assets";
import {
  buildTransformCacheKey,
  DEFAULT_VARIANT,
  IMAGE_VARIANTS,
  imageCacheControl,
  negotiateFormat,
  resolveVariant,
  REVOCABLE_MAX_AGE_S,
  serveTransformedImage,
  transformAsset,
  VARIANT_BLUR,
  type ImageClientLifetime,
  type ImagesBindingLike,
  type ImageTransformHandle,
  type OutputFormat,
} from "../../src/services/invite-image-transform";
import { captureLogs } from "../test-helpers/capture-logs";
import { counterValue } from "../test-helpers/metrics-harness";

describe("resolveVariant", () => {
  it("returns a known variant verbatim", () => {
    expect(resolveVariant("thumb")).toBe("thumb");
    expect(resolveVariant("card")).toBe("card");
    expect(resolveVariant("hero")).toBe("hero");
  });

  it("collapses missing/unknown values to the default (bounds cardinality)", () => {
    expect(resolveVariant(null)).toBe(DEFAULT_VARIANT);
    expect(resolveVariant(undefined)).toBe(DEFAULT_VARIANT);
    expect(resolveVariant("")).toBe(DEFAULT_VARIANT);
    expect(resolveVariant("999")).toBe(DEFAULT_VARIANT);
    expect(resolveVariant("../../etc/passwd")).toBe(DEFAULT_VARIANT);
  });

  it("collapses Object.prototype names to the default", () => {
    for (const name of ["toString", "valueOf", "constructor", "__proto__", "hasOwnProperty"]) {
      expect(resolveVariant(name)).toBe(DEFAULT_VARIANT);
    }
  });

  it("accepts the blurred hero-bg variant but keeps the allowlist bounded", () => {
    expect(resolveVariant("hero-bg")).toBe("hero-bg");
    expect(Object.keys(IMAGE_VARIANTS).toSorted()).toEqual(["card", "hero", "hero-bg", "thumb"]);
    expect(resolveVariant("hero-bg-50")).toBe(DEFAULT_VARIANT);
    expect(resolveVariant("blur")).toBe(DEFAULT_VARIANT);
  });
});

describe("negotiateFormat", () => {
  it("prefers AVIF, then WebP, then JPEG by Accept", () => {
    expect(negotiateFormat("image/avif,image/webp,*/*")).toBe("image/avif");
    expect(negotiateFormat("image/webp,*/*")).toBe("image/webp");
    expect(negotiateFormat("image/png,*/*")).toBe("image/jpeg");
  });

  it("falls back to JPEG when Accept is missing", () => {
    expect(negotiateFormat(null)).toBe("image/jpeg");
    expect(negotiateFormat(undefined)).toBe("image/jpeg");
    expect(negotiateFormat("")).toBe("image/jpeg");
  });
});

describe("buildTransformCacheKey", () => {
  it("bakes slug, slot, variant and format into a stable GET key", () => {
    const req = buildTransformCacheKey({
      slug: "cire-wedding",
      slot: "hero",
      variant: "hero",
      format: "image/avif",
    });
    expect(req.method).toBe("GET");
    const url = new URL(req.url);
    expect(url.pathname).toBe("/cire-wedding/hero");
    expect(url.searchParams.get("variant")).toBe("hero");
    expect(url.searchParams.get("format")).toBe("avif");
  });

  it("is identical for identical inputs (cache hits land)", () => {
    const a = buildTransformCacheKey({
      slug: "s",
      slot: "hero",
      variant: "card",
      format: "image/webp",
    });
    const b = buildTransformCacheKey({
      slug: "s",
      slot: "hero",
      variant: "card",
      format: "image/webp",
    });
    expect(a.url).toBe(b.url);
  });

  it("differs by version so a re-upload (bumped updatedAt) mints a fresh entry", () => {
    const base = { slug: "s", slot: "hero", variant: "card", format: "image/jpeg" } as const;
    const v1 = buildTransformCacheKey({ ...base, version: "1718000000000" });
    const v2 = buildTransformCacheKey({ ...base, version: "1718999999999" });
    expect(v1.url).not.toBe(v2.url);
    expect(new URL(v1.url).searchParams.get("v")).toBe("1718000000000");
    expect(new URL(v2.url).searchParams.get("v")).toBe("1718999999999");
  });

  it("folds the per-wedding blur into the key so two blurs are cached apart", () => {
    const base = { slug: "s", slot: "hero", variant: "hero-bg", format: "image/webp" } as const;
    const b28 = buildTransformCacheKey({ ...base, blur: 28 });
    const b5 = buildTransformCacheKey({ ...base, blur: 5 });
    expect(b28.url).not.toBe(b5.url);
    expect(new URL(b28.url).searchParams.get("blur")).toBe("28");
    expect(new URL(b5.url).searchParams.get("blur")).toBe("5");
    const b0 = buildTransformCacheKey({ ...base, blur: 0 });
    expect(new URL(b0.url).searchParams.get("blur")).toBe("0");
    const none = buildTransformCacheKey({
      slug: "s",
      slot: "hero",
      variant: "card",
      format: "image/webp",
    });
    expect(new URL(none.url).searchParams.get("blur")).toBeNull();
  });
});

const ORIGINAL: StoredAsset = {
  bytes: new Uint8Array([1, 2, 3, 4]).buffer,
  contentType: "image/png",
};

function createImagesStub(opts?: { throwOn?: "input" | "output" }): ImagesBindingLike & {
  calls: { width?: number; blur?: number; format?: OutputFormat }[];
} {
  const calls: { width?: number; blur?: number; format?: OutputFormat }[] = [];
  return {
    calls,
    input(_stream) {
      if (opts?.throwOn === "input") throw new Error("input boom");
      const handle: ImageTransformHandle = {
        transform(t) {
          calls.push({ width: t.width, blur: t.blur });
          return handle;
        },
        output(o) {
          if (opts?.throwOn === "output") return Promise.reject(new Error("output boom"));
          if (calls.length > 0) calls[calls.length - 1]!.format = o.format;
          return Promise.resolve({
            response: () =>
              new Response(new Uint8Array([9, 9, 9]), { headers: { "Content-Type": o.format } }),
            contentType: () => o.format,
          });
        },
      };
      return handle;
    },
  };
}

describe("transformAsset", () => {
  it("runs the original through the binding at the variant width + format (no blur for sharp variants)", async () => {
    const images = createImagesStub();
    const out = await Effect.runPromise(transformAsset(images, ORIGINAL, "hero", "image/avif"));
    expect(images.calls).toEqual([
      { width: IMAGE_VARIANTS.hero, blur: undefined, format: "image/avif" },
    ]);
    expect(images.calls[0]!.blur).toBeUndefined();
    expect(out.contentType).toBe("image/avif");
    expect(new Uint8Array(out.bytes)).toEqual(new Uint8Array([9, 9, 9]));
  });

  it("applies the server-side blur for the hero-bg backdrop variant", async () => {
    const images = createImagesStub();
    await Effect.runPromise(transformAsset(images, ORIGINAL, "hero-bg", "image/webp"));
    expect(images.calls).toEqual([
      { width: IMAGE_VARIANTS["hero-bg"], blur: VARIANT_BLUR["hero-bg"], format: "image/webp" },
    ]);
    expect(images.calls[0]!.blur).toBe(VARIANT_BLUR["hero-bg"]);
    expect(images.calls[0]!.blur).toBeGreaterThan(0);
  });

  it("honours the per-wedding blur override on the hero-bg variant, incl. an explicit 0", async () => {
    const override = createImagesStub();
    await Effect.runPromise(transformAsset(override, ORIGINAL, "hero-bg", "image/webp", 7));
    expect(override.calls[0]!.blur).toBe(7);

    const sharp = createImagesStub();
    await Effect.runPromise(transformAsset(sharp, ORIGINAL, "hero-bg", "image/webp", 0));
    expect(sharp.calls[0]!.blur).toBeUndefined();
  });

  it("ignores a blur override on a sharp variant (stays un-blurred)", async () => {
    const images = createImagesStub();
    await Effect.runPromise(transformAsset(images, ORIGINAL, "hero", "image/webp", 30));
    expect(images.calls[0]!.blur).toBeUndefined();
  });

  it("leaves an animated picture animated unless a still one is asked for", async () => {
    const asked: unknown[] = [];
    const handle: ImageTransformHandle = {
      transform: () => handle,
      output: (options) => {
        asked.push(options);
        return Promise.resolve({
          response: () => new Response("made"),
          contentType: () => options.format,
        });
      },
    };
    const images = { input: () => handle };
    await Effect.runPromise(transformAsset(images, ORIGINAL, "card", "image/webp"));
    expect(asked).toEqual([{ format: "image/webp", quality: 82 }]);
  });

  it("fails with ImageTransformError when the binding throws at input", async () => {
    const images = createImagesStub({ throwOn: "input" });
    const exit = await Effect.runPromiseExit(
      transformAsset(images, ORIGINAL, "card", "image/webp"),
    );
    expect(Exit.isFailure(exit)).toBe(true);
  });

  it("fails with ImageTransformError when output rejects", async () => {
    const images = createImagesStub({ throwOn: "output" });
    const exit = await Effect.runPromiseExit(
      transformAsset(images, ORIGINAL, "card", "image/webp"),
    );
    expect(Exit.isFailure(exit)).toBe(true);
  });
});

describe("imageCacheControl", () => {
  it("gives a revocable image an hour and drops `immutable`", () => {
    expect(REVOCABLE_MAX_AGE_S).toBe(3600);
    expect(imageCacheControl("public", "revocable")).toBe("public, max-age=3600");
    expect(imageCacheControl("private", "revocable")).toBe("private, max-age=3600");
  });
});

describe("serveTransformedImage — what the cache is handed vs what the client gets", () => {
  const KEY = "assets/wed_1/registry-abc";

  function createCacheStub(opts: { storedFor?: number } = {}) {
    const puts: Response[] = [];
    let stored: Response | null = null;
    function aged(res: Response): Response {
      if (opts.storedFor === undefined) return res;
      const headers = new Headers(res.headers);
      headers.set("Age", String(opts.storedFor));
      headers.set("Date", httpDate(Temporal.Now.instant().subtract({ seconds: opts.storedFor })));
      return new Response(res.body, { status: res.status, headers });
    }
    return {
      puts,
      binding: {
        default: {
          match: (_key: Request) => Promise.resolve(stored ? aged(stored.clone()) : undefined),
          put: (_key: Request, res: Response) => {
            puts.push(res.clone());
            stored = res;
            return Promise.resolve();
          },
        },
      },
    };
  }

  afterEach(() => {
    delete (globalThis as { caches?: unknown }).caches;
  });

  async function serve(visibility: "public" | "private", lifetime?: ImageClientLifetime) {
    const assets = createAssetsStub();
    await assets.put(KEY, new Uint8Array([1, 2, 3]).buffer, {
      httpMetadata: { contentType: "image/png" },
    });
    return Effect.runPromise(
      serveTransformedImage({
        request: new Request("https://api.example/organiser/registry/image/registry-abc"),
        key: KEY,
        version: "1718000000",
        cacheSlot: "registry:wed_1",
        logSlot: "registry",
        variant: "thumb",
        format: "image/jpeg",
        visibility,
        lifetime,
      }).pipe(Effect.provideService(AssetsR2Service, assets)),
    );
  }

  it("stores a public copy of a private image while telling the client `private`", async () => {
    const cache = createCacheStub();
    (globalThis as { caches?: unknown }).caches = cache.binding;

    const res = await serve("private");
    expect(res.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(cache.puts).toHaveLength(1);
    expect(cache.puts[0]!.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  it("leaves a public image saying `public` on both copies", async () => {
    const cache = createCacheStub();
    (globalThis as { caches?: unknown }).caches = cache.binding;

    const res = await serve("public");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(cache.puts[0]!.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  it("re-stamps a public HIT with the same year the miss carried", async () => {
    const cache = createCacheStub();
    (globalThis as { caches?: unknown }).caches = cache.binding;

    await serve("public");
    const hit = await serve("public");
    expect(hit.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
    expect(cache.puts).toHaveLength(1);
  });

  it("tells the client an hour for a revocable image, and still stores a year", async () => {
    const cache = createCacheStub();
    (globalThis as { caches?: unknown }).caches = cache.binding;

    const res = await serve("public", "revocable");
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(cache.puts[0]!.headers.get("Cache-Control")).toBe("public, max-age=31536000, immutable");
  });

  it("re-stamps a revocable HIT with the hour, not the stored year", async () => {
    const cache = createCacheStub();
    (globalThis as { caches?: unknown }).caches = cache.binding;

    await serve("public", "revocable");
    const hit = await serve("public", "revocable");
    expect(hit.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(cache.puts).toHaveLength(1);
  });

  it("hands a hit to the client as fresh, whatever age the stored copy has", async () => {
    const cache = createCacheStub({ storedFor: 7200 });
    (globalThis as { caches?: unknown }).caches = cache.binding;

    await serve("public", "revocable");
    const before = Temporal.Now.instant().epochMilliseconds;
    const hit = await serve("public", "revocable");
    expect(hit.headers.get("Age")).toBeNull();
    const date = isoToEpochMilliseconds(hit.headers.get("Date") ?? "");
    expect(date).toBeGreaterThanOrEqual(before - 1000);
    expect(date).toBeLessThanOrEqual(Temporal.Now.instant().epochMilliseconds);
  });

  it("re-stamps a cache HIT with the slot's real visibility", async () => {
    const cache = createCacheStub();
    (globalThis as { caches?: unknown }).caches = cache.binding;

    await serve("private");
    const hit = await serve("private");
    expect(hit.headers.get("Cache-Control")).toBe("private, max-age=31536000, immutable");
    expect(cache.puts).toHaveLength(1);
  });

  it("serves the image even when the cache refuses the put", async () => {
    (globalThis as { caches?: unknown }).caches = {
      default: {
        match: () => Promise.resolve(undefined),
        put: () => Promise.reject(new Error("Cache put: Response body is unbuffered")),
      },
    };
    const res = await serve("private");
    expect(res.status).toBe(200);
  });

  it("logs the slot kind, never the wedding slug, when the transform and the put both fail", async () => {
    (globalThis as { caches?: unknown }).caches = {
      default: {
        match: () => Promise.resolve(undefined),
        put: () => Promise.reject(new Error("Cache put: refused anna-and-ben")),
      },
    };
    const assets = createAssetsStub();
    await assets.put(KEY, new Uint8Array([1, 2, 3]).buffer, {
      httpMetadata: { contentType: "image/png" },
    });
    const logs = await captureLogs(() =>
      Effect.runPromise(
        serveTransformedImage({
          request: new Request("https://api.example/invite/anna-and-ben/image/story"),
          key: KEY,
          version: "1718000000",
          cacheSlot: "anna-and-ben:story",
          logSlot: "story",
          variant: "thumb",
          format: "image/webp",
          images: createImagesStub({ throwOn: "output" }),
        }).pipe(Effect.provideService(AssetsR2Service, assets)),
      ),
    );

    expect(logs).toContain("invite image transform failed; serving original");
    expect(logs).toContain("image cache put failed");
    expect(logs.match(/"?slot"?[:=] ?"?story/g)?.length ?? 0).toBe(2);
    expect(logs).not.toContain("anna-and-ben");
    expect(logs).not.toContain("Cache put: refused");
  });
});

describe("serveTransformedImage — revalidating a revocable image", () => {
  const KEY = "assets/wed_1/registry-abc";
  const VERSION = "5f3a9c1e";
  const TAG = `W/"${VERSION}-thumb-jpeg"`;

  afterEach(() => {
    delete (globalThis as { caches?: unknown }).caches;
  });

  const notModified = () =>
    counterValue(CIRE_METRICS.imageTransform, {
      result: "not_modified",
      variant: "thumb",
      format: "image/jpeg",
    });

  function harness(stored: Response | null = null) {
    const assets = createAssetsStub();
    const spent = { r2: 0, match: 0, transforms: 0 };
    const get = assets.get.bind(assets);
    assets.get = (key: string) => {
      spent.r2 += 1;
      return get(key);
    };
    (globalThis as { caches?: unknown }).caches = {
      default: {
        match: () => {
          spent.match += 1;
          return Promise.resolve(stored?.clone());
        },
        put: (_key: Request, res: Response) => {
          stored = res;
          return Promise.resolve();
        },
      },
    };
    const images: ImagesBindingLike = {
      input() {
        const handle: ImageTransformHandle = {
          transform: () => handle,
          output: ({ format }) => {
            spent.transforms += 1;
            return Promise.resolve({
              response: () =>
                new Response(new Uint8Array([9, 9]), { headers: { "Content-Type": format } }),
              contentType: () => format,
            });
          },
        };
        return handle;
      },
    };
    return { assets, spent, images };
  }

  async function serve(
    h: ReturnType<typeof harness>,
    opts: {
      ifNoneMatch?: string;
      lifetime?: ImageClientLifetime;
      withImages?: boolean;
    } = {},
  ) {
    await h.assets.put(KEY, new Uint8Array([1, 2, 3]).buffer, {
      httpMetadata: { contentType: "image/png" },
    });
    const headers = new Headers();
    if (opts.ifNoneMatch !== undefined) headers.set("If-None-Match", opts.ifNoneMatch);
    return Effect.runPromise(
      serveTransformedImage({
        request: new Request("https://api.example/api/invite/s/registry/image/registry-abc", {
          headers,
        }),
        key: KEY,
        version: VERSION,
        cacheSlot: "s:registry:registry-abc",
        logSlot: "registry",
        variant: "thumb",
        format: "image/jpeg",
        visibility: "public",
        lifetime: opts.lifetime ?? "revocable",
        images: opts.withImages === false ? undefined : h.images,
      }).pipe(Effect.provideService(AssetsR2Service, h.assets)),
    );
  }

  it("names what it served with a weak tag, on the miss, the hit and the original path", async () => {
    const h = harness();
    const miss = await serve(h);
    expect(miss.headers.get("ETag")).toBe(TAG);
    const hit = await serve(h);
    expect(h.spent.transforms).toBe(1);
    expect(hit.headers.get("ETag")).toBe(TAG);

    const original = await serve(harness(), { withImages: false });
    expect(original.headers.get("ETag")).toBe(TAG);
  });

  it("tags a Worker-cache hit stored before tags existed, and untags an immutable one", async () => {
    const untagged = new Response(new Uint8Array([7]), {
      headers: { "Content-Type": "image/jpeg", "Cache-Control": "public, max-age=31536000" },
    });
    const h = harness(untagged);
    const hit = await serve(h);
    expect(hit.headers.get("ETag")).toBe(TAG);
    expect(h.spent.transforms).toBe(0);
    expect(h.spent.r2).toBe(0);

    const tagged = new Response(new Uint8Array([7]), {
      headers: { "Content-Type": "image/jpeg", ETag: TAG },
    });
    const immutable = await serve(harness(tagged), { lifetime: "immutable" });
    expect(immutable.headers.get("ETag")).toBeNull();
  });

  it("answers a matching If-None-Match with 304 and spends nothing else", async () => {
    const h = harness();
    const before = await notModified();
    const res = await serve(h, { ifNoneMatch: TAG });
    expect(await notModified()).toBe(before + 1);
    expect(res.status).toBe(304);
    expect(await res.arrayBuffer()).toHaveProperty("byteLength", 0);
    expect(res.headers.get("ETag")).toBe(TAG);
    expect(res.headers.get("Cache-Control")).toBe("public, max-age=3600");
    expect(res.headers.get("Vary")).toBe("Accept, Origin");
    expect(h.spent).toEqual({ r2: 0, match: 0, transforms: 0 });
  });

  it("matches the tag inside a list, and whichever way the weak marker is spelt", async () => {
    for (const header of [
      `"other", ${TAG}`,
      `${TAG},"other"`,
      `"${VERSION}-thumb-jpeg"`,
      `  ${TAG}  `,
    ]) {
      expect((await serve(harness(), { ifNoneMatch: header })).status).toBe(304);
    }
  });

  it("answers in full when the tag held is another one", async () => {
    for (const header of [
      `W/"${VERSION}-card-jpeg"`,
      `W/"${VERSION}-thumb-webp"`,
      `W/"00000000-thumb-jpeg"`,
      "*",
      "",
    ]) {
      const h = harness();
      const before = await notModified();
      const res = await serve(h, { ifNoneMatch: header });
      expect(res.status).toBe(200);
      expect(res.headers.get("ETag")).toBe(TAG);
      expect(await notModified()).toBe(before);
    }
  });

  it("leaves every immutable image as it was: no tag, and no 304", async () => {
    const h = harness();
    const res = await serve(h, { lifetime: "immutable", ifNoneMatch: TAG });
    expect(res.status).toBe(200);
    expect(res.headers.get("ETag")).toBeNull();
    const hit = await serve(h, { lifetime: "immutable" });
    expect(hit.headers.get("ETag")).toBeNull();
  });
});
