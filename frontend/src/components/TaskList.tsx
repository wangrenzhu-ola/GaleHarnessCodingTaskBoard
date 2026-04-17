import { useState, useMemo } from "react"
import type { DerivedTask, TaskStatus } from "../types"
import { TaskCard } from "./TaskCard"

interface Props {
  tasks: DerivedTask[]
}

const ALL_STATUSES: TaskStatus[] = ["in_progress", "completed", "failed", "stale"]
const STATUS_LABELS: Record<TaskStatus, string> = {
  in_progress: "进行中",
  completed: "已完成",
  failed: "失败",
  stale: "超时",
}

export function TaskList({ tasks }: Props) {
  const [search, setSearch] = useState("")
  const [statusFilter, setStatusFilter] = useState<TaskStatus | "all">("all")

  const filtered = useMemo(() => {
    return tasks.filter((t) => {
      if (statusFilter !== "all" && t.status !== statusFilter) return false
      if (search) {
        const q = search.toLowerCase()
        return (
          t.title.toLowerCase().includes(q) ||
          t.project.toLowerCase().includes(q) ||
          t.skill.toLowerCase().includes(q)
        )
      }
      return true
    })
  }, [tasks, search, statusFilter])

  // Group by project
  const grouped = useMemo(() => {
    const map = new Map<string, DerivedTask[]>()
    for (const task of filtered) {
      const list = map.get(task.project) ?? []
      list.push(task)
      map.set(task.project, list)
    }
    return map
  }, [filtered])

  return (
    <div>
      {/* Filter bar */}
      <div style={{ display: "flex", gap: 12, marginBottom: 20, flexWrap: "wrap", alignItems: "center" }}>
        <input
          type="text"
          placeholder="搜索任务、项目、技能..."
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          style={{
            flex: 1,
            minWidth: 200,
            padding: "7px 12px",
            border: "1px solid #e2e8f0",
            borderRadius: 6,
            fontSize: 14,
            outline: "none",
            color: "#0f172a",
          }}
        />
        <div style={{ display: "flex", gap: 6 }}>
          <button
            onClick={() => setStatusFilter("all")}
            style={{
              padding: "6px 12px",
              borderRadius: 6,
              border: "1px solid " + (statusFilter === "all" ? "#2563eb" : "#e2e8f0"),
              backgroundColor: statusFilter === "all" ? "#eff6ff" : "#fff",
              color: statusFilter === "all" ? "#2563eb" : "#64748b",
              cursor: "pointer",
              fontSize: 13,
              fontWeight: statusFilter === "all" ? 600 : 400,
            }}
          >
            全部
          </button>
          {ALL_STATUSES.map((s) => (
            <button
              key={s}
              onClick={() => setStatusFilter(s)}
              style={{
                padding: "6px 12px",
                borderRadius: 6,
                border: "1px solid " + (statusFilter === s ? "#2563eb" : "#e2e8f0"),
                backgroundColor: statusFilter === s ? "#eff6ff" : "#fff",
                color: statusFilter === s ? "#2563eb" : "#64748b",
                cursor: "pointer",
                fontSize: 13,
                fontWeight: statusFilter === s ? 600 : 400,
              }}
            >
              {STATUS_LABELS[s]}
            </button>
          ))}
        </div>
      </div>

      {filtered.length === 0 && (
        <div style={{ textAlign: "center", padding: "60px 0", color: "#94a3b8" }}>
          {tasks.length === 0
            ? "暂无任务记录。运行 gh: 技能后，执行记录将自动出现在这里。"
            : "没有匹配的任务。"}
        </div>
      )}

      {[...grouped.entries()].map(([project, projectTasks]) => (
        <div key={project} style={{ marginBottom: 24 }}>
          <div style={{
            fontSize: 13,
            fontWeight: 700,
            color: "#475569",
            marginBottom: 8,
            paddingBottom: 6,
            borderBottom: "1px solid #f1f5f9",
            textTransform: "uppercase",
            letterSpacing: "0.05em",
          }}>
            {project}
            <span style={{ fontWeight: 400, marginLeft: 6, color: "#94a3b8" }}>({projectTasks.length})</span>
          </div>
          {projectTasks.map((t) => <TaskCard key={t.task_id} task={t} />)}
        </div>
      ))}
    </div>
  )
}
