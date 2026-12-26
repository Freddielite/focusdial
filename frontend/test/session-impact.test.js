import { test } from "node:test";
import assert from "node:assert/strict";
import { computeSessionImpact } from "../src/sessionImpact.js";

const now = Date.now();
const ago = (min) => new Date(now - min * 60000).toISOString();
const due = new Date(now + 5 * 86400000);
const deadline = { id: "d", title: "Refactor", tag_id: "t", status: "active", estimated_hours: "2", created_at: ago(9999), due_date: `${due.getFullYear()}-${String(due.getMonth() + 1).padStart(2, "0")}-${String(due.getDate()).padStart(2, "0")}` };
const history = [{ id: 1, tag_id: "t", started_at: ago(200), ended_at: ago(140) }];

test("shows before and after for the deadline, budget and goal it counted toward", () => {
  const rows = computeSessionImpact({
    session: { id: 2, tag_id: "t", started_at: ago(60) }, endedAtMs: now, history, deadlines: [deadline],
    budgets: [{ id: "b", name: "Deep Work", weekly_target_seconds: 36000, tags: [{ id: "t" }] }],
    avgDailyFocusSeconds: 7200, todayBeforeSeconds: 3600, dailyGoalSeconds: 7200,
  });
  assert.deepEqual(rows.map((r) => r.kind), ["deadline", "budget", "goal"]);
  assert.equal(Math.round(rows[0].before), 3600);
  assert.equal(Math.round(rows[0].after), 7200);
  assert.equal(rows[0].note, "All the time is in");
  assert.equal(rows[2].note, "Goal met");
});

test("other tags, unrelated budgets and slips of under a minute move nothing", () => {
  assert.deepEqual(computeSessionImpact({ session: { id: 2, tag_id: "x", started_at: ago(60) }, endedAtMs: now, history, deadlines: [deadline] }), []);
  assert.deepEqual(computeSessionImpact({ session: { id: 2, tag_id: "t", started_at: ago(0.5) }, endedAtMs: now, history, deadlines: [deadline], dailyGoalSeconds: 60 }), []);
});
