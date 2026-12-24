import { cleanup, fireEvent, render, screen, waitFor } from "@tools/solid-testing";
import "@testing-library/jest-dom/vitest";
import { createSignal } from "solid-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import RegistryImageField from "../../src/components/RegistryImageField";
import { createLinkPreviews } from "../../src/lib/link-preview";

const authFetch = vi.fn();
const thumbFetch = vi.fn();
const THUMB_PATH = "/registry/link-preview/image";
vi.mock("@shared/rp-auth/solid", () => ({
  useAuth: () => ({
    authFetch: (url: unknown, init?: RequestInit) =>
      String(url).includes(THUMB_PATH) ? thumbFetch(url, init) : authFetch(url, init),
  }),
}));

const redirectToLogin = vi.fn();
vi.mock("../../src/lib/api", async () => {
  const actual = await vi.importActual<typeof import("../../src/lib/api")>("../../src/lib/api");
  return { ...actual, redirectToLogin: () => redirectToLogin() };
});

function res(status: number, body: unknown = {}) {
  return Promise.resolve({
    ok: status >= 200 && status < 300,
    status,
    json: () => Promise.resolve(body),
    blob: () => Promise.resolve(new Blob(["x"])),
  } as unknown as Response);
}

const linkPreviews = () =>
  createLinkPreviews((link) =>
    authFetch("/registry/link-preview", { method: "POST", body: JSON.stringify({ url: link }) }),
  );

function setup(initial: string | null = null) {
  const [key, setKey] = createSignal<string | null>(initial);
  render(() => (
    <RegistryImageField
      weddingId="wed_1"
      imageKey={key()}
      onChange={setKey}
      idPrefix="t"
      previews={linkPreviews()}
    />
  ));
  return { key };
}

async function findPictures(url = "https://shop.example/pan") {
  fireEvent.click(screen.getByRole("button", { name: "Use a shop link" }));
  fireEvent.input(screen.getByLabelText("Shop link"), { target: { value: url } });
  fireEvent.click(screen.getByRole("button", { name: "Find pictures" }));
}

function selectFile(file: File) {
  const input = screen.getByLabelText("Photo to upload") as HTMLInputElement;
  Object.defineProperty(input, "files", { value: [file], configurable: true });
  fireEvent.change(input);
}

const preview = (images: string[], over: Record<string, unknown> = {}) => ({
  title: "Big Shop — copper pan",
  siteName: "Big Shop",
  images,
  ...over,
});

afterEach(() => {
  cleanup();
});

beforeEach(() => {
  authFetch.mockReset();
  thumbFetch.mockReset();
  thumbFetch.mockImplementation(() => res(200));
  redirectToLogin.mockReset();
});

describe("RegistryImageField — the chooser", () => {
  it("opens one path at a time and says which is open", async () => {
    setup();
    expect(screen.queryByLabelText("Photo to upload")).toBeNull();
    expect(screen.queryByLabelText("Shop link")).toBeNull();

    const uploadTab = screen.getByRole("button", { name: "Upload a photo" });
    const linkTab = screen.getByRole("button", { name: "Use a shop link" });

    fireEvent.click(uploadTab);
    expect(screen.getByLabelText("Photo to upload")).toBeInTheDocument();
    expect(uploadTab).toHaveAttribute("aria-pressed", "true");
    expect(linkTab).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByLabelText("Shop link")).toBeNull();

    fireEvent.click(linkTab);
    expect(screen.getByLabelText("Shop link")).toBeInTheDocument();
    expect(linkTab).toHaveAttribute("aria-pressed", "true");
    expect(uploadTab).toHaveAttribute("aria-pressed", "false");
    expect(screen.queryByLabelText("Photo to upload")).toBeNull();
  });
});

describe("RegistryImageField — the upload path", () => {
  it("says a picture is being saved in a live region that is there before and after", async () => {
    let answer!: (r: unknown) => void;
    authFetch.mockImplementation(() => new Promise((resolve) => (answer = resolve)));
    setup();
    const region = screen.getByRole("status");
    expect(region).toBeEmptyDOMElement();

    fireEvent.click(screen.getByRole("button", { name: "Upload a photo" }));
    selectFile(new File(["x"], "pan.jpg", { type: "image/jpeg" }));

    await waitFor(() => expect(region).toHaveTextContent("Saving that picture…"));
    answer(await res(200, { imageKey: "assets/wed_1/registry-abc", imageUrl: "/x" }));
    await waitFor(() => expect(region).toBeEmptyDOMElement());
    expect(region).toBeInTheDocument();
  });

  it("posts the file and keeps the key the server answered with", async () => {
    authFetch.mockImplementation(() =>
      res(200, { imageKey: "assets/wed_1/registry-abc", imageUrl: "/x" }),
    );
    const { key } = setup();
    fireEvent.click(screen.getByRole("button", { name: "Upload a photo" }));
    selectFile(new File(["png-bytes"], "pan.png", { type: "image/png" }));

    await waitFor(() => expect(key()).toBe("assets/wed_1/registry-abc"));
    const [url, init] = authFetch.mock.calls[0]!;
    expect(String(url)).toContain("/api/organiser/weddings/wed_1/registry/image");
    expect(String(url)).not.toContain("from-url");
    expect(init.method).toBe("POST");
    expect(init.headers["Content-Type"]).toBe("image/png");
  });

  it("refuses an over-cap file without spending a request", async () => {
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Upload a photo" }));
    const big = new File([new Uint8Array(5 * 1024 * 1024 + 1)], "huge.png", { type: "image/png" });
    selectFile(big);

    expect(await screen.findByRole("alert")).toHaveTextContent(/over 5 MB/);
    expect(authFetch).not.toHaveBeenCalled();
  });

  it("says what is wrong when the server refuses the bytes", async () => {
    authFetch.mockImplementation(() => res(415, { error: "unsupported_image_type" }));
    setup();
    fireEvent.click(screen.getByRole("button", { name: "Upload a photo" }));
    selectFile(new File(["<html>"], "page.png", { type: "image/png" }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/JPEG, PNG or WebP/);
  });
});

describe("RegistryImageField — the link path", () => {
  it("shows the candidates as a radio group with names that tell them apart", async () => {
    authFetch.mockImplementation(() =>
      res(200, preview(["https://shop.example/a.jpg", "https://shop.example/b.jpg"])),
    );
    setup();
    await findPictures();

    const group = await screen.findByRole("radiogroup");
    expect(group).toBeInTheDocument();
    const radios = screen.getAllByRole("radio");
    expect(radios).toHaveLength(2);
    const names = radios.map((r) => r.getAttribute("aria-label"));
    expect(names).toEqual([
      "Picture 1 of 2 from Big Shop — copper pan",
      "Picture 2 of 2 from Big Shop — copper pan",
    ]);
    expect(new Set(names).size).toBe(2);
  });

  it("moves the selection with the arrow keys and keeps one tab stop", async () => {
    authFetch.mockImplementation(() =>
      res(
        200,
        preview([
          "https://shop.example/a.jpg",
          "https://shop.example/b.jpg",
          "https://shop.example/c.jpg",
        ]),
      ),
    );
    setup();
    await findPictures();

    const radios = await screen.findAllByRole("radio");
    expect(radios.filter((r) => r.getAttribute("tabindex") === "0")).toHaveLength(1);

    fireEvent.keyDown(radios[0]!, { key: "ArrowRight" });
    expect(radios[1]).toHaveAttribute("aria-checked", "true");
    expect(radios[0]).toHaveAttribute("aria-checked", "false");
    expect(radios.filter((r) => r.getAttribute("tabindex") === "0")).toHaveLength(1);

    fireEvent.keyDown(radios[1]!, { key: "ArrowLeft" });
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(radios[0]!, { key: "ArrowLeft" });
    expect(radios[2]).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(radios[2]!, { key: "Home" });
    expect(radios[0]).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(radios[0]!, { key: "End" });
    expect(radios[2]).toHaveAttribute("aria-checked", "true");
  });

  it("copies the chosen picture and answers with our key, not the shop's url", async () => {
    authFetch
      .mockImplementationOnce(() => res(200, preview(["https://shop.example/a.jpg"])))
      .mockImplementationOnce(() =>
        res(200, { imageKey: "assets/wed_1/registry-xyz", imageUrl: "/ours" }),
      );
    const { key } = setup();
    await findPictures();

    fireEvent.click(await screen.findByRole("radio"));
    fireEvent.click(screen.getByRole("button", { name: /Use this picture/ }));

    await waitFor(() => expect(key()).toBe("assets/wed_1/registry-xyz"));
    const [url, init] = authFetch.mock.calls[1]!;
    expect(String(url)).toContain("/registry/image/from-url");
    expect(JSON.parse(init.body)).toEqual({ url: "https://shop.example/a.jpg" });
  });

  it("says the page is being read while it is being read", async () => {
    let settle: ((r: unknown) => void) | null = null;
    authFetch.mockImplementation(
      () =>
        new Promise((resolve) => {
          settle = resolve;
        }),
    );
    setup();
    await findPictures();

    const region = await screen.findByText(/Looking for pictures/);
    expect(region).toHaveAttribute("role", "status");
    settle!(await res(200, preview(["https://shop.example/a.jpg"])));
    await waitFor(() => expect(region).toBeEmptyDOMElement());
    expect(region).toBeInTheDocument();
  });

  it("treats a page with no pictures as a normal answer and offers the upload path", async () => {
    authFetch.mockImplementation(() => res(422, { error: "no_images_found" }));
    setup();
    await findPictures();

    expect(await screen.findByText(/couldn't find a picture on that page/i)).toBeInTheDocument();
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Upload a photo" }));
    expect(screen.getByLabelText("Photo to upload")).toBeInTheDocument();
  });

  it.each([
    [400, { error: "blocked_url" }, /can't be opened from here/],
    [400, { error: "Missing or invalid fields" }, /full https:\/\/ address/],
    [402, { error: "payment_required", tier: "gold" }, /comes with Gold/],
    [415, { error: "unsupported_content_type" }, /isn't a web page we can read/],
    [429, { error: "Too many requests" }, /Wait a minute/],
    [502, { error: "preview_fetch_failed" }, /couldn't reach that page/],
  ])("maps a %i from the preview to something actionable", async (status, body, message) => {
    authFetch.mockImplementation(() => res(status, body));
    setup();
    await findPictures();

    expect(await screen.findByRole("alert")).toHaveTextContent(message);
  });

  it("maps a failed copy to its own message, separate from the preview's", async () => {
    authFetch
      .mockImplementationOnce(() => res(200, preview(["https://shop.example/a.jpg"])))
      .mockImplementationOnce(() => res(502, { error: "image_fetch_failed" }));
    setup();
    await findPictures();
    fireEvent.click(await screen.findByRole("radio"));
    fireEvent.click(screen.getByRole("button", { name: /Use this picture/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't download that picture/i);
  });

  it("says a picture's address can't be opened when the copy is refused", async () => {
    authFetch
      .mockImplementationOnce(() => res(200, preview(["https://shop.example/a.jpg"])))
      .mockImplementationOnce(() => res(400, { error: "blocked_url" }));
    setup();
    await findPictures();
    fireEvent.click(await screen.findByRole("radio"));
    fireEvent.click(screen.getByRole("button", { name: /Use this picture/ }));

    expect(await screen.findByRole("alert")).toHaveTextContent(/can't be opened from here/);
  });

  it("sends the organiser to sign in again on a 401 rather than showing a message", async () => {
    authFetch.mockImplementation(() => res(401, { error: "Unauthorized" }));
    setup();
    await findPictures();

    await waitFor(() => expect(redirectToLogin).toHaveBeenCalled());
    expect(screen.queryByRole("alert")).toBeNull();
  });
});

describe("RegistryImageField — a candidate is untrusted input", () => {
  it("never renders a non-https candidate as an image or a link", async () => {
    authFetch.mockImplementation(() =>
      res(
        200,
        preview([
          "javascript:alert(1)",
          "http://shop.example/plain.jpg",
          "data:image/png;base64,AAAA",
          "https://shop.example/ok.jpg",
        ]),
      ),
    );
    const { container } = render(() => (
      <RegistryImageField
        weddingId="wed_1"
        imageKey={null}
        onChange={() => {}}
        idPrefix="u"
        previews={linkPreviews()}
      />
    ));
    fireEvent.click(screen.getByRole("button", { name: "Use a shop link" }));
    fireEvent.input(screen.getByLabelText("Shop link"), {
      target: { value: "https://shop.example/pan" },
    });
    fireEvent.click(screen.getByRole("button", { name: "Find pictures" }));

    const radios = await screen.findAllByRole("radio");
    expect(radios).toHaveLength(1);
    await waitFor(() => expect(thumbFetch).toHaveBeenCalledTimes(1));
    expect(JSON.parse(thumbFetch.mock.calls[0]![1].body)).toEqual({
      url: "https://shop.example/ok.jpg",
    });
    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(1));
    const srcs = [...container.querySelectorAll("img")].map((img) => img.getAttribute("src"));
    expect(srcs.some((src) => src?.includes("shop.example"))).toBe(false);
    expect(container.querySelectorAll("a")).toHaveLength(0);
  });

  it("says the page had nothing when every candidate fails the scheme check", async () => {
    authFetch.mockImplementation(() =>
      res(200, preview(["javascript:alert(1)", "http://x/a.jpg"])),
    );
    setup();
    await findPictures();

    expect(await screen.findByText(/couldn't find a picture on that page/i)).toBeInTheDocument();
    expect(screen.queryByRole("radio")).toBeNull();
  });
});

describe("RegistryImageField — the candidates' pictures come from cire-api", () => {
  it("asks for each candidate's thumbnail and shows the object url, never the shop's", async () => {
    authFetch.mockImplementation(() =>
      res(200, preview(["https://shop.example/a.jpg", "https://shop.example/b.jpg?w=800&h=800"])),
    );
    const { container } = render(() => (
      <RegistryImageField
        weddingId="wed_1"
        imageKey={null}
        onChange={() => {}}
        idPrefix="v"
        previews={linkPreviews()}
      />
    ));
    await findPictures();

    await waitFor(() => expect(thumbFetch).toHaveBeenCalledTimes(2));
    for (const [url, init] of thumbFetch.mock.calls) {
      expect(String(url)).toContain("/api/organiser/weddings/wed_1/registry/link-preview/image");
      expect(init.method).toBe("POST");
      expect(init.headers.Accept).toBe("image/avif,image/webp,image/*");
    }
    expect(thumbFetch.mock.calls.map(([, init]) => JSON.parse(init.body).url)).toEqual([
      "https://shop.example/a.jpg",
      "https://shop.example/b.jpg?w=800&h=800",
    ]);
    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(2));
    for (const img of container.querySelectorAll("img")) {
      expect(img.getAttribute("src")).not.toContain("shop.example");
    }
  });

  it("labels a candidate whose thumbnail failed, and keeps it selectable", async () => {
    authFetch.mockImplementation(() => res(200, preview(["https://shop.example/a.jpg"])));
    thumbFetch.mockImplementation(() => res(502, { error: "thumbnail_failed" }));
    const { container } = render(() => (
      <RegistryImageField
        weddingId="wed_1"
        imageKey={null}
        onChange={() => {}}
        idPrefix="w"
        previews={linkPreviews()}
      />
    ));
    await findPictures();

    const radio = await screen.findByRole("radio");
    await waitFor(() => expect(radio).toHaveTextContent("Picture 1"));
    expect(container.querySelectorAll("img")).toHaveLength(0);
    expect(screen.queryByRole("alert")).toBeNull();
    fireEvent.click(radio);
    expect(radio).toHaveAttribute("aria-checked", "true");
  });
});

describe("RegistryImageField — candidate thumbnails are released", () => {
  it("revokes a thumbnail that lands after its preview was replaced, and never shows it", async () => {
    const created: string[] = [];
    const revoked: string[] = [];
    const create = vi.spyOn(URL, "createObjectURL").mockImplementation(() => {
      const next = `blob:t${created.length}`;
      created.push(next);
      return next;
    });
    const revoke = vi.spyOn(URL, "revokeObjectURL").mockImplementation((u) => {
      revoked.push(u);
    });
    let late: ((r: unknown) => void) | null = null;
    thumbFetch.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          late = resolve;
        }),
    );
    authFetch
      .mockImplementationOnce(() => res(200, preview(["https://shop.example/a.jpg"])))
      .mockImplementationOnce(() => res(200, preview(["https://shop.example/b.jpg"])));
    const { container } = render(() => (
      <RegistryImageField
        weddingId="wed_1"
        imageKey={null}
        onChange={() => {}}
        idPrefix="x"
        previews={linkPreviews()}
      />
    ));
    await findPictures();
    await waitFor(() => expect(late).not.toBeNull());

    fireEvent.click(screen.getByRole("button", { name: "Find pictures" }));
    await waitFor(() => expect(container.querySelectorAll("img")).toHaveLength(1));
    expect(container.querySelector("img")!.getAttribute("src")).toBe("blob:t0");

    expect((thumbFetch.mock.calls[0]![1] as RequestInit).signal!.aborted).toBe(true);
    late!(await res(200));
    await waitFor(() => expect(revoked).toContain("blob:t1"));
    expect(container.querySelector("img")!.getAttribute("src")).toBe("blob:t0");

    cleanup();
    expect(revoked).toContain("blob:t0");
    create.mockRestore();
    revoke.mockRestore();
  });

  it("treats a thumbnail that throws as a label, not an alert or a sign-in", async () => {
    authFetch.mockImplementation(() => res(200, preview(["https://shop.example/a.jpg"])));
    thumbFetch.mockImplementation(() => Promise.reject(new Error("expired")));
    setup();
    await findPictures();

    const radio = await screen.findByRole("radio");
    await waitFor(() => expect(radio).toHaveTextContent("Picture 1"));
    expect(screen.queryByRole("alert")).toBeNull();
    expect(redirectToLogin).not.toHaveBeenCalled();
  });
});

describe("RegistryImageField — an item that already has a picture", () => {
  it("reads the thumbnail through authFetch, because the serve route is gated", async () => {
    authFetch.mockImplementation(() => res(200, {}));
    setup("assets/wed_1/registry-abc");

    await waitFor(() => expect(authFetch).toHaveBeenCalled());
    const [url] = authFetch.mock.calls[0]!;
    expect(String(url)).toContain("/api/organiser/weddings/wed_1/registry/image/registry-abc");
    expect(String(url)).toContain("?variant=thumb");
  });

  it("drops the key when the picture is removed", async () => {
    authFetch.mockImplementation(() => res(200, {}));
    const { key } = setup("assets/wed_1/registry-abc");

    fireEvent.click(await screen.findByRole("button", { name: "Remove picture" }));
    expect(key()).toBeNull();
    expect(screen.queryByRole("button", { name: "Remove picture" })).toBeNull();
  });
});
