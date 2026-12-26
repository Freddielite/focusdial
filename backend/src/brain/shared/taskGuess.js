// COPY of frontend/src - do not edit here. See backend/scripts/sync-brain.mjs.
// How long will this take? From your own finished work: tasks (and session
// notes) that share words with the new one, weighted so that rare words like
// "invoice" say more than common ones like "fix". Pure.
// Tests: test/task-guess.test.js.

const STOP = new Set("a an and at by do for from in into is it my new of on or our out re some task the then this to up via with work".split(" "));
const MIN_SECONDS = 5 * 60;
const MIN_SIMILARITY = 0.3;
const STRONG = 0.6;

function stem(w) {
  if (w.length > 5 && w.endsWith("ing")) return w.slice(0, -3);
  if (w.length > 4 && w.endsWith("es")) return w.slice(0, -2);
  return w.length > 3 && w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w;
}

export function wordsOf(text) {
  return [...new Set(String(text || "").toLowerCase().match(/[\p{L}\p{N}]{2,}/gu)?.filter((w) => !STOP.has(w) && !/^\d+$/.test(w)).map(stem) || [])];
}

/** Past work worth comparing with: [{ title, words, tagId, minutes }]. Open
 *  tasks are left out: their time isn't all in yet. */
export function buildWorkLog(history = [], openTasks = []) {
  const open = new Set(openTasks.map((t) => t.id));
  const groups = new Map();
  for (const s of history) {
    if (!s.ended_at || (s.task_id && open.has(s.task_id))) continue;
    const title = s.task_id ? s.task_title : s.note;
    if (!title) continue;
    // A note is one piece of work per session; a task adds up over all of its.
    const key = s.task_id ? `t:${s.task_id}` : `s:${s.id}`;
    const g = groups.get(key) || { title, tagId: s.tag_id || null, seconds: 0 };
    g.seconds += (new Date(s.ended_at) - new Date(s.started_at)) / 1000;
    groups.set(key, g);
  }
  const items = [...groups.values()]
    .filter((g) => g.seconds >= MIN_SECONDS)
    .map((g) => ({ title: g.title, tagId: g.tagId, minutes: g.seconds / 60, words: wordsOf(g.title) }))
    .filter((g) => g.words.length > 0);
  const seen = new Map();
  for (const it of items) for (const w of it.words) seen.set(w, (seen.get(w) || 0) + 1);
  return { items, weight: (w) => Math.log(1 + items.length / (1 + (seen.get(w) || 0))) + 0.1 };
}

/**
 * @returns { minutes, count, example } or null when nothing is alike enough:
 *   one very similar piece of work, or two that are fairly similar.
 */
export function guessMinutes(title, tagId, log) {
  const words = wordsOf(title);
  if (!words.length || !log?.items.length) return null;
  const total = words.reduce((a, w) => a + log.weight(w), 0);
  const alike = [];
  for (const it of log.items) {
    const shared = words.filter((w) => it.words.includes(w)).reduce((a, w) => a + log.weight(w), 0);
    if (!shared) continue;
    const other = it.words.reduce((a, w) => a + log.weight(w), 0);
    let similarity = (2 * shared) / (total + other);
    if (tagId && it.tagId === tagId) similarity += 0.1;
    if (similarity >= MIN_SIMILARITY) alike.push({ ...it, similarity });
  }
  alike.sort((a, b) => b.similarity - a.similarity);
  const top = alike.slice(0, 6);
  if (!top.length || (top.length < 2 && top[0].similarity < STRONG)) return null;
  // Weighted median: one marathon session doesn't drag the guess with it.
  const sorted = [...top].sort((a, b) => a.minutes - b.minutes);
  const half = sorted.reduce((a, x) => a + x.similarity, 0) / 2;
  let run = 0;
  let minutes = sorted[sorted.length - 1].minutes;
  for (const x of sorted) {
    run += x.similarity;
    if (run >= half) {
      minutes = x.minutes;
      break;
    }
  }
  return { minutes: Math.max(5, Math.round(minutes / 5) * 5), count: top.length, example: top[0].title };
}
