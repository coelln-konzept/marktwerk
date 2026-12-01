/**
 * The title of a task row drawn on the server (Übersicht, Bereitschaft panel), which cannot ask `useJustDone`
 * itself: the row carries `group/row`, and while it holds a just-ticked task (`data-just-done`, set by
 * `TaskTick` and `JustDoneUndo`) its title is crossed out and muted (UX-D1). A plain module, so server
 * components get the string (a "use client" module would hand them a client reference).
 */
export const justDoneTitle =
  "group-has-[[data-just-done]]/row:text-muted-foreground group-has-[[data-just-done]]/row:line-through";
