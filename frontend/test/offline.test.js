// The offline layer (src/offline.js): acting with no connection, then
// syncing. A small fake server stands in for the backend so the whole
// round trip runs in plain Node.
import { test, beforeEach } from "node:test";
import assert from "node:assert/strict";

// --- a fake backend behind global fetch ---------------------------------
let online = true;
let server;
let calls;
function resetServer() {
  server = { sessions: [], tasks: [{ id: "t-1", title: "Existing", status: "open" }], running: null, seq: 1, keys: new Map() };
  server.taskSeq = 100;
  calls = [];
}
function json(status, body) {
  return new Response(body === undefined ? null : JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
}
globalThis.fetch = async (url, opts = {}) => {
  if (!online) throw new TypeError("Failed to fetch");
  const path = new URL(url, "http://x").pathname.replace(/^\/api/, "");
  const method = (opts.method || "GET").toUpperCase();
  const body = opts.body ? JSON.parse(opts.body) : undefined;
  const key = opts.headers?.["Idempotency-Key"];
  calls.push({ method, path, body });
  if (key && server.keys.has(key)) return json(200, server.keys.get(key));
  let res;
  if (method === "GET" && path === "/sessions/running") res = json(200, server.running);
  else if (method === "POST" && path === "/sessions/start") {
    if (server.running) return json(409, { error: "a session is already running", running: server.running });
    server.running = { id: `s-${server.seq++}`, ...body, started_at: body.started_at || new Date().toISOString(), ended_at: null };
    res = json(201, server.running);
  } else if (method === "POST" && /^\/sessions\/[^/]+\/stop$/.test(path)) {
    const id = path.split("/")[2];
    if (!server.running || server.running.id !== id) return json(404, { error: "no running session with that id" });
    const done = { ...server.running, ended_at: body.ended_at || new Date().toISOString(), quality: body.quality ?? null };
    server.sessions.push(done);
    server.running = null;
    res = json(200, done);
  } else if (method === "POST" && path === "/sessions") {
    const s = { id: `s-${server.seq++}`, ...body };
    server.sessions.push(s);
    res = json(201, s);
  } else if (method === "POST" && path === "/tasks") {
    const t = { id: `t-${server.taskSeq++}`, status: "open", ...body };
    server.tasks.push(t);
    res = json(201, t);
  } else if (method === "PATCH" && path.startsWith("/tasks/")) {
    const t = server.tasks.find((x) => x.id === path.split("/")[2]);
    if (!t) return json(404, { error: "task not found" });
    Object.assign(t, body);
    res = json(200, t);
  } else res = json(500, { error: "unhandled " + method + " " + path });
  if (key) server.keys.set(key, await res.clone().json());
  return res;
};

const offline = await import("../src/offline.js");

beforeEach(() => {
  online = true;
  resetServer();
  offline._setStoreForTests(null);
});

test("online, everything goes straight to the server", async () => {
  const s = await offline.startSession("tag-1", null, null, "Phone", 50);
  assert.equal(s.id, "s-1");
  const done = await offline.stopSession(s.id, null, "focused", { session: s });
  assert.equal(done.quality, "focused");
  assert.equal((await offline.pendingOps()).length, 0);
});

test("a whole session offline becomes one timer session when back online", async () => {
  online = false;
  const s = await offline.startSession("tag-1", "Writing", null, "Phone", 50, { tag_name: "Deep work" });
  assert.ok(offline.isLocalId(s.id));
  assert.equal(s.tag_name, "Deep work");
  assert.equal((await offline.getRunningSession()).id, s.id, "still shows as running offline");
  await offline.updateSession(s.id, { quality: "focused" });
  const done = await offline.stopSession(s.id, "Wrote 2 pages", null, { session: s });
  assert.equal(done.quality, "focused");
  assert.ok(done.ended_at);
  assert.equal(await offline.getRunningSession(), null);

  online = true;
  const r = await offline.flushOutbox();
  assert.deepEqual(r, { synced: 1, remaining: 0, dropped: 0 });
  assert.equal(server.sessions.length, 1);
  const saved = server.sessions[0];
  assert.equal(saved.source, "timer");
  assert.equal(saved.planned_minutes, 50);
  assert.equal(saved.note, "Wrote 2 pages");
  assert.equal(saved.quality, "focused");
  assert.equal(saved.started_at, s.started_at, "keeps the real start time");
});

test("a session started offline and still running starts on the server with its real start", async () => {
  online = false;
  const s = await offline.startSession(null, null, null, "Phone", 25);
  online = true;
  const running = await offline.getRunningSession();
  assert.equal(running.id, "s-1", "the server's copy, under its real id");
  assert.equal(server.running.started_at, s.started_at);
  // Stopping with the old local id still reaches the right session.
  const done = await offline.stopSession(s.id, null, null, { session: s });
  assert.equal(done.id, "s-1");
  assert.equal(server.running, null);
});

test("a session started online and stopped offline is stopped at the real time", async () => {
  const s = await offline.startSession(null, null, null, "Phone", 25);
  online = false;
  const tapped = Date.now() - 5000;
  const done = await offline.stopSession(s.id, null, "distracted", { session: s, endedAt: tapped });
  assert.ok(done.queued);
  assert.equal(await offline.getRunningSession(), null, "not shown as running offline once stopped");
  online = true;
  await offline.flushOutbox();
  assert.equal(server.sessions[0].ended_at, new Date(tapped).toISOString());
  assert.equal(server.sessions[0].quality, "distracted");
});

test("tasks added and finished offline sync, in order, with real ids", async () => {
  online = false;
  const t = await offline.createTask("Call the bank", null, "none", null, 15);
  assert.ok(offline.isLocalId(t.id));
  await offline.updateTask(t.id, { status: "done" });
  await offline.updateTask("t-1", { status: "done" });
  const s = await offline.startSession(null, null, t.id, "Phone", 25);
  await offline.stopSession(s.id, null, null, { session: s });
  assert.equal((await offline.pendingOps()).length, 4);

  online = true;
  const r = await offline.flushOutbox();
  assert.equal(r.remaining, 0);
  const created = server.tasks.find((x) => x.title === "Call the bank");
  assert.equal(created.status, "done", "the finish reached the task created offline");
  assert.equal(server.tasks.find((x) => x.id === "t-1").status, "done");
});

test("a sync interrupted by the connection dropping resumes without duplicates", async () => {
  online = false;
  await offline.createTask("A", null, "none", null, null);
  await offline.createTask("B", null, "none", null, null);
  online = true;
  // Let the first request through, then drop the connection.
  const realFetch = globalThis.fetch;
  let n = 0;
  globalThis.fetch = async (...args) => {
    n += 1;
    if (n === 2) {
      online = false;
    }
    return realFetch(...args);
  };
  const first = await offline.flushOutbox();
  assert.equal(first.synced, 1);
  assert.equal(first.remaining, 1);
  globalThis.fetch = realFetch;
  online = true;
  await offline.flushOutbox();
  assert.deepEqual(server.tasks.map((t) => t.title).sort(), ["A", "B", "Existing"]);
});

test("a retry of the same action never saves it twice", async () => {
  online = false;
  await offline.createTask("Once", null, "none", null, null);
  const [op] = await offline.pendingOps();
  online = true;
  // Simulate: the request reached the server, but the answer was lost.
  await globalThis.fetch("/api/tasks", { method: "POST", headers: { "Idempotency-Key": op.key }, body: JSON.stringify({ title: "Once" }) });
  await offline.flushOutbox();
  assert.equal(server.tasks.filter((t) => t.title === "Once").length, 1);
});

test("an action the server refuses is dropped instead of blocking the rest", async () => {
  online = false;
  await offline.updateTask("t-missing", { status: "done" });
  await offline.createTask("After", null, "none", null, null);
  online = true;
  const r = await offline.flushOutbox();
  assert.deepEqual(r, { synced: 1, remaining: 0, dropped: 1 });
  assert.ok(server.tasks.some((t) => t.title === "After"));
});

test("only one session runs: another device's keeps running, this one is saved up to now", async () => {
  online = false;
  await offline.startSession(null, null, null, "Phone", 25);
  await assert.rejects(offline.startSession(null, null, null, "Phone", 25), (e) => e.status === 409);
  online = true;
  server.running = { id: "s-99", started_at: new Date().toISOString() };
  let told = null;
  const off = offline.onSyncConflict((s) => (told = s));
  await offline.flushOutbox();
  off();
  assert.ok(told, "conflict reported");
  assert.equal((await offline.getRunningSession()).id, "s-99");
  assert.equal(server.sessions.length, 1, "the offline session was kept as a finished one");
  assert.equal(server.sessions[0].source, "timer");
});

test("server errors are not treated as offline", async () => {
  const realFetch = globalThis.fetch;
  globalThis.fetch = async () => json(500, { error: "boom" });
  await assert.rejects(offline.createTask("X", null, "none", null, null), /boom/);
  globalThis.fetch = realFetch;
  assert.equal((await offline.pendingOps()).length, 0);
});

test("snapshots are per user and cleared on sign-out", async () => {
  await offline.saveSnapshot("u1", { history: [1] });
  assert.deepEqual((await offline.loadSnapshot("u1")).data, { history: [1] });
  assert.equal(await offline.loadSnapshot("u2"), null, "another person's data is never shown");
  await offline.forgetOfflineData();
  assert.equal(await offline.loadSnapshot("u1"), null);
});

test("unsynced actions are laid over loaded data", () => {
  const data = { history: [{ id: "s-1", started_at: "2026-12-18T09:00:00Z" }], tasks: [{ id: "t-1", title: "x", status: "open" }] };
  const ops = [
    { kind: "session", session: { id: "local-s-1", started_at: "2026-12-18T10:00:00Z" }, stop: { ended_at: "2026-12-18T10:30:00Z" } },
    { kind: "session", session: { id: "local-s-2", started_at: "2026-12-18T11:00:00Z" }, stop: null },
    { kind: "request", meta: { task: { id: "local-t-1", title: "new", status: "open" } } },
    { kind: "request", meta: { taskId: "t-1", patch: { status: "done" } } },
  ];
  const out = offline.applyPending(data, ops);
  assert.deepEqual(out.history.map((s) => s.id), ["s-1", "local-s-1"], "running ones aren't history yet");
  assert.equal(out.tasks.find((t) => t.id === "t-1").status, "done");
  assert.ok(out.tasks.some((t) => t.id === "local-t-1"));
  assert.equal(offline.applyPending(data, []), data);
});
