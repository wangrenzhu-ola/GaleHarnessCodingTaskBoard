import { StrictMode } from "react"
import { createRoot } from "react-dom/client"

const root = document.getElementById("root")!
createRoot(root).render(
  <StrictMode>
    <div style={{ padding: "2rem", fontFamily: "sans-serif" }}>
      <h1>GaleHarness 任务看板</h1>
      <p>服务器已启动，前端 UI 正在构建中...</p>
    </div>
  </StrictMode>
)
