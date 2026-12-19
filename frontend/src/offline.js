// Offline and instant-open support (see HANDOVER "App round: offline").
//
// Three pieces, all kept on this device in IndexedDB:
//
//   1. A snapshot of everything the app last loaded, per signed-in user.
//      The app shows it the moment it opens (no waiting on a sleeping
//      backend), then swaps in fresh data when it arrives; with no
//      connection at all, the snapshot *is* the app.
//   2. An outbox of actions taken with no connection: starting and
//      stopping sessions, adding and finishing tasks. Each is replayed in
//      order when the connection comes back (flushOutbox), with its own
//      Idempotency-Key so a retry after a half-finished sync never saves
//      anything twice. Things made offline get a "local-..." id until the
//      server gives them a real one (the id map).
//   3. Offline-aware versions of the session and task calls the UI uses:
//      they try the server, and only on a *network* failure (not a server
//      error) do the action locally and queue it, returning the same
//      shape the server would have.
//
// The pending outbox is also laid over fresh server data (applyPending),
// so an action that hasn't synced yet never seems to vanish.

import * as api from "./api.js";
import { effectivePlannedMinutes } from "./sessionPrefs.js";

export const SNAPSHOT_VERSION = 1;
const DB_NAME = "focusdial-offline";
const STORE = "kv";
const USER_KEY = "fd-cached-user";

// ---------------------------------------------------------------------
// Storage: IndexedDB in the app and browsers, memory in tests.
// ---------------------------------------------------------------------
function memoryStore() {
  const m = new Map();
  return {
    get: async (k) => (m.has(k) ? structuredClone(m.get(k)) : undefined),
    set: async (k, v) => void m.set(k, structuredClone(v)),
    del: async (k) => void m.delete(k),
    clear: async () => m.clear(),
  };
}

function idbStore() {
  let dbp = null;
  const db = () => {
    if (!dbp) {
      dbp = new Promise((resolve, reject) => {
        const req = indexedDB.open(DB_NAME, 1);
        req.onupgradeneeded = () => req.result.createObjectStore(STORE);
        req.onsuccess = () => resolve(req.result);
        req.onerror = () => reject(req.error);
      });
    }
    return dbp;
  };
  const run = (mode, fn) =>
    db().then(
      (d) =>
        new Promise((resolve, reject) => {
          const tx = d.transaction(STORE, mode);
          const req = fn(tx.objectStore(STORE));
          tx.oncomplete = () => resolve(req?.result);
          tx.onerror = () => reject(tx.error);
          tx.onabort = () => reject(tx.error);
        })
    );
  return {
    get: (k) => run("readonly", (s) => s.get(k)),
    set: (k, v) => run("readwrite", (s) => s.put(v, k)).then(() => undefined),
    del: (k) => run("readwrite", (s) => s.delete(k)).then(() => undefined),
    clear: () => run("readwrite", (s) => s.clear()).then(() => undefined),
  };
}

let store = null;
function getStore() {
  if (!store) {
    let usable = false;
    try {
      usable = typeof indexedDB !== "undefined" && indexedDB !== null;
    } catch {
      usable = false;
    }
    store = usable ? idbStore() : memoryStore();
  }
  return store;
}
// IndexedDB can be blocked (private mode, storage full): degrade to
// memory for this page rather than breaking the app.
async function safe(fn, fallback) {
  try {
    return await fn(getStore());
  } catch {
    store = memoryStore();
    try {
      return await fn(store);
    } catch {
      return fallback;
    }
  }
}

export function _setStoreForTests(s) {
  store = s || memoryStore();
}

// ---------------------------------------------------------------------
// The signed-in user, kept so the app can open straight away (AuthRoot).
// ---------------------------------------------------------------------
export function cachedUser() {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

export function rememberUser(user) {
  try {
    if (user) localStorage.setItem(USER_KEY, JSON.stringify(user));
    else localStorage.removeItem(USER_KEY);
  } catch {
    // storage unavailable: the app just won't open before the server answers
  }
}

// Sign-out, or the server saying the session is gone: nothing of this
// person's may stay on the device for the next one.
export async function forgetOfflineData() {
  rememberUser(null);
  await safe((s) => s.clear());
  emit();
}

// ---------------------------------------------------------------------
// Snapshot
// ---------------------------------------------------------------------
export async function saveSnapshot(userId, data) {
  if (!userId) return;
  await safe((s) => s.set("snapshot", { v: SNAPSHOT_VERSION, userId, savedAt: new Date().toISOString(), data }));
}

export async function loadSnapshot(userId) {
  const snap = await safe((s) => s.get("snapshot"), undefined);
  if (!snap || snap.v !== SNAPSHOT_VERSION || (userId && snap.userId !== userId)) return null;
  return snap;
}

// ---------------------------------------------------------------------
// Outbox
// ---------------------------------------------------------------------
const listeners = new Set();
let lastCount = 0;
function emit(count) {
  if (typeof count === "number") lastCount = count;
  for (const fn of listeners) {
    try {
      fn(lastCount);
    } catch {
      // a listener's problem isn't the outbox's
    }
  }
}
export function onOutboxChange(fn) {
  listeners.add(fn);
  fn(lastCount);
  return () => listeners.delete(fn);
}

function newId() {
  if (globalThis.crypto?.randomUUID) return crypto.randomUUID();
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}${Math.random().toString(36).slice(2)}`;
}
export const isLocalId = (id) => typeof id === "string" && id.startsWith("local-");

// Every read-modify-write of the outbox goes through here, one at a time.
let chain = Promise.resolve();
function withOutbox(fn) {
  const next = chain.then(async () => {
    const ops = (await safe((s) => s.get("outbox"), [])) || [];
    const idmap = (await safe((s) => s.get("idmap"), {})) || {};
    const result = await fn(ops, idmap);
    if (result?.ops) await safe((s) => s.set("outbox", result.ops));
    if (result?.idmap) await safe((s) => s.set("idmap", result.idmap));
    if (result?.ops) emit(result.ops.length);
    return result?.value;
  });
  chain = next.catch(() => {});
  return next;
}

export async function pendingOps() {
  return withOutbox((ops) => ({ value: ops }));
}

export async function refreshOutboxCount() {
  const ops = await pendingOps();
  emit(ops.length);
  return ops.length;
}

// The offline-started session still running, if any.
export async function localRunningSession() {
  const ops = await pendingOps();
  const op = ops.find((o) => o.kind === "session" && !o.stop);
  return op ? op.session : null;
}

// ---------------------------------------------------------------------
// Offline-aware calls
// ---------------------------------------------------------------------
// The last running session the server told us about, so a cold start
// with no connection still shows a timer that was started online.
async function rememberRunning(session) {
  await safe((s) => s.set("running", session || null));
}

export async function getRunningSession() {
  if (await localRunningSession()) {
    // Try to hand it to the server first; if that worked, the server's
    // answer below includes it under its real id.
    await flushOutbox().catch(() => {});
    const still = await localRunningSession();
    if (still) return still;
  }
  try {
    const s = await api.getRunningSession();
    await rememberRunning(s);
    return s;
  } catch (err) {
    if (!api.isNetworkError(err)) throw err;
    const known = await safe((st) => st.get("running"), null);
    if (!known) return null;
    // Stopped offline and not synced yet: it isn't running any more.
    const ops = await pendingOps();
    const stopped = ops.some((o) => o.kind === "request" && o.path === `/sessions/${known.id}/stop`);
    return stopped ? null : known;
  }
}

// meta: { tag_name, tag_color, task_title } for showing an offline session
// the way the server would have described it.
export async function startSession(tag_id, note, task_id, device_name, planned_minutes, meta = {}) {
  try {
    const s = await api.startSession(tag_id, note, task_id, device_name, planned_minutes);
    await rememberRunning(s);
    return s;
  } catch (err) {
    if (!api.isNetworkError(err)) throw err;
    const already = await localRunningSession();
    if (already) {
      const conflict = new Error("a session is already running");
      conflict.status = 409;
      conflict.body = { running: already };
      throw conflict;
    }
    const session = {
      id: `local-s-${newId()}`,
      tag_id: tag_id || null,
      task_id: task_id || null,
      note: note || null,
      quality: null,
      started_at: new Date().toISOString(),
      ended_at: null,
      planned_minutes: planned_minutes === undefined ? effectivePlannedMinutes() : planned_minutes,
      source: "timer",
      device_name: device_name || null,
      tag_name: meta.tag_name || null,
      tag_color: meta.tag_color || null,
      task_title: meta.task_title || null,
      local: true,
    };
    await withOutbox((ops) => ({ ops: [...ops, { kind: "session", key: newId(), session, stop: null, at: Date.now() }] }));
    return session;
  }
}

// session: the running session (for showing it in history while the stop
// waits to sync). endedAt: when Stop was really tapped (ms or ISO).
export async function stopSession(id, note, quality, { session = null, endedAt = null } = {}) {
  const ended = new Date(endedAt || Date.now()).toISOString();
  if (isLocalId(id)) {
    const result = await withOutbox((ops, idmap) => {
      const i = ops.findIndex((o) => o.kind === "session" && o.session.id === id);
      if (i === -1) return { value: { mapped: idmap[id] || null } };
      const next = ops.slice();
      const stop = { ended_at: ended, note: note ?? next[i].session.note, quality: quality ?? next[i].session.quality };
      next[i] = { ...next[i], stop };
      return { ops: next, value: { done: { ...next[i].session, ...stop } } };
    });
    if (result?.done) return { ...result.done, local: true };
    if (!result?.mapped) throw Object.assign(new Error("That session isn't running any more."), { status: 404 });
    // Already synced under a real id: stop that one.
    return stopSession(result.mapped, note, quality, { session, endedAt });
  }
  try {
    return await api.stopSession(id, note, quality);
  } catch (err) {
    if (!api.isNetworkError(err)) throw err;
    const done = { ...(session || { id }), id, ended_at: ended, note: note ?? session?.note ?? null, quality: quality ?? session?.quality ?? null };
    await withOutbox((ops) => ({
      ops: [
        ...ops,
        { kind: "request", key: newId(), method: "POST", path: `/sessions/${id}/stop`, body: { note, quality, ended_at: ended }, meta: { session: done }, at: Date.now() },
      ],
    }));
    await rememberRunning(null);
    return { ...done, queued: true };
  }
}

// Edits to a session started offline stay local until it syncs; edits to
// a server session go straight to the server, as before.
export async function updateSession(id, payload) {
  if (!isLocalId(id)) return api.updateSession(id, payload);
  const updated = await withOutbox((ops, idmap) => {
    const i = ops.findIndex((o) => o.kind === "session" && o.session.id === id);
    if (i === -1) return { value: idmap[id] ? { mapped: idmap[id] } : null };
    const next = ops.slice();
    const allowed = ["note", "quality", "tag_id", "task_id", "started_at", "tag_name", "tag_color", "task_title"];
    const patch = Object.fromEntries(Object.entries(payload || {}).filter(([k]) => allowed.includes(k)));
    next[i] = { ...next[i], session: { ...next[i].session, ...patch } };
    if (next[i].stop) next[i].stop = { ...next[i].stop, ...("note" in patch ? { note: patch.note } : {}), ...("quality" in patch ? { quality: patch.quality } : {}) };
    return { ops: next, value: { session: next[i].session } };
  });
  if (updated?.mapped) return api.updateSession(updated.mapped, payload);
  if (!updated) throw Object.assign(new Error("That session no longer exists."), { status: 404 });
  return updated.session;
}

export async function createTask(title, due_date, recurrence, tag_id, estimate_minutes) {
  try {
    return await api.createTask(title, due_date, recurrence, tag_id, estimate_minutes);
  } catch (err) {
    if (!api.isNetworkError(err)) throw err;
    const now = new Date().toISOString();
    const task = {
      id: `local-t-${newId()}`,
      title,
      due_date: due_date || null,
      recurrence: recurrence || "none",
      tag_id: tag_id || null,
      estimate_minutes: estimate_minutes ?? null,
      status: "open",
      created_at: now,
      updated_at: now,
      last_touched_at: now,
      local: true,
    };
    await withOutbox((ops) => ({
      ops: [
        ...ops,
        {
          kind: "request",
          key: newId(),
          method: "POST",
          path: "/tasks",
          body: { title, due_date, recurrence, tag_id, estimate_minutes },
          mapTo: task.id,
          meta: { task },
          at: Date.now(),
        },
      ],
    }));
    return task;
  }
}

export async function updateTask(id, payload) {
  if (!isLocalId(id)) {
    try {
      return await api.updateTask(id, payload);
    } catch (err) {
      if (!api.isNetworkError(err)) throw err;
    }
  }
  await withOutbox((ops) => ({
    ops: [...ops, { kind: "request", key: newId(), method: "PATCH", path: `/tasks/${id}`, body: payload, meta: { taskId: id, patch: payload }, at: Date.now() }],
  }));
  return { id, ...payload, queued: true };
}

// ---------------------------------------------------------------------
// Sync
// ---------------------------------------------------------------------
function mapIds(value, idmap) {
  if (typeof value === "string") return value.replace(/local-[a-z]-[0-9a-z-]+/gi, (m) => idmap[m] || m);
  if (Array.isArray(value)) return value.map((v) => mapIds(v, idmap));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapIds(v, idmap)]));
  return value;
}
const hasLocalId = (v) => JSON.stringify(v ?? null).includes('"local-') || (typeof v === "string" && v.includes("local-"));

// Errors that mean "try again later" rather than "this will never work".
function retryLater(err) {
  return api.isNetworkError(err) || err.status === 401 || err.status === 408 || err.status === 429 || err.status >= 500;
}

async function runOp(op, idmap) {
  const headers = { "Idempotency-Key": op.key };
  if (op.kind === "session") {
    const s = mapIds(op.session, idmap);
    if (op.stop) {
      const saved = await api.apiRequest("/sessions", {
        method: "POST",
        headers,
        body: JSON.stringify({
          tag_id: s.tag_id,
          task_id: isLocalId(s.task_id) ? null : s.task_id,
          note: op.stop.note ?? s.note ?? null,
          quality: op.stop.quality ?? s.quality ?? null,
          started_at: s.started_at,
          ended_at: op.stop.ended_at,
          source: "timer",
          planned_minutes: s.planned_minutes ?? null,
        }),
      });
      return { map: [op.session.id, saved.id] };
    }
    try {
      const started = await api.apiRequest("/sessions/start", {
        method: "POST",
        headers,
        body: JSON.stringify({
          tag_id: s.tag_id,
          task_id: isLocalId(s.task_id) ? null : s.task_id,
          note: s.note,
          device_name: s.device_name,
          planned_minutes: s.planned_minutes ?? null,
          started_at: s.started_at,
        }),
      });
      return { map: [op.session.id, started.id] };
    } catch (err) {
      // Another device started one while this phone was offline. Only one
      // can run, so the other device's keeps running, and this one is kept
      // as a finished session up to now: no focus time is thrown away.
      if (err.status !== 409) throw err;
      const saved = await api.apiRequest("/sessions", {
        method: "POST",
        headers: { "Idempotency-Key": `${op.key}-saved` },
        body: JSON.stringify({
          tag_id: s.tag_id,
          task_id: isLocalId(s.task_id) ? null : s.task_id,
          note: s.note,
          quality: s.quality ?? null,
          started_at: s.started_at,
          ended_at: new Date().toISOString(),
          source: "timer",
          planned_minutes: s.planned_minutes ?? null,
        }),
      });
      return { map: [op.session.id, saved.id], conflict: op.session };
    }
  }
  // A plain request; skip it if it still points at something made offline
  // that never got a real id (it was refused).
  const path = mapIds(op.path, idmap);
  const body = mapIds(op.body, idmap);
  if (hasLocalId(path)) return { skipped: true };
  try {
    const result = await api.apiRequest(path, {
      method: op.method,
      headers: op.method === "POST" ? headers : undefined,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    return op.mapTo && result?.id ? { map: [op.mapTo, result.id] } : {};
  } catch (err) {
    // Stopping something already stopped elsewhere: nothing left to do.
    if (err.status === 404 && /\/stop$/.test(path)) return {};
    throw err;
  }
}

let flushing = null;
const conflictListeners = new Set();
export function onSyncConflict(fn) {
  conflictListeners.add(fn);
  return () => conflictListeners.delete(fn);
}

// Replays the outbox in order. Stops at the first "try again later"
// failure (keeping it and everything after it); drops an action the
// server refuses outright, so one bad entry can't block the rest forever.
// Resolves { synced, remaining, dropped }.
export function flushOutbox() {
  if (flushing) return flushing;
  flushing = (async () => {
    let synced = 0;
    let dropped = 0;
    for (;;) {
      const ops = await pendingOps();
      if (ops.length === 0) break;
      const op = ops[0];
      const idmap = (await safe((s) => s.get("idmap"), {})) || {};
      let outcome;
      try {
        outcome = await runOp(op, idmap);
      } catch (err) {
        if (retryLater(err)) return { synced, remaining: ops.length, dropped };
        outcome = { dropped: true };
      }
      if (outcome.conflict) for (const fn of conflictListeners) fn(outcome.conflict);
      await withOutbox((current, map) => {
        const next = current.filter((o) => o.key !== op.key);
        const nextMap = outcome.map ? { ...map, [outcome.map[0]]: outcome.map[1] } : map;
        return { ops: next, idmap: nextMap };
      });
      if (outcome.dropped || outcome.skipped) dropped += 1;
      else synced += 1;
    }
    return { synced, remaining: 0, dropped };
  })().finally(() => {
    flushing = null;
  });
  return flushing;
}

// ---------------------------------------------------------------------
// Laying unsynced actions over loaded data
// ---------------------------------------------------------------------
// data: { history, tasks, ... } as App loads it. Returns a new object
// with offline sessions in history and offline task changes applied.
export function applyPending(data, ops) {
  if (!data || !ops?.length) return data;
  const history = [...(data.history || [])];
  const ids = new Set(history.map((s) => s.id));
  let tasks = [...(data.tasks || [])];
  for (const op of ops) {
    if (op.kind === "session" && op.stop) {
      const s = { ...op.session, ...op.stop };
      if (!ids.has(s.id)) {
        history.push(s);
        ids.add(s.id);
      }
    } else if (op.kind === "request" && op.meta?.session && !ids.has(op.meta.session.id)) {
      history.push(op.meta.session);
      ids.add(op.meta.session.id);
    } else if (op.kind === "request" && op.meta?.task && !tasks.some((t) => t.id === op.meta.task.id)) {
      tasks.push(op.meta.task);
    } else if (op.kind === "request" && op.meta?.taskId) {
      tasks = tasks.map((t) => (t.id === op.meta.taskId ? { ...t, ...op.meta.patch } : t));
    }
  }
  history.sort((a, b) => new Date(a.started_at) - new Date(b.started_at));
  return { ...data, history, tasks };
}
