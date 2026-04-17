import { useState, useEffect } from "react"
import { usePR } from "../hooks/usePR"
import type { DerivedTask } from "../types"
import { StatusBadge } from "./StatusBadge"

function formatTime(iso: string) {
  const d = new Date(iso)
  return d.toLocaleString("zh-CN", { month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit" })
}

function PRPanel({ taskId, prUrl }: { taskId: string; prUrl: string }) {
  const { pr, loading, error, fetchPR } = usePR(taskId)

  useEffect(() => {
    fetchPR()
  }, [fetchPR])

  if (loading) return <div style={{ color: "#888", fontSize: 13 }}>加载 PR 数据...</div>
  if (error) return <div style={{ color: "#dc2626", fontSize: 13 }}>PR: {error}</div>
  if (!pr) return null

  const stateColor = pr.state === "open" ? "#16a34a" : pr.state === "merged" ? "#7c3aed" : "#6b7280"

  return (
    <div style={{ marginTop: 8, padding: "8px 12px", backgroundColor: "#f8fafc", borderRadius: 6, borderLeft: "3px solid #e2e8f0" }}>
      <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>
        <a href={prUrl} target="_blank" rel="noopener noreferrer" style={{ color: "#1d4ed8", textDecoration: "none" }}>
          #{prUrl.match(/\/pull\/(\d+)/)?.[1]} {pr.title}
        </a>
        {" "}
        <span style={{ color: stateColor, fontSize: 11, fontWeight: 700 }}>{pr.state}</span>
      </div>
      <div style={{ fontSize: 12, color: "#64748b" }}>
        {pr.author} · {formatTime(pr.created_at)}
      </div>
    </div>
  )
}

interface Props {
  task: DerivedTask
}

export function TaskCard({ task }: Props) {
  const [expanded, setExpanded] = useState(false)

  const hasDetails = task.error || task.pr_url || task.memories.length > 0 || task.parent_task_id

  return (
    <div
      style={{
        backgroundColor: "#fff",
        border: "1px solid #e2e8f0",
        borderRadius: 8,
        padding: "12px 16px",
        marginBottom: 8,
        boxShadow: "0 1px 2px rgba(0,0,0,0.04)",
      }}
    >
      <div style={{ display: "flex", alignItems: "flex-start", gap: 10 }}>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: "flex", alignItems: "center", gap: 8, flexWrap: "wrap" }}>
            <StatusBadge status={task.status} />
            <span style={{ fontSize: 12, color: "#64748b", fontFamily: "monospace" }}>{task.skill}</span>
            <span style={{ fontSize: 12, color: "#94a3b8" }}>{task.project}</span>
          </div>
          {task.title && (
            <div style={{ marginTop: 4, fontWeight: 500, fontSize: 14, color: "#0f172a" }}>
              {task.title}
            </div>
          )}
          <div style={{ marginTop: 4, fontSize: 12, color: "#94a3b8" }}>
            {formatTime(task.started_at)}
            {task.completed_at && ` → ${formatTime(task.completed_at)}`}
          </div>
        </div>
        {hasDetails && (
          <button
            onClick={() => setExpanded((v) => !v)}
            style={{
              background: "none",
              border: "1px solid #e2e8f0",
              borderRadius: 4,
              cursor: "pointer",
              padding: "2px 8px",
              fontSize: 12,
              color: "#64748b",
              flexShrink: 0,
            }}
          >
            {expanded ? "收起" : "详情"}
          </button>
        )}
      </div>

      {expanded && (
        <div style={{ marginTop: 10 }}>
          {task.error && (
            <div style={{ padding: "6px 10px", backgroundColor: "#fef2f2", border: "1px solid #fecaca", borderRadius: 4, fontSize: 13, color: "#991b1b", marginBottom: 8 }}>
              错误: {task.error}
            </div>
          )}

          {task.pr_url && <PRPanel taskId={task.task_id} prUrl={task.pr_url} />}

          {task.memories.length > 0 && (
            <div style={{ marginTop: 8 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: "#64748b", marginBottom: 4 }}>知识沉淀</div>
              {task.memories.map((m, i) => (
                <div key={i} style={{ fontSize: 12, color: "#475569", padding: "3px 0" }}>
                  · {m.memory_title}
                </div>
              ))}
            </div>
          )}

          {task.parent_task_id && (
            <div style={{ marginTop: 8, fontSize: 12, color: "#94a3b8" }}>
              父任务: <code style={{ fontSize: 11 }}>{task.parent_task_id.slice(0, 8)}…</code>
            </div>
          )}
        </div>
      )}
    </div>
  )
}
