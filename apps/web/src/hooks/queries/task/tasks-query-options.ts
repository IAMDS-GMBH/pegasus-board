import { type QueryClient, queryOptions } from "@tanstack/react-query";
import getTasks from "@/fetchers/task/get-tasks";
import { markBoardCacheChanged } from "@/lib/board-cache-version";
import { getBoardServerFilters } from "@/lib/board-server-filters";
import { setBoardProgress } from "./board-progress";
import { shareBoardTasks } from "./share-board-tasks";

export function tasksQueryOptions(queryClient: QueryClient, projectId: string) {
  return queryOptions({
    queryKey: ["tasks", projectId],
    structuralSharing: shareBoardTasks,
    queryFn: async ({ signal }) => {
      setBoardProgress(projectId, undefined);
      markBoardCacheChanged(queryClient, projectId);
      const hasCachedBoard = !!queryClient.getQueryData(["tasks", projectId]);
      let invalidated = false;
      const unsubscribe = hasCachedBoard
        ? () => {}
        : queryClient.getQueryCache().subscribe((event) => {
            if (
              event.query.queryKey[0] !== "tasks" ||
              event.query.queryKey[1] !== projectId
            )
              return;
            if (event.type === "updated" && event.action.type === "invalidate")
              invalidated = true;
            if (
              event.type === "removed" ||
              (event.type === "updated" &&
                event.query.state.fetchStatus === "idle")
            ) {
              unsubscribe();
              if (
                invalidated &&
                !signal.aborted &&
                event.type === "updated" &&
                event.action.type === "success"
              ) {
                queueMicrotask(() => {
                  if (
                    signal.aborted ||
                    !queryClient.getQueryData(["tasks", projectId])
                  )
                    return;
                  void queryClient.invalidateQueries({
                    queryKey: ["tasks", projectId],
                  });
                });
              }
            }
          });
      try {
        return await getTasks(
          projectId,
          signal,
          (board) => {
            if (!hasCachedBoard) setBoardProgress(projectId, board);
          },
          // Pegasus fork (PEGA-89): every observer of the key loads with the
          // filters the board registered.
          getBoardServerFilters(queryClient, projectId),
        );
      } catch (error) {
        unsubscribe();
        throw error;
      } finally {
        setBoardProgress(projectId, undefined);
      }
    },
  });
}
