# Talabat Mart Facilities

Weekly fire-safety inspections and equipment maintenance (cooling, air conditioning and other departments) for Talabat Mart stores: technicians inspect from their phones (Android app or installed web app, works offline), admins manage stores, equipment, issues and users from a laptop. Arabic (RTL) and English, light and dark.

| Part | Technology |
|---|---|
| Web app / PWA | React 18 · TypeScript · Vite · Tailwind · TanStack Query · Zod |
| Backend | Supabase: Postgres + Row Level Security, RPCs, Auth, two Edge Functions |
| Android | Capacitor 6 (APK/AAB built by GitHub Actions) |
| iPhone | Installable PWA (Safari → Share → Add to Home Screen) |

## Quick start (development)
```bash
npm ci
cp .env.example .env    # a separate TEST project; without it the app runs with no database
npm run dev
```
A build reaches the production database only on Cloudflare's `main` branch or with `APP_ENV=production` (`src/lib/buildTarget.ts`). Pull-request previews, CI and local builds have no database; to sign in on a preview, create a separate Supabase project and set `VITE_SUPABASE_URL` and `VITE_SUPABASE_ANON_KEY` as build variables (the production project is refused there). `/version.json` says which one a site uses.

Quality gates: `npm run lint && npm run typecheck && npm test && npm run build && npx playwright test`.

## Repository map
```
src/                     React app (pages/admin, pages/tech, lib, components)
supabase/migrations/     Versioned SQL (schema, RLS + RPCs, master data)
supabase/setup_all.sql   All migrations in one file, for a NEW EMPTY project (generated; refuses a project in use)
supabase/functions/      Edge Functions admin-users and pin-login (both use the service key; nothing else does)
scripts/                 build_master_seed.py (Excel → master-data SQL, never reads PINs)
tests/sql                RLS / RPC security tests (plain Postgres)
tests/e2e                Playwright functional + responsive tests (5–7 device sizes)
android/                 Capacitor Android project
docs/                    Audit, architecture, security, deployment, test report
```

Start here: **docs/DEPLOYMENT_GUIDE.md**.
