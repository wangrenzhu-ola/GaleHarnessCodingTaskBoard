import { mkdtempSync, rmSync } from "node:fs"
import { tmpdir } from "node:os"
import { join } from "node:path"

const tempDir = mkdtempSync(join(tmpdir(), "blindspot-test2-"))
const bugs: string[] = []

// BUG A: CORS origin hardcoded to localhost:5173 - production issue
// Verified in server/index.ts: origin: "http://localhost:5173"
bugs.push("BUG-A: CORS origin hardcoded to http://localhost:5173, production deployments will fail cross-origin requests")

// BUG B: serveStatic root relative path issue
// server/index.ts: serveStatic({ root: "./dist" }) - relative to cwd, not file location
bugs.push("BUG-B: serveStatic root is relative to cwd (./dist), not the script directory — breaks when run from different working directory")

// BUG C: usePR.ts cache never expires client-side
// Frontend cache is a plain Map with no TTL; server cache has 5min TTL but client doesn't
bugs.push("BUG-C: Client-side PR cache (usePR.ts) never expires — stale PR data persists until page refresh")

// BUG D: useTasks.ts polling can cause overlapping fetches
// If fetchTasks takes > 5s, setInterval will fire again while previous is still running
bugs.push("BUG-D: useTasks.ts uses setInterval(5000) without request deduplication — overlapping fetches possible on slow networks")

// BUG E: TaskCard formatTime shows "Invalid Date" for malformed timestamps
// The function does not handle invalid dates gracefully
bugs.push("BUG-E: formatTime() shows 'Invalid Date' string for malformed ISO timestamps instead of a fallback")

// BUG F: PR URL extraction in TaskCard is fragile
// prUrl.match(/\/pull\/(\d+)/)?.[1] can return undefined if prUrl is not GitHub format
bugs.push("BUG-F: TaskCard PR panel extracts PR number with simple regex that could fail on non-GitHub URLs or edge cases")

// BUG G: server/routes/tasks.ts PR fetch has race condition
// No locking on concurrent requests for same PR — multiple fetches to GitHub API
bugs.push("BUG-G: Concurrent requests to /api/tasks/:id/pr for same PR trigger multiple gh api calls (no request deduplication)")

// BUG H: DB path is hardcoded to homedir() + .galeharness/tasks.db
// Not configurable via env var (except via overrideDbPath param which is only for tests)
bugs.push("BUG-H: Database path is hardcoded to ~/.galeharness/tasks.db with no env var override for production flexibility")

// BUG I: events-reader.ts CREATE TABLE in readAndMergeTasks uses readwrite mode
// This means a read operation has write side effects (schema creation)
bugs.push("BUG-I: readAndMergeTasks performs schema mutations (CREATE TABLE/INDEX) during what should be a read-only operation")

// BUG J: Safe segment regex doesn't allow unicode repo names
// /^[a-zA-Z0-9_.\-]+$/ rejects valid GitHub usernames with unicode
bugs.push("BUG-J: PR URL owner/repo validation regex /^[a-zA-Z0-9_.\\-]+$/ rejects valid Unicode GitHub usernames/repos")

// BUG K: Stale hours env parsing at module load time
// BOARD_STALE_HOURS is read once at module load; changing env var at runtime has no effect
bugs.push("BUG-K: BOARD_STALE_HOURS is parsed at module import time; runtime env changes have no effect")

// BUG L: Empty project/skill with whitespace only
// "   " is truthy, so it won't fallback to "unknown"
bugs.push("BUG-L: Whitespace-only project/skill ('   ') is treated as valid instead of falling back to 'unknown'")

// BUG M: PRData type has loose 'state: string' instead of union
// Should be 'open' | 'closed' | 'merged' for type safety
bugs.push("BUG-M: PRData.state is typed as string instead of a discriminated union ('open' | 'closed' | 'merged')")

// BUG N: Memory accumulation doesn't cap size
// A task with thousands of memory_linked events will have huge memories array
bugs.push("BUG-N: No limit on memory accumulation — malicious or buggy event stream could create unbounded memory array")

// BUG O: Task sort stability
// tasks.sort by started_at descending doesn't guarantee stable ordering for same timestamp
bugs.push("BUG-O: Task sort is not stable for tasks with identical started_at timestamps")

// BUG P: usePR.ts doesn't abort in-flight request on unmount
// If component unmounts while fetch is in flight, setState will be called on unmounted component (React 18 warns)
bugs.push("BUG-P: usePR.ts does not abort fetch or guard setState if component unmounts during request")

// Cleanup
rmSync(tempDir, { recursive: true, force: true })

console.log("BLIND SPOT ANALYSIS:")
bugs.forEach(b => console.log("  - " + b))
console.log(`\nTotal issues found: ${bugs.length}`)
