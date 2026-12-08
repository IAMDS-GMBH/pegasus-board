import {
  addWeeks,
  type Day,
  endOfWeek,
  isWithinInterval,
  startOfWeek,
} from "date-fns";
import type { BoardFilters } from "@/hooks/use-task-filters";
import { isTaskCompleted } from "@/lib/due-date-status";
import { isTaskOverdue } from "@/lib/is-task-overdue";
import type Task from "@/types/task";
import { parseMultiselect } from "@/components/custom-fields/parse-multiselect";
import { matchesDateCondition, parseDateCondition } from "./date-condition";
import { DUE_DATE_FILTER_VALUES } from "./due-date-filter-values";
import { customFieldSubjectId } from "./filter-subject-id";

export type TaskFilterContext = {
  query?: string;
  projectSlug?: string;
  descriptionMatches?: ReadonlySet<string>;
  weekStartsOn: Day;
  today: Date;
  // Pegasus fork (PEGA-66): whether a status slug is a final column. Without
  // it the "done"/"archived" slug fallback applies.
  isFinalStatus?: (status: string) => boolean;
  labelIds?: ReadonlySet<string>;
  getCustomFieldValues: (
    taskId: string,
  ) => Array<{ fieldId: string; value: string | null; fieldType?: string }>;
};

// Pegasus fork (PEGA-89): multiselect values are JSON arrays; any selected
// option matches. Other types keep the stored string.
function customFieldCandidates(entry: {
  value: string | null;
  fieldType?: string;
}) {
  if (entry.value == null || entry.value === "") return [];
  return entry.fieldType === "multiselect"
    ? parseMultiselect(entry.value)
    : [entry.value];
}

function matchesQuery(task: Task, context: TaskFilterContext) {
  const query = context.query?.trim().toLowerCase();
  if (!query) return true;

  const taskNumber = task.number?.toString() ?? "";
  const identifier =
    taskNumber && context.projectSlug
      ? `${context.projectSlug}-${taskNumber}`.toLowerCase()
      : "";

  return (
    context.descriptionMatches?.has(task.id) ||
    (task.title?.toLowerCase() ?? "").includes(query) ||
    (task.description?.toLowerCase() ?? "").includes(query) ||
    taskNumber.includes(query) ||
    (identifier !== "" && identifier.startsWith(query)) ||
    (taskNumber !== "" && `#${taskNumber}`.startsWith(query))
  );
}

function matchesDueDate(
  task: Task,
  dueDateFilter: string,
  context: TaskFilterContext,
) {
  if (dueDateFilter === DUE_DATE_FILTER_VALUES.noDueDate) return !task.dueDate;
  if (dueDateFilter === DUE_DATE_FILTER_VALUES.overdue) {
    const isFinal =
      context.isFinalStatus ?? ((status) => isTaskCompleted(status));
    return isTaskOverdue(task, isFinal(task.status), context.today);
  }
  if (!task.dueDate) return false;
  const condition = parseDateCondition(dueDateFilter);
  if (condition) return matchesDateCondition(task.dueDate, condition);

  const weeksAhead =
    dueDateFilter === DUE_DATE_FILTER_VALUES.dueThisWeek
      ? 0
      : dueDateFilter === DUE_DATE_FILTER_VALUES.dueNextWeek
        ? 1
        : null;
  if (weeksAhead === null) return false;

  const reference = addWeeks(context.today, weeksAhead);
  return isWithinInterval(new Date(task.dueDate), {
    start: startOfWeek(reference, { weekStartsOn: context.weekStartsOn }),
    end: endOfWeek(reference, { weekStartsOn: context.weekStartsOn }),
  });
}

export function taskMatchesFilters(
  task: Task,
  filters: BoardFilters,
  context: TaskFilterContext,
) {
  if (!matchesQuery(task, context)) return false;

  const negated = new Set(filters.negated ?? []);
  // Missing dates only match an explicit, positive "No date" selection.
  for (const field of ["startDate", "dueDate"] as const) {
    // Pegasus fork (PEGA-66): a card without a deadline is "not overdue".
    const onlyOverdue = filters[field]?.every(
      (value) => value === DUE_DATE_FILTER_VALUES.overdue,
    );
    if (filters[field]?.length && !task[field] && !onlyOverdue) {
      const noDate =
        field === "dueDate" ? DUE_DATE_FILTER_VALUES.noDueDate : "noDate";
      if (negated.has(field) || !filters[field]?.includes(noDate)) return false;
    }
  }
  const passes = (subject: string, matches: boolean) =>
    negated.has(subject) ? !matches : matches;
  const checks: Array<[string, string[] | null | undefined, () => boolean]> = [
    [
      "status",
      filters.status,
      () => filters.status?.includes(task.status) ?? false,
    ],
    [
      "priority",
      filters.priority,
      () => filters.priority?.includes(task.priority ?? "") ?? false,
    ],
    [
      "assignee",
      filters.assignee,
      () => filters.assignee?.includes(task.userId ?? "") ?? false,
    ],
    [
      "dueDate",
      filters.dueDate,
      () =>
        filters.dueDate?.some((value) =>
          matchesDueDate(task, value, context),
        ) ?? false,
    ],
    [
      "startDate",
      filters.startDate,
      () =>
        filters.startDate?.some((value) => {
          if (value === "noDate") return !task.startDate;
          const condition = parseDateCondition(value);
          return (
            !!task.startDate &&
            !!condition &&
            matchesDateCondition(task.startDate, condition)
          );
        }) ?? false,
    ],
    [
      "labels",
      filters.labels,
      () =>
        (task.labels ?? []).some((label) =>
          context.labelIds
            ? context.labelIds.has(label.id)
            : filters.labels?.includes(label.id),
        ),
    ],
  ];

  for (const [subject, values, matches] of checks) {
    if (values?.length && !passes(subject, matches())) return false;
  }

  const fieldValues = filters.customFields
    ? context.getCustomFieldValues(task.id)
    : [];
  return Object.entries(filters.customFields ?? {}).every(
    ([fieldId, allowed]) => {
      if (allowed.length === 0) return true;
      const entry = fieldValues.find((entry) => entry.fieldId === fieldId);
      const matches = entry
        ? customFieldCandidates(entry).some((value) => allowed.includes(value))
        : false;
      return passes(customFieldSubjectId(fieldId), matches);
    },
  );
}
