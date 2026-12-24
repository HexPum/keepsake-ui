import type { QueryClient } from "@tanstack/react-query";

import type { useTRPC } from "../trpc";
import { scheduleInvalidateQueries } from "./query-invalidation";

/**
 * Frames and the Notification Inbox are both derived from Files, so anything
 * that creates, changes or removes a File can change what they show.
 */
export function invalidateFramesQueries(
  queryClient: QueryClient,
  api: ReturnType<typeof useTRPC>,
) {
  scheduleInvalidateQueries(queryClient, api.frames.pathFilter());
  scheduleInvalidateQueries(queryClient, api.notices.pathFilter());
}
