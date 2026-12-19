// Actions that arrive from outside the page: a long-press shortcut
// ("Focus 25m"), the share sheet ("Share → FocusDial"), a PWA share.
// App.jsx posts them; the component that carries each one out (the timer,
// the session log form, the task list) takes it when it's on screen, so an
// action that cold-starts the app isn't lost while Today is still loading.
//
//   { type: "start", minutes }   start a session (TimerPanel)
//   { type: "log" }              open "log a past session" (TodayView)
//   { type: "task", title }      open "add a task", filled in (TasksWidget)

const pending = [];
const subscribers = new Set();

export function postAppAction(action) {
  if (!action?.type) return;
  // One of each kind at a time: a second tap replaces the first.
  const i = pending.findIndex((a) => a.type === action.type);
  if (i !== -1) pending.splice(i, 1);
  pending.push(action);
  for (const fn of subscribers) fn(action.type);
}

export function takeAppAction(type) {
  const i = pending.findIndex((a) => a.type === type);
  return i === -1 ? null : pending.splice(i, 1)[0];
}

// fn(type) runs when a new action is posted. Returns an unsubscribe.
export function onAppActionPosted(fn) {
  subscribers.add(fn);
  return () => subscribers.delete(fn);
}
