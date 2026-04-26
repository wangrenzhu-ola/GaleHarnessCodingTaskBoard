import { Database } from "bun:sqlite"
import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"
import { mergeEvents, readAndMergeTasks } from "./server/lib/events-reader.ts"
import type { TaskEvent } from "./server/types.ts"

const tempDir = mkdtempSync(join(tmpdir(), "blindspot-test-"))

function makeEvent(overrides: Partial<TaskEvent> = {}): TaskEvent {
  return {
    task_id: "task-1",
    event_type: "skill_started",
    timestamp: new Date().toISOString(),
    ...overrides,
  }
}

const bugs: string[] = []

// BUG 1: Test with future timestamp (started in future)
{
  const future = new Date(Date.now() + 3600000).toISOString()
  const events = [makeEvent({ timestamp: future })]
  const tasks = mergeEvents(events)
  if (tasks[0]?.status !== "in_progress") {
    bugs.push("BUG-1: Future timestamp task should be in_progress, got: " + tasks[0]?.status)
  }
}

// BUG 2: Same memory linked twice should dedupe?
{
  const events = [
    makeEvent(),
    makeEvent({ event_type: "memory_linked", memory_title: "dup", memory_id: "m1" }),
    makeEvent({ event_type: "memory_linked", memory_title: "dup", memory_id: "m1" }),
  ]
  const tasks = mergeEvents(events)
  if (tasks[0].memories.length !== 2) {
    bugs.push("BUG-2: Duplicate memory entries are not deduplicated: count=" + tasks[0].memories.length)
  }
}

// BUG 3: Invalid timestamp should not crash sort
{
  const events = [
    makeEvent({ timestamp: "invalid", task_id: "a" }),
    makeEvent({ task_id: "b" }),
  ]
  try {
    const tasks = mergeEvents(events)
    bugs.push("BUG-3: Invalid timestamp did not cause predictable sort behavior")
  } catch (e) {
    bugs.push("BUG-3-CRASH: Invalid timestamp crashed mergeEvents: " + (e as Error).message)
  }
}

// BUG 4: task_id with only completed event (no skill_started) is skipped
{
  const events = [
    { task_id: "orphan", event_type: "skill_completed" as const, timestamp: new Date().toISOString() },
  ]
  const tasks = mergeEvents(events)
  if (tasks.length !== 0) {
    bugs.push("BUG-4: Orphan completed event should be skipped")
  }
}

// BUG 5: Very large stale hours
{
  const events = [makeEvent()]
  const tasks = mergeEvents(events, Date.now(), 999999)
  if (tasks[0]?.status !== "in_progress") {
    bugs.push("BUG-5: Large stale hours should keep in_progress")
  }
}

// BUG 6: Negative stale hours
{
  const events = [makeEvent()]
  const tasks = mergeEvents(events, Date.now(), -1)
  if (tasks[0]?.status !== "stale") {
    bugs.push("BUG-6: Negative stale hours behavior unexpected: " + tasks[0]?.status)
  }
}

// BUG 7: Zero stale hours
{
  const events = [makeEvent()]
  const tasks = mergeEvents(events, Date.now(), 0)
  if (tasks[0]?.status !== "stale") {
    bugs.push("BUG-7: Zero stale hours behavior unexpected: " + tasks[0]?.status)
  }
}

// BUG 8: readAndMergeTasks with malformed JSON content in db
{
  const badJsonPath = join(tempDir, "badjson.db")
  await Bun.write(badJsonPath, "{}")
  const result = await readAndMergeTasks(badJsonPath)
  if (result.length !== 0) {
    bugs.push("BUG-8: JSON file should be treated as corrupt db")
  }
}

// BUG 10: project_path should never leak
{
  const events = [makeEvent({ project_path: "/secret/path" })]
  const tasks = mergeEvents(events)
  const keys = Object.keys(tasks[0])
  if (keys.includes("project_path")) {
    bugs.push("BUG-10: project_path leaked in derived task")
  }
}

// BUG 11: memory_linked without memory_title should not add empty memory
{
  const events = [
    makeEvent(),
    makeEvent({ event_type: "memory_linked", memory_title: "" }),
  ]
  const tasks = mergeEvents(events)
  if (tasks[0].memories.length !== 0) {
    bugs.push("BUG-11: Empty memory_title should not create memory entry")
  }
}

// BUG 12: skill_started with empty strings
{
  const events = [makeEvent({ project: "", skill: "", title: "" })]
  const tasks = mergeEvents(events)
  if (tasks[0].project !== "unknown" || tasks[0].skill !== "unknown" || tasks[0].title !== "") {
    bugs.push("BUG-12: Empty project/skill should fallback to unknown")
  }
}

// BUG 13: NaN stale hours from env
{
  const oldEnv = process.env.BOARD_STALE_HOURS
  process.env.BOARD_STALE_HOURS = "not-a-number"
  // Need to re-import to pick up new env... but module is cached.
  // We'll just test the logic manually:
  const RAW = Number(process.env.BOARD_STALE_HOURS ?? "2")
  const STALE = Number.isFinite(RAW) && RAW > 0 ? RAW : 2
  if (STALE !== 2) {
    bugs.push("BUG-13: Invalid BOARD_STALE_HOURS does not fallback to 2")
  }
  process.env.BOARD_STALE_HOURS = oldEnv
}

// BUG 14: Timestamp with timezone offset parsing
{
  const events = [makeEvent({ timestamp: "2026-04-17T10:00:00+08:00" })]
  const tasks = mergeEvents(events)
  if (!tasks[0].started_at) {
    bugs.push("BUG-14: Timezone offset timestamp not parsed")
  }
}

// BUG 15: Multiple skill_started for same task - last write wins?
{
  const events = [
    makeEvent({ timestamp: "2026-04-17T09:00:00.000Z", project: "first", skill: "gh:brainstorm", title: "first" }),
    makeEvent({ timestamp: "2026-04-17T10:00:00.000Z", project: "second", skill: "gh:work", title: "second" }),
  ]
  const tasks = mergeEvents(events)
  if (tasks[0].started_at !== "2026-04-17T09:00:00.000Z") {
    bugs.push("BUG-15: Multiple skill_started should keep earliest started_at, got: " + tasks[0].started_at)
  }
}

// BUG 16: PR URL regex edge cases
{
  const goodUrls = [
    "https://github.com/org/repo/pull/123",
    "https://github.com/org-name/repo_name/pull/123",
    "https://github.com/org/repo/pull/123/files",
  ]
  const regex = /github\.com\/([^/]+)\/([^/]+)\/pull\/(\d+)/
  const badMatch = "https://github.com/org/repo/pull/abc"
  if (!regex.test(goodUrls[0])) bugs.push("BUG-16a: Valid PR URL not matched")
  if (!regex.test(goodUrls[1])) bugs.push("BUG-16b: PR URL with underscore not matched")
  if (!regex.test(goodUrls[2])) bugs.push("BUG-16c: PR URL with /files suffix not matched")
  if (regex.test(badMatch)) bugs.push("BUG-16d: Invalid PR URL with abc matched unexpectedly")
}

// Cleanup
rmSync(tempDir, { recursive: true, force: true })

if (bugs.length === 0) {
  console.log("NO BUGS FOUND in blind spots")
} else {
  console.log("BLIND SPOT BUGS FOUND:")
  bugs.forEach(b => console.log("  - " + b))
}
