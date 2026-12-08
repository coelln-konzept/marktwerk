"use client";

import type { TaskStatusKey } from "@marktwerk/core";
import { createContext, use } from "react";
import type { BoardTask, StaffOption } from "@/server/queries/tasks";
import type { useTaskActions } from "./use-task-actions";

/** What checklist rows call (the view hands out a stable object, so `pending` is not part of it). */
export type BoardActions = Omit<ReturnType<typeof useTaskActions>, "pending">;

export type BoardContextValue = {
  today: string;
  staff: StaffOption[];
  canWrite: boolean;
  canAssign: boolean;
  /** "Löschen" in the row menu (`task:delete`). */
  canDelete: boolean;
  actions: BoardActions;
  /** Statuses that need a reason open a small dialog first. */
  askReason: (task: BoardTask, status: TaskStatusKey) => void;
  /** "Zurückstellen › Datum wählen …" opens a small date dialog. */
  askSnoozeDate: (task: BoardTask) => void;
  /** Subtasks show under their parent and can be nested via the row menu (ADR 0021). */
  nestable: boolean;
  /** The subtasks of a task shown on this checklist, in their order. */
  subtasksOf: (parentId: string) => BoardTask[];
  /** Any task of this checklist by id (top-level or subtask). */
  taskById: (id: string) => BoardTask | undefined;
  /** "Unteraufgabe von …" opens a dialog to pick the parent. */
  askParent: (task: BoardTask) => void;
};

const BoardContext = createContext<BoardContextValue | null>(null);

export const BoardProvider = BoardContext.Provider;

export function useBoard(): BoardContextValue {
  const value = use(BoardContext);
  if (!value) throw new Error("useBoard outside BoardProvider");
  return value;
}
