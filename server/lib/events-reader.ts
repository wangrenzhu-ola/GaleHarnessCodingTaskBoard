import { readFile } from "node:fs/promises"
import { homedir } from "node:os"
import { join } from "node:path"
import type { DerivedTask, MemoryEntry, TaskEvent, TaskStatus } from "../types.ts"

const TASKS_JSONL = join(homedir(), ".galeharness", "tasks.jsonl")
const STALE_HOURS = Number(process.env.BOARD_STALE_HOURS ?? "2")

export async function readAndMergeTasks(): Promise<DerivedTask[]> {
  let content: string
  try {
    content = await readFile(TASKS_JSONL, "utf-8")
  } catch {
    // File doesn't exist yet — return empty
    return []
  }

  const lines = content.split("\n").filter((l) => l.trim().length > 0)
  const eventsByTask = new Map<string, TaskEvent[]>()

  for (const line of lines) {
    let event: TaskEvent
    try {
      event = JSON.parse(line) as TaskEvent
    } catch {
      // Skip malformed lines
      continue
    }
    if (!event.task_id || !event.event_type) continue

    const list = eventsByTask.get(event.task_id) ?? []
    list.push(event)
    eventsByTask.set(event.task_id, list)
  }

  const tasks: DerivedTask[] = []

  for (const [task_id, events] of eventsByTask) {
    // Sort events ascending by timestamp for deterministic merge
    events.sort((a, b) => a.timestamp.localeCompare(b.timestamp))

    let project = ""
    let skill = ""
    let title = ""
    let started_at = ""
    let completed_at: string | undefined
    let error: string | undefined
    let pr_url: string | undefined
    let pr_number: number | undefined
    let parent_task_id: string | undefined
    const memories: MemoryEntry[] = []
    let status: TaskStatus = "in_progress"

    for (const ev of events) {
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
            memories.push({
              memory_id: ev.memory_id,
              memory_title: ev.memory_title,
            })
          }
          break
      }
    }

    // Skip tasks with no started_at (malformed)
    if (!started_at) continue

    // Mark stale: in_progress tasks that haven't completed within STALE_HOURS
    if (status === "in_progress") {
      const startedMs = new Date(started_at).getTime()
      const staleMs = STALE_HOURS * 60 * 60 * 1000
      if (Date.now() - startedMs > staleMs) {
        status = "stale"
      }
    }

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

  // Sort by started_at descending (newest first)
  tasks.sort((a, b) => b.started_at.localeCompare(a.started_at))

  return tasks
}
