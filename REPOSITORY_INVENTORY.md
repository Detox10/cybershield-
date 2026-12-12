# REPOSITORY INVENTORY

## Active Runtime Code
- src-tauri/ (Rust native backend)
- src/ (Next.js/React frontend codebase)

## Legacy / Reference Code
- src/legacy-api-reference/ (Isolated Next.js API routes, previously in src/app/api)
- gent/ (Node.js legacy agent code)

## Build Artifacts / Generated Files
- out/ (Static frontend build)
- .next/ (Next.js build cache)
- 
ode_modules/ (Frontend dependencies)
- gent/node_modules/ (Legacy agent dependencies)

## Secrets / Config
- .env
- gent/authToken.json
- prisma/ (Database schema / migrations)

## Temporary / Disposable
- ustup-init.exe (Downloaded for toolchain repair)
- TOOLCHAIN_DIAGNOSTIC.md (Diagnostic output)
