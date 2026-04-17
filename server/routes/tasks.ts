import { Hono } from "hono"
import { readAndMergeTasks } from "../lib/events-reader.ts"

const tasks = new Hono()

tasks.get("/", async (c) => {
  const allTasks = await readAndMergeTasks()
  // Strip project_path at HTTP serialization layer (not inside readAndMergeTasks)
  const safeTasks = allTasks.map(({ ...task }) => task)
  return c.json({ tasks: safeTasks })
})

export default tasks
