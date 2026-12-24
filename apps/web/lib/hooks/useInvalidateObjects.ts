import { useCallback } from "react";
import { useQueryClient } from "@tanstack/react-query";

import { useTRPC } from "@karakeep/shared-react/trpc";

/** Refreshes everything that shows Physical Objects or their notices. */
export function useInvalidateObjects() {
  const api = useTRPC();
  const queryClient = useQueryClient();
  return useCallback(() => {
    void queryClient.invalidateQueries(api.frames.pathFilter());
    void queryClient.invalidateQueries(api.notices.pathFilter());
  }, [api, queryClient]);
}
