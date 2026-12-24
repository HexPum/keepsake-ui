import { useQuery } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

/**
 * The number of open notices. Mounted by several pieces of navigation at once:
 * they share one query, and the stale time keeps remounts from refetching.
 */
export function useNoticeCount() {
  const api = useTRPC();
  const { data, refetch } = useQuery(
    api.notices.count.queryOptions(undefined, { staleTime: 60_000 }),
  );
  return { count: data?.count ?? 0, refetch };
}
