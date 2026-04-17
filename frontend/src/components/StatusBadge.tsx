import type { TaskStatus } from "../types"

const labels: Record<TaskStatus, string> = {
  in_progress: "进行中",
  completed: "已完成",
  failed: "失败",
  stale: "超时",
}

const colors: Record<TaskStatus, string> = {
  in_progress: "#2563eb",
  completed: "#16a34a",
  failed: "#dc2626",
  stale: "#d97706",
}

interface Props {
  status: TaskStatus
}

export function StatusBadge({ status }: Props) {
  return (
    <span
      style={{
        display: "inline-block",
        padding: "2px 8px",
        borderRadius: 12,
        fontSize: 12,
        fontWeight: 600,
        color: "#fff",
        backgroundColor: colors[status],
        lineHeight: "1.4",
      }}
    >
      {labels[status]}
    </span>
  )
}
