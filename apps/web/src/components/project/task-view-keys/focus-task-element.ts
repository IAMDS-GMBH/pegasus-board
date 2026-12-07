export function focusTaskElement(
  taskId: string,
  moveFocus: boolean,
  rowId?: string | null,
  retry = true,
) {
  const element = document.querySelector<HTMLElement>(
    rowId
      ? `[data-task-id="${taskId}"][data-task-row-id="${rowId}"]`
      : `[data-task-id="${taskId}"]`,
  );
  if (!element) {
    // Pegasus fork: a long board column renders the newly focused card only
    // after this keydown, so look again once React has painted it.
    if (retry)
      requestAnimationFrame(() =>
        focusTaskElement(taskId, moveFocus, rowId, false),
      );
    return;
  }
  if (moveFocus) element.focus({ preventScroll: true });
  element.scrollIntoView?.({ block: "nearest", inline: "nearest" });
}
