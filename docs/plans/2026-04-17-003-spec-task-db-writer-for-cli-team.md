---
title: "Spec: tasks.db Writer for GaleHarnessCLI"
date: 2026-04-17
type: spec
status: active
audience: CLI Team
---

# Spec: tasks.db Writer for GaleHarnessCLI

> **目标读者：** GaleHarnessCLI 团队  
> **背景：** Task Board（`GaleHarnessCodingTaskBoard` repo）已完成读取端实现。本方案定义 CLI 侧的写入职责、Schema 契约、并发控制、错误处理与测试要求，供 CLI 团队据此实现写入模块。

---

## 1. 架构定位

- **Board 端：** 只读 Web UI，不持有写入代码，不回写 `tasks.db`
- **CLI 端：** 负责在 `gh:` 技能生命周期关键点写入 `task_events` 表
- **存储：** 本地 SQLite (`~/.galeharness/tasks.db`)，单文件、零外部依赖
- **并发模型：** 多进程安全（WAL 模式），支持同时存在多个 CLI 进程和 board 读进程

---

## 2. Schema 契约（必须与 Board 端严格一致）

Board 端执行以下 `CREATE TABLE/INDEX IF NOT EXISTS`（见 `server/lib/events-reader.ts`）。CLI 写入模块应依赖相同的 schema，**不要**引入额外的列或表，除非同步修改 board 端。

```sql
CREATE TABLE IF NOT EXISTS task_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  task_id TEXT NOT NULL,
  event_type TEXT NOT NULL,
  timestamp TEXT NOT NULL,
  project TEXT,
  project_path TEXT,
  skill TEXT,
  title TEXT,
  parent_task_id TEXT,
  error TEXT,
  pr_url TEXT,
  pr_number INTEGER,
  memory_id TEXT,
  memory_title TEXT
);

CREATE INDEX IF NOT EXISTS idx_task_events_task_id ON task_events(task_id);
CREATE INDEX IF NOT EXISTS idx_task_events_timestamp ON task_events(timestamp);
```

**关键约定：**
- `id` 为自增主键，board 读取端不依赖它，但保留可使调试和清理更方便
- 所有新增事件均为 **INSERT**，**不允许 UPDATE/DELETE** 已有事件。Board 的 `mergeEvents` 逻辑基于 Append-Only 假设
- `timestamp` 必须是 **ISO 8601** 格式（建议：`new Date().toISOString()`）

---

## 3. 事件类型与触发时机

| `event_type` | 触发时机 | 写入方 |
|---|---|---|
| `skill_started` | **技能实际开始执行前**（初始化上下文之后，核心逻辑之前） | CLI dispatcher / skill wrapper |
| `skill_completed` | **技能成功结束后**（正常退出前最后一步） | CLI dispatcher / skill wrapper |
| `skill_failed` | **技能异常退出时**（catch 块内，或进程信号中断时） | CLI dispatcher / skill wrapper |
| `pr_linked` | PR URL/编号被确认时（可能在技能执行中或执行后由用户补充） | CLI dispatcher 或 PR 相关子命令 |
| `memory_linked` | HKTMemory 条目成功写入后 | CLI dispatcher 或 memory 工具层 |

### 3.1 `skill_started` 的精确触发点

应在以下步骤完成后、技能主逻辑开始前触发：

1. `task_id` 已生成
2. `project` / `project_path` / `skill` 已解析
3. `title` 已确定（优先取用户输入的 feature/topic；若无，取 skill 名 + 时间戳）

**建议代码位置（伪代码）：**

```ts
const taskId = generateTaskId();
const context = await buildSkillContext(args);

// ← 在这里写 skill_started
await taskWriter.write({
  event_type: "skill_started",
  task_id: taskId,
  timestamp: new Date().toISOString(),
  project: context.project,
  project_path: context.projectPath,
  skill: context.skillName,
  title: context.title,
  parent_task_id: context.parentTaskId, // 可选
});

try {
  await runSkillCore(context);
  // ← 在这里写 skill_completed
  await taskWriter.write({ event_type: "skill_completed", task_id: taskId, timestamp: new Date().toISOString() });
} catch (err) {
  // ← 在这里写 skill_failed
  await taskWriter.write({
    event_type: "skill_failed",
    task_id: taskId,
    timestamp: new Date().toISOString(),
    error: err instanceof Error ? err.message : String(err),
  });
}
```

### 3.2 `skill_failed` 的覆盖场景

必须覆盖以下失败路径：
- 技能执行抛出异常
- 超时中断
- 进程收到 `SIGINT` / `SIGTERM`（尽最大努力写入）
- 用户手动取消

**信号中断处理建议：**

```ts
let taskId: string | null = null;

process.on("SIGINT", async () => {
  if (taskId) {
    await taskWriter.writeSafe({
      event_type: "skill_failed",
      task_id: taskId,
      timestamp: new Date().toISOString(),
      error: "Interrupted by user (SIGINT)",
    });
  }
  process.exit(130);
});
```

> **注意：** Node.js/Bun 的 `process.on("SIGINT")` 是同步的。如果需要在 handler 中执行异步 DB 写入，必须使用同步的 SQLite API（见第 6 节）。

### 3.3 `pr_linked` 触发时机

PR 关联事件可能在两种时机产生：
1. **技能执行中：** `gh:work` 等技能在内部创建了 PR，可直接提取 PR URL
2. **技能执行后：** 用户在后续会话中通过 `gh pr create` 手动创建 PR，此时需要一种机制补写 `pr_linked`

**建议实现：**
- 若技能内部已知 PR URL（如 `gh:work` 调用 `gh pr create` 后拿到 URL），在同一进程内立即写入 `pr_linked`
- 若 PR 在技能结束后才创建，CLI 可提供一条隐性规则：在执行任何 `gh:` 技能前，扫描当前分支是否存在 open PR，若存在则自动补写一条 `pr_linked`（幂等：同一 `task_id` + `pr_url` 组合可重复写入，board 端取 last-write-wins）

### 3.4 `memory_linked` 触发时机

当 HKTMemory 存储成功返回 `memory_id` 和 `memory_title` 时，立即写入：

```ts
const memory = await hktMemory.store(content, title);
await taskWriter.write({
  event_type: "memory_linked",
  task_id: currentTaskId,
  timestamp: new Date().toISOString(),
  memory_id: memory.id,
  memory_title: memory.title,
});
```

---

## 4. 字段映射详表

### 4.1 通用字段（所有事件必填）

| 字段 | 类型 | 来源 | 约束 |
|---|---|---|---|
| `task_id` | `string` | 由 CLI 在 `skill_started` 时生成，后续事件复用 | UUID v4 或 `crypto.randomUUID()`，长度 ≤ 64 |
| `event_type` | `string` | 固定枚举值 | 必须是 5 个合法值之一 |
| `timestamp` | `string` | `new Date().toISOString()` | ISO 8601 |

### 4.2 按事件类型的选填字段

#### `skill_started`

| 字段 | 来源 | 说明 |
|---|---|---|
| `project` | `git remote get-url origin` 的 repo 名 | 失败时回退到当前目录 basename |
| `project_path` | `process.cwd()` 的绝对路径 | 用于 board 展示项目分组，**不暴露给浏览器** |
| `skill` | 当前执行的 skill 标识 | 如 `gh:brainstorm`、`gh:work`、`gh:plan` |
| `title` | 用户参数或自动生成 | 优先取 `$ARGUMENTS` 或用户 prompt 的前 80 个字符；为空时回退到 `${skill} @ ${timestamp}` |
| `parent_task_id` | 上下文继承或用户显式指定 | 见第 7 节 |

#### `skill_completed`

除通用字段外，**不携带任何额外字段**（保持最小化）。

#### `skill_failed`

| 字段 | 来源 | 说明 |
|---|---|---|
| `error` | `Error.message` 或 `String(err)` | 截取前 500 字符，避免写入超大堆栈 |

#### `pr_linked`

| 字段 | 来源 | 说明 |
|---|---|---|
| `pr_url` | `gh pr view --json url` 或技能内部返回 | 完整 URL，如 `https://github.com/org/repo/pull/42` |
| `pr_number` | URL 中提取或 `gh` CLI 返回 | 整数 |

#### `memory_linked`

| 字段 | 来源 | 说明 |
|---|---|---|
| `memory_id` | HKTMemory store 返回值 | 如 `mem-2026-04-17-abc123` |
| `memory_title` | HKTMemory store 返回值 | 记忆条目标题 |

---

## 5. task_id 生成策略

- **格式：** UUID v4（`crypto.randomUUID()`）
- **生命周期：** 一次 `skill_started` 对应一个 `task_id`，该任务的所有后续事件共享同一 `task_id`
- **持久化：** 建议将 `task_id` 写入当前 CLI session 的内存上下文，确保 `skill_completed` / `skill_failed` 能正确关联
- **幂等性：** 同一进程内如果由于重试导致多次 `skill_started`，每次应生成新的 `task_id`（board 端会把它们视为不同任务，这是可接受的）

---

## 6. 并发控制与事务策略

### 6.1 WAL 模式（必须启用）

SQLite 默认的 rollback journal 模式在多进程并发写入时容易遇到 `SQLITE_BUSY`。必须启用 WAL：

```ts
// 每次打开 DB 后执行
PRAGMA journal_mode = WAL;
```

WAL 模式允许一个写进程和多个读进程并发工作，满足 board 读取和多个 CLI 进程同时写入的场景。

### 6.2 写入接口设计（推荐）

建议封装一个轻量级的 `TaskWriter` 模块：

```ts
import { Database } from "bun:sqlite";
import { homedir } from "node:os";
import { join, dirname } from "node:path";
import { mkdirSync } from "node:fs";

const DB_DIR = join(homedir(), ".galeharness");
const DB_PATH = join(DB_DIR, "tasks.db");

export interface TaskEventRow {
  task_id: string;
  event_type: "skill_started" | "skill_completed" | "skill_failed" | "pr_linked" | "memory_linked";
  timestamp: string;
  project?: string;
  project_path?: string;
  skill?: string;
  title?: string;
  parent_task_id?: string;
  error?: string;
  pr_url?: string;
  pr_number?: number;
  memory_id?: string;
  memory_title?: string;
}

export class TaskWriter {
  private db: Database;

  constructor() {
    mkdirSync(DB_DIR, { recursive: true });
    this.db = new Database(DB_PATH, { create: true });
    this.db.run("PRAGMA journal_mode = WAL;");
    this.ensureSchema();
  }

  private ensureSchema() {
    this.db.run(`
      CREATE TABLE IF NOT EXISTS task_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        task_id TEXT NOT NULL,
        event_type TEXT NOT NULL,
        timestamp TEXT NOT NULL,
        project TEXT,
        project_path TEXT,
        skill TEXT,
        title TEXT,
        parent_task_id TEXT,
        error TEXT,
        pr_url TEXT,
        pr_number INTEGER,
        memory_id TEXT,
        memory_title TEXT
      )
    `);
    this.db.run(`CREATE INDEX IF NOT EXISTS idx_task_events_task_id ON task_events(task_id)`);
    this.db.run(`CREATE INDEX IF NOT EXISTS idx_task_events_timestamp ON task_events(timestamp)`);
  }

  write(row: TaskEventRow): void {
    const stmt = this.db.query(`
      INSERT INTO task_events (
        task_id, event_type, timestamp, project, project_path, skill, title,
        parent_task_id, error, pr_url, pr_number, memory_id, memory_title
      ) VALUES (
        $task_id, $event_type, $timestamp, $project, $project_path, $skill, $title,
        $parent_task_id, $error, $pr_url, $pr_number, $memory_id, $memory_title
      )
    `);
    stmt.run({
      $task_id: row.task_id,
      $event_type: row.event_type,
      $timestamp: row.timestamp,
      $project: row.project ?? null,
      $project_path: row.project_path ?? null,
      $skill: row.skill ?? null,
      $title: row.title ?? null,
      $parent_task_id: row.parent_task_id ?? null,
      $error: row.error ?? null,
      $pr_url: row.pr_url ?? null,
      $pr_number: row.pr_number ?? null,
      $memory_id: row.memory_id ?? null,
      $memory_title: row.memory_title ?? null,
    });
    stmt.finalize();
  }

  /** 用于信号中断等必须同步安全的场景 */
  writeSafe(row: TaskEventRow): void {
    try {
      this.write(row);
    } catch (err) {
      console.error("[TaskWriter] Failed to persist task event:", err);
    }
  }

  close(): void {
    this.db.close();
  }
}
```

### 6.3 单连接 vs 多连接

- **推荐：** 每个 CLI 进程持有一个 `TaskWriter` 单例，进程退出前 `close()`
- **避免：** 频繁 `new Database()` / `db.close()`（虽然 SQLite 能承受，但 WAL checkpoint 开销会累积）

### 6.4 忙等待策略

若未来发现 `SQLITE_BUSY`，可在写入层增加重试（指数退避，最多 3 次）：

```ts
for (let i = 0; i < 3; i++) {
  try {
    this.write(row);
    return;
  } catch (err: any) {
    if (err.code === "SQLITE_BUSY" && i < 2) {
      Bun.sleepSync(10 * Math.pow(2, i)); // 10ms, 20ms
      continue;
    }
    throw err;
  }
}
```

---

## 7. parent_task_id 规则（MVP 简化版）

当前 board 的 MVP **不展示任务链**，但 `parent_task_id` 字段已预留。CLI 团队可先用简化规则填充，未来升级 board 时无需改 schema。

**MVP 规则（建议）：**
- 若当前 skill 是由上一个 skill 的上下文直接唤起（例如用户在 `gh:brainstorm` 结束后直接执行 `gh:plan`），则将上一个 skill 的 `task_id` 作为当前 `skill_started` 的 `parent_task_id`
- 若无法确定连续性，则留空

**未来可扩展规则：**
- 同一分支 + 同一 feature/topic + 24 小时内 → 自动链式关联
- 用户在 brainstorm 输出中点击 "Plan this" 按钮时，显式传递 `parent_task_id`

---

## 8. 错误处理与降级策略

### 8.1 写入失败不得阻塞技能执行

`task_events` 写入是**观测性**的，不是业务逻辑的一部分。任何写入异常都必须被捕获，绝不能抛到用户面前或中断技能主流程。

### 8.2 常见异常及处理

| 场景 | 处理策略 |
|---|---|
| `~/.galeharness` 目录不存在 | 自动 `mkdirSync(..., { recursive: true })` |
| `tasks.db` 被 board 锁定（WAL 下极少见） | 重试 3 次；仍失败则静默丢弃并 `console.error` |
| `tasks.db` 文件损坏 | 尝试写入会抛出 SQLiteError；捕获后 `console.error`，不中断 skill |
| 磁盘已满 | 捕获后 `console.error`，不中断 skill |
| `timestamp` 生成异常 | 几乎不可能；若发生用 `new Date().toISOString()` 兜底 |

### 8.3 日志规范

所有写入失败的错误信息应统一前缀，方便用户和开发者排查：

```
[GaleHarness:TaskWriter] Failed to write <event_type> for task <task_id>: <error>
```

---

## 9. 与 Board 端的兼容性保证

为了确保 CLI 写入与 Board 读取永远兼容，双方遵守以下契约：

1. **Schema 追加不变性：** 只新增可选列，不改现有列名/类型；若必须改，双方同步发版
2. **Event type 枚举不变性：** 5 个事件类型是核心协议，新增类型需 board 端先支持
3. **Timestamp ISO 8601：** 双方统一使用 `toISOString()` 生成和解析
4. **Append-only：** CLI 端不执行 UPDATE/DELETE；board 端基于全量事件合并计算最终状态
5. **project_path 隔离：** CLI 端写入真实绝对路径；board 端在 HTTP 响应前剥离该字段，不暴露给浏览器

---

## 10. 测试要求

CLI 团队实现写入模块后，应至少覆盖以下测试：

### 10.1 单元测试

- `TaskWriter.ensureSchema()` 能在空目录下创建 `tasks.db` 和正确 schema
- `write(skill_started)` → 随后用 raw SQL `SELECT` 验证行存在且字段正确
- `write(skill_completed)` 使用与前一条相同的 `task_id`
- `write(skill_failed)` 在异常场景下不抛错（mock 满盘等极端情况）
- WAL 模式已启用：`PRAGMA journal_mode` 返回 `wal`

### 10.2 集成测试（与 Board 联跑）

- CLI 写入 3 个事件后，启动 board 的 `readAndMergeTasks()`，验证返回的任务状态正确
- 并发测试：两个 CLI 进程同时写入不同 `task_id` 的事件，最终 board 能正确合并出所有任务
- 信号中断测试：向正在执行 skill 的进程发送 `SIGINT`，验证 `skill_failed` 事件是否被尽最大努力写入

---

## 11. 交付 Checklist

- [ ] `TaskWriter` 模块实现在 CLI 代码库中（建议路径：`lib/task-writer.ts` 或等效位置）
- [ ] `skill_started` / `skill_completed` / `skill_failed` 已 hook 到所有 `gh:` 技能的执行包装层
- [ ] `pr_linked` 的自动补写机制已实现（或至少已在 `gh:work` 内部触发）
- [ ] `memory_linked` 已在 HKTMemory store 成功回调中触发
- [ ] WAL 模式已启用
- [ ] 所有写入路径都有 try/catch，不阻塞 skill 主流程
- [ ] 单元测试和与 board 的集成测试通过
- [ ] Board 团队已收到最终 schema 确认（无变更则视为一致）

---

## 12. 参考代码

- **Board 读取端：** `server/lib/events-reader.ts`（`GaleHarnessCodingTaskBoard` repo）
- **Board 需求文档：** `docs/brainstorms/gale-harness-task-board-requirements.md`
- **Board 实施计划：** `docs/plans/2026-04-17-002-feat-galeharness-task-board-implementation-plan.md`

如有 schema 变更需求，务必同步通知 Board 团队修改 `events-reader.ts` 和 `server/types.ts`。
