// @vitest-environment jsdom
import * as React from "react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { BookmarkTypes, ZBookmark } from "@karakeep/shared/types/bookmarks";
import type { ZPhysicalObject } from "@karakeep/shared/types/frames";

import { ObjectBlock } from "./ObjectBlock";

const server = vi.hoisted(() => ({
  get: vi.fn(),
  update: vi.fn(),
  toastError: vi.fn(),
}));

vi.mock("sonner", () => ({ toast: { error: server.toastError } }));
vi.mock("@/lib/i18n/client", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));
vi.mock("next/image", () => ({
  default: ({ src, alt }: { src: string; alt: string }) => (
    // oxlint-disable-next-line nextjs/no-img-element
    <img src={src} alt={alt} />
  ),
}));
vi.mock("@/lib/hooks/upload-file", () => ({
  default: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@karakeep/shared-react/hooks/assets", () => ({
  useAttachBookmarkAsset: () => ({ mutateAsync: vi.fn() }),
}));
vi.mock("@karakeep/shared-react/trpc", () => {
  const filter = (name: string) => () => ({ queryKey: [name] });
  const api = {
    frames: {
      pathFilter: filter("frames"),
      list: { pathFilter: filter("frames.list") },
      stats: { pathFilter: filter("frames.stats") },
      get: {
        queryKey: () => ["frames", "get"],
        queryOptions: (_input: unknown, opts: object) => ({
          queryKey: ["frames", "get"],
          queryFn: () => server.get(),
          ...opts,
        }),
      },
      update: {
        mutationOptions: (opts: object) => ({
          mutationFn: (input: unknown) => server.update(input),
          ...opts,
        }),
      },
    },
    notices: { pathFilter: filter("notices") },
  };
  return { useTRPC: () => api };
});

const state: ZPhysicalObject = {
  bookmarkId: "b1",
  status: "success",
  isPhysicalObject: false,
  isOverridden: false,
  imageAssetId: null,
  imageUrl: null,
  hasChosenImage: false,
  shopUrl: null,
  isShopUrlOverridden: false,
};

const bookmark = {
  id: "b1",
  content: { type: BookmarkTypes.LINK, url: "https://a.example" },
  assets: [],
} as unknown as ZBookmark;

function mount() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  return render(
    <QueryClientProvider client={client}>
      <ObjectBlock bookmark={bookmark} />
    </QueryClientProvider>,
  );
}

const theSwitch = () =>
  screen.getByRole("switch", { name: "object.physical_object" });
const isChecked = () => theSwitch().getAttribute("aria-checked") === "true";

beforeEach(() => {
  vi.resetAllMocks();
  // The components rely on the automatic JSX runtime, which vitest lacks here
  vi.stubGlobal("React", React);
  server.get.mockResolvedValue(state);
});
afterEach(cleanup);

describe("ObjectBlock", () => {
  it("is a single row while off", async () => {
    mount();
    await waitFor(() =>
      expect(theSwitch().hasAttribute("disabled")).toBe(false),
    );
    expect(isChecked()).toBe(false);
    expect(screen.queryByText("object.shop_url")).toBeNull();
  });

  it("switches at once and rolls back when the server refuses", async () => {
    let reject!: (e: Error) => void;
    server.update.mockReturnValue(
      new Promise((_resolve, r) => {
        reject = r;
      }),
    );
    mount();
    await waitFor(() =>
      expect(theSwitch().hasAttribute("disabled")).toBe(false),
    );

    fireEvent.click(theSwitch());
    await waitFor(() => expect(isChecked()).toBe(true));
    expect(screen.getByText("object.no_image")).toBeTruthy();

    reject(new Error("nope"));
    await waitFor(() => expect(isChecked()).toBe(false));
    expect(server.toastError).toHaveBeenCalledWith("object.toggle_failed");
  });

  it("saves a bare domain with https", async () => {
    server.get.mockResolvedValue({ ...state, isPhysicalObject: true });
    const saved = {
      ...state,
      isPhysicalObject: true,
      shopUrl: "https://shop.example",
      isShopUrlOverridden: true,
    };
    server.update.mockImplementation(async () => {
      server.get.mockResolvedValue(saved);
      return saved;
    });
    mount();
    fireEvent.click(
      await screen.findByRole("button", { name: "object.edit_shop_url" }),
    );
    const input = screen.getByLabelText("object.shop_url");
    fireEvent.change(input, { target: { value: "shop.example" } });
    fireEvent.submit(input.closest("form")!);

    const link = await screen.findByRole("link");
    expect(server.update).toHaveBeenCalledWith({
      bookmarkId: "b1",
      shopUrl: "https://shop.example",
    });
    expect(link.getAttribute("rel")).toBe("noopener noreferrer");
  });

  it("keeps keys in the field to itself and cancels on Escape", async () => {
    server.get.mockResolvedValue({ ...state, isPhysicalObject: true });
    const onWindowKey = vi.fn();
    window.addEventListener("keydown", onWindowKey);
    mount();
    fireEvent.click(
      await screen.findByRole("button", { name: "object.edit_shop_url" }),
    );
    const input = screen.getByLabelText("object.shop_url");
    expect(input.closest("[data-escape-local]")).toBeTruthy();
    fireEvent.keyDown(input, { key: "?" });
    fireEvent.keyDown(input, { key: "Escape" });
    window.removeEventListener("keydown", onWindowKey);

    expect(onWindowKey).not.toHaveBeenCalled();
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "object.edit_shop_url" }),
    );
    expect(server.update).not.toHaveBeenCalled();
  });
});
