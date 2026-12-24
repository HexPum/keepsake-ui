// @vitest-environment jsdom
import * as React from "react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
} from "@testing-library/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { ZFrame, ZGetFramesResponse } from "@karakeep/shared/types/frames";

import { FramesView } from "./FramesView";
import { FRAMES_POLL_INTERVAL_MS } from "./framesLogic";

const state = vi.hoisted(() => ({
  inView: false,
  enableObjectDetection: true,
  stats: vi.fn(),
  list: vi.fn(),
  scan: vi.fn(),
}));

vi.mock("@/lib/clientConfig", () => ({
  useClientConfig: () => ({
    inference: { enableObjectDetection: state.enableObjectDetection },
  }),
}));

vi.mock("@/lib/i18n/client", () => ({
  useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock("react-intersection-observer", () => ({
  useInView: () => ({ ref: () => undefined, inView: state.inView }),
}));

vi.mock("next/link", () => ({
  default: ({
    href,
    children,
    scroll: _scroll,
    prefetch: _prefetch,
    ...props
  }: React.ComponentProps<"a"> & {
    href: string;
    scroll?: boolean;
    prefetch?: boolean;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock("@karakeep/shared-react/trpc", () => {
  const api = {
    frames: {
      pathFilter: () => ({ queryKey: ["frames"] }),
      stats: {
        queryOptions: (_input: unknown, opts: object) => ({
          queryKey: ["frames", "stats"],
          queryFn: () => state.stats(),
          ...opts,
        }),
      },
      list: {
        infiniteQueryOptions: (
          _input: unknown,
          {
            initialCursor,
            ...opts
          }: { initialCursor: unknown } & Record<string, unknown>,
        ) => ({
          queryKey: ["frames", "list"],
          queryFn: ({ pageParam }: { pageParam: unknown }) =>
            state.list(pageParam),
          initialPageParam: initialCursor,
          ...opts,
        }),
      },
      scanLibrary: {
        mutationOptions: (opts: object) => ({
          mutationFn: () => state.scan(),
          ...opts,
        }),
      },
    },
    notices: { pathFilter: () => ({ queryKey: ["notices"] }) },
  };
  return { useTRPC: () => api };
});

const frame = (id: string, title: string | null = id): ZFrame => ({
  bookmarkId: id,
  title,
  createdAt: new Date(0),
  imageAssetId: `asset-${id}`,
  imageUrl: null,
});

const page = (
  frames: ZFrame[],
  nextId: string | null = null,
): ZGetFramesResponse => ({
  frames,
  nextCursor: nextId ? { id: nextId, createdAt: new Date(0) } : null,
});

const stats = (overrides = {}) => ({
  frames: 0,
  total: 0,
  unscanned: 0,
  pending: 0,
  ...overrides,
});

// Lets queries settle under fake timers
const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

async function renderView() {
  const client = new QueryClient({
    defaultOptions: { queries: { retry: false } },
  });
  const result = render(
    <QueryClientProvider client={client}>
      <FramesView />
    </QueryClientProvider>,
  );
  await tick();
  await tick();
  return result;
}

const failImageOf = (name: string) =>
  fireEvent.error(
    screen.getByRole("link", { name }).querySelector("img") as Element,
  );

beforeEach(() => {
  vi.useFakeTimers();
  state.inView = false;
  state.enableObjectDetection = true;
  state.stats.mockReset().mockResolvedValue(stats());
  state.list.mockReset().mockResolvedValue(page([]));
  state.scan.mockReset().mockResolvedValue({ enqueued: 1 });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("FramesView", () => {
  it("names each tile after its File and shows no text on it", async () => {
    state.list.mockResolvedValue(page([frame("a", "Cap"), frame("b", null)]));
    await renderView();

    const link = screen.getByRole("link", { name: "Cap" });
    expect(link.getAttribute("href")).toBe("/dashboard/preview/a");
    expect(link.textContent).toBe("");
    expect(screen.getByRole("link", { name: "frames.untitled" })).toBeTruthy();
  });

  it("removes a tile whose image fails to load", async () => {
    state.list.mockResolvedValue(page([frame("a"), frame("b")]));
    await renderView();

    failImageOf("a");

    expect(screen.queryByRole("link", { name: "a" })).toBeNull();
    expect(screen.getByRole("link", { name: "b" })).toBeTruthy();
  });

  it("moves on to the next page when a whole page of images fails", async () => {
    state.list.mockImplementation(async (cursor) =>
      cursor ? page([frame("b")]) : page([frame("a")], "b"),
    );
    const view = await renderView();
    failImageOf("a");
    expect(screen.queryByText("frames.empty_title")).toBeNull();

    state.inView = true;
    view.rerender(
      <QueryClientProvider client={new QueryClient()}>
        <FramesView />
      </QueryClientProvider>,
    );
    await tick();
    await tick();

    expect(screen.getByRole("link", { name: "b" })).toBeTruthy();
  });

  it("does not retry a failed next page by itself", async () => {
    state.inView = true;
    state.list.mockImplementation(async (cursor) => {
      if (cursor) {
        throw new Error("boom");
      }
      return page([frame("a")], "b");
    });
    await renderView();
    await tick(1000);

    expect(state.list).toHaveBeenCalledTimes(2);
    expect(screen.getByRole("alert").textContent).not.toContain("boom");
  });

  it("offers a retry when loading fails", async () => {
    state.list.mockRejectedValueOnce(new Error("boom"));
    await renderView();
    state.list.mockResolvedValue(page([frame("a")]));

    fireEvent.click(screen.getByRole("button", { name: "frames.retry" }));
    await tick();

    expect(screen.getByRole("link", { name: "a" })).toBeTruthy();
  });

  it("polls while Files are pending and stops afterwards", async () => {
    state.stats
      .mockResolvedValueOnce(stats({ pending: 1 }))
      .mockResolvedValue(stats({ frames: 1 }));
    await renderView();
    state.list.mockResolvedValue(page([frame("a")]));

    await tick(FRAMES_POLL_INTERVAL_MS);
    // Stats land, the grid is refetched once more, then it renders
    await tick(1);
    await tick(1);
    await tick(1);
    expect(screen.getByRole("link", { name: "a" })).toBeTruthy();

    const calls = [state.stats.mock.calls.length, state.list.mock.calls.length];
    await tick(FRAMES_POLL_INTERVAL_MS * 3);
    expect([
      state.stats.mock.calls.length,
      state.list.mock.calls.length,
    ]).toEqual(calls);
  });

  it("starts only one scan for a double click", async () => {
    state.stats.mockResolvedValue(stats({ unscanned: 2 }));
    state.scan.mockReturnValue(new Promise(() => undefined));
    await renderView();

    const button = screen.getByRole("button", { name: "frames.scan_library" });
    act(() => {
      button.click();
      button.click();
    });
    await tick();

    expect(state.scan).toHaveBeenCalledTimes(1);
  });

  it("explains a refused scan without showing the server's error", async () => {
    state.scan.mockRejectedValue(
      Object.assign(new Error("raw server text"), {
        data: { code: "PRECONDITION_FAILED" },
      }),
    );
    await renderView();

    fireEvent.click(
      screen.getByRole("button", { name: "frames.scan_library" }),
    );
    await tick();

    expect(screen.getByText("frames.scan_unavailable")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
    expect(screen.queryByText(/raw server text/)).toBeNull();
  });

  it("offers no scan when object detection is off", async () => {
    state.enableObjectDetection = false;
    state.stats.mockResolvedValue(stats({ unscanned: 2 }));
    await renderView();

    expect(screen.getByText("frames.scan_unavailable")).toBeTruthy();
    expect(screen.queryByRole("button")).toBeNull();
  });
});
