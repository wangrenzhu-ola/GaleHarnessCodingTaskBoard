import { StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { useTasks } from "./hooks/useTasks"
import { TaskList } from "./components/TaskList"

function App() {
  const { tasks, loading, error } = useTasks()

  return (
    <div style={{
      maxWidth: 900,
      margin: "0 auto",
      padding: "24px 20px",
      fontFamily: "-apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif",
    }}>
      <header style={{ marginBottom: 28 }}>
        <h1 style={{ margin: 0, fontSize: 22, fontWeight: 700, color: "#0f172a" }}>
          GaleHarness 任务看板
        </h1>
        <p style={{ margin: "6px 0 0", fontSize: 13, color: "#94a3b8" }}>
          记录所有项目的 gh: 技能执行情况 · 每 5 秒自动刷新
          {error && <span style={{ color: "#dc2626", marginLeft: 12 }}>⚠ {error}</span>}
        </p>
      </header>

      {loading ? (
        <div style={{ textAlign: "center", padding: "60px 0", color: "#94a3b8" }}>加载中...</div>
      ) : (
        <TaskList tasks={tasks} />
      )}
    </div>
  )
}

const root = document.getElementById("root")!
createRoot(root).render(
  <StrictMode>
    <App />
  </StrictMode>
)
