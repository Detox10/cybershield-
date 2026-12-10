# Current Repository State

## Directory Tree (Simplified)
```
node_modules/
prisma/
agent/
.git/
out/
src/
src-tauri/
docs/
scripts/
```

## Dependency Inventory
**Frontend**: Next.js (14.2.24), React (18.3.1), Tauri API (2.12.0), TailwindCSS, Radix UI, Zustand, React Query.
**Backend (Node Legacy)**: Prisma (5.14.0), Axios.
**Backend (Rust)**: tauri (2.12.0), rusqlite (0.31.0), sysinfo (0.30), chrono (0.4.38), serde.

## Large Files
- `next-swc.win32-x64-msvc.node`
- `libquery_engine.pyd`
- `query_engine-windows.dll.node`
- `schema-engine-windows.exe`
- `cli.win32-x64-msvc.node`

## Secret / Config Files
- `C:\Users\bawan\cybershield\.env` (Contains Legacy POSTGRES, REDIS, VT, GEMINI keys)
- `C:\Users\bawan\cybershield\agent\authToken.json` (Legacy device enrollments)

## Legacy Code
Located in `src/legacy-api-reference/` and `agent/`. These are retained for migration reference and do not run in production.

## Mock / Demo Code
All mock data (`Math.random`, seeded arrays) have been removed from the active UI (`page.tsx`, flows, dashboards) and isolated to legacy routes or demo detonation models (`SandboxDetonationModal`).

## API Dependencies
- Gemini / VirusTotal / Redis / PostgreSQL are isolated inside `src/legacy-api-reference/`. No production UI component fetches them.

## Native Code
Native Tauri codebase exists at `src-tauri/src/`. It contains skeleton IPC handlers for Network, Services, and Windows Events.

## Database Code
The frontend attempts to use SQLite via `rusqlite` invoked over Tauri. The legacy code uses `prisma` over PostgreSQL.

## Test Inventory
Currently absent for native workflows.
