import { describe, test, expect, beforeEach, afterEach } from "bun:test"
import { writeFile, mkdir, rm } from "node:fs/promises"
import { join } from "node:path"
import { tmpdir } from "node:os"

// We'll test the logic directly by importing and patching the module
// Since readAndMergeTasks reads from a fixed path, we test by writing a temp file
// and using a wrapper that lets us override the path for testing.

// Extract the merge logic into a testable function by re-implementing it here
// (mirrors events-reader.ts logic exactly)
import type { TaskEvent, DerivedTask } from "../server/types.ts"

function mergeEvents(events: TaskEvent[]): DerivedTask[] {
  const eventsByTask = new Map<string, TaskEvent[]>()

  for (const event of events) {
    if (!event.task_id || !event.event_type) continue
    const list = eventsByTask.get(event.task_id) ?? []
    list.push(event)
    eventsByTask.set(event.task_id, list)
  }

  const tasks: DerivedTask[] = []

  for (const [task_id, evs] of eventsByTask) {
    evs.sort((a, b) => a.timestamp.localeCompare(b.timestamp))

    let project = ""
    let skill = ""
    let title = ""
    let started_at = ""
    let completed_at: string | undefined
    let error: string | undefined
    let pr_url: string | undefined
    let pr_number: number | undefined
    let parent_task_id: string | undefined
    const memories: Array<{ memory_id?: string; memory_title: string }> = []
    let status: "in_progress" | "completed" | "failed" | "stale" = "in_progress"

    for (const ev of evs) {
      switch (ev.event_type) {
        case "skill_started":
          if (ev.project) project = ev.project
          if (ev.skill) skill = ev.skill
          if (ev.title) title = ev.title
          if (ev.timestamp && !started_at) started_at = ev.timestamp
          if (ev.parent_task_id) parent_task_id = ev.parent_task_id
          status = "in_progress"
          break
        case "skill_completed":
          status = "completed"
          completed_at = ev.timestamp
          break
        case "skill_failed":
          status = "failed"
          completed_at = ev.timestamp
          if (ev.error) error = ev.error
          break
        case "pr_linked":
          if (ev.pr_url) pr_url = ev.pr_url
          if (ev.pr_number) pr_number = ev.pr_number
          break
        case "memory_linked":
          if (ev.memory_title) {
            memories.push({ memory_id: ev.memory_id, memory_title: ev.memory_title })
          }
          break
      }
    }

    if (!started_at) continue

    tasks.push({
      task_id,
      project: project || "unknown",
      skill: skill || "unknown",
      title: title || "",
      status,
      started_at,
      completed_at,
      error,
      pr_url,
      pr_number,
      memories,
      parent_task_id,
    })
  }

  return tasks.sort((a, b) => b.started_at.localeCompare(a.started_at))
}

function makeEvent(overrides: Partial<TaskEvent>): TaskEvent {
  return {
    task_id: "task-1",
    event_type: "skill_started",
    timestamp: "2026-04-17T10:00:00.000Z",
    ...overrides,
  }
}

describe("mergeEvents", () => {
  test("returns empty for no events", () => {
    expect(mergeEvents([])).toEqual([])
  })

  test("skips events missing task_id or event_type", () => {
    const bad1 = { task_id: "", event_type: "skill_started", timestamp: "t" } as TaskEvent
    const bad2 = { task_id: "x", event_type: "" as TaskEvent["event_type"], timestamp: "t" }
    expect(mergeEvents([bad1, bad2 as TaskEvent])).toEqual([])
  })

  test("produces in_progress task from skill_started alone", () => {
    const events = [makeEvent({ project: "myrepo", skill: "gh:work", title: "feat X" })]
    const tasks = mergeEvents(events)
    expect(tasks).toHaveLength(1)
    expect(tasks[0].status).toBe("in_progress")
    expect(tasks[0].project).toBe("myrepo")
    expect(tasks[0].skill).toBe("gh:work")
    expect(tasks[0].title).toBe("feat X")
  })

  test("marks task as completed when skill_completed follows", () => {
    const events = [
      makeEvent({ timestamp: "2026-04-17T10:00:00.000Z" }),
      makeEvent({ event_type: "skill_completed", timestamp: "2026-04-17T10:05:00.000Z" }),
    ]
    const tasks = mergeEvents(events)
    expect(tasks[0].status).toBe("completed")
    expect(tasks[0].completed_at).toBe("2026-04-17T10:05:00.000Z")
  })

  test("marks task as failed with error on skill_failed", () => {
    const events = [
      makeEvent({ timestamp: "2026-04-17T10:00:00.000Z" }),
      makeEvent({ event_type: "skill_failed", timestamp: "2026-04-17T10:02:00.000Z", error: "timeout" }),
    ]
    const tasks = mergeEvents(events)
    expect(tasks[0].status).toBe("failed")
    expect(tasks[0].error).toBe("timeout")
  })

  test("accumulates pr_url from pr_linked event", () => {
    const events = [
      makeEvent(),
      makeEvent({ event_type: "pr_linked", pr_url: "https://github.com/org/repo/pull/42", pr_number: 42 }),
    ]
    const tasks = mergeEvents(events)
    expect(tasks[0].pr_url).toBe("https://github.com/org/repo/pull/42")
    expect(tasks[0].pr_number).toBe(42)
  })

  test("accumulates memories from memory_linked events", () => {
    const events = [
      makeEvent(),
      makeEvent({ event_type: "memory_linked", memory_title: "Fix: race condition in queue", memory_id: "mem-1" }),
      makeEvent({ event_type: "memory_linked", memory_title: "Pattern: retry with backoff" }),
    ]
    const tasks = mergeEvents(events)
    expect(tasks[0].memories).toHaveLength(2)
    expect(tasks[0].memories[0].memory_title).toBe("Fix: race condition in queue")
    expect(tasks[0].memories[1].memory_title).toBe("Pattern: retry with backoff")
  })

  test("merges multiple tasks separately", () => {
    const events = [
      makeEvent({ task_id: "task-1", project: "repo-a", timestamp: "2026-04-17T09:00:00.000Z" }),
      makeEvent({ task_id: "task-2", project: "repo-b", timestamp: "2026-04-17T10:00:00.000Z" }),
      makeEvent({ task_id: "task-1", event_type: "skill_completed", timestamp: "2026-04-17T09:30:00.000Z" }),
    ]
    const tasks = mergeEvents(events)
    expect(tasks).toHaveLength(2)
    // sorted by started_at descending: task-2 first
    expect(tasks[0].task_id).toBe("task-2")
    expect(tasks[1].task_id).toBe("task-1")
    expect(tasks[1].status).toBe("completed")
  })

  test("sorts results by started_at descending", () => {
    const events = [
      makeEvent({ task_id: "a", timestamp: "2026-04-17T08:00:00.000Z" }),
      makeEvent({ task_id: "b", timestamp: "2026-04-17T10:00:00.000Z" }),
      makeEvent({ task_id: "c", timestamp: "2026-04-17T09:00:00.000Z" }),
    ]
    const tasks = mergeEvents(events)
    expect(tasks.map((t) => t.task_id)).toEqual(["b", "c", "a"])
  })

  test("does not expose project_path in output", () => {
    const events = [makeEvent({ project_path: "/Users/secret/project" })]
    const tasks = mergeEvents(events)
    expect((tasks[0] as Record<string, unknown>).project_path).toBeUndefined()
  })

  test("uses last-write-wins for project/skill/title fields", () => {
    const events = [
      makeEvent({ task_id: "t1", project: "old-project", skill: "gh:brainstorm", title: "old title", timestamp: "2026-04-17T09:00:00.000Z" }),
      // A second skill_started (resume) overwrites fields
      makeEvent({ task_id: "t1", project: "new-project", skill: "gh:work", title: "new title", timestamp: "2026-04-17T10:00:00.000Z" }),
    ]
    const tasks = mergeEvents(events)
    expect(tasks[0].project).toBe("new-project")
    expect(tasks[0].skill).toBe("gh:work")
    expect(tasks[0].title).toBe("new title")
    // started_at preserved from first event
    expect(tasks[0].started_at).toBe("2026-04-17T09:00:00.000Z")
  })

  test("sets parent_task_id from skill_started", () => {
    const events = [makeEvent({ parent_task_id: "parent-42" })]
    const tasks = mergeEvents(events)
    expect(tasks[0].parent_task_id).toBe("parent-42")
  })

  test("skips task with no started_at (no skill_started event)", () => {
    const events = [
      { task_id: "t1", event_type: "skill_completed" as const, timestamp: "2026-04-17T10:00:00.000Z" },
    ]
    const tasks = mergeEvents(events)
    expect(tasks).toHaveLength(0)
  })
})
