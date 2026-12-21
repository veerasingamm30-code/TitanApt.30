# TitanApt → Cloudflare migration plan

**Status: PLANNING ONLY — nothing has been migrated, pushed, or deployed.**

This document records the Phase 1 audit and the Phase 2 Cloudflare-only
architecture so that Phase 3 (code changes + push) and Phase 4 (deploy) can be
executed later without redoing the analysis.

- Audit date: 2026-12-19
- Repository: `veerasingamm30-code/TitanApt.VS`, branch `main`
- Audited commit: `86df7dc76b6c8626342d97c40fa94300d0aae2ed`
- Sources: GitHub MCP (repo inspection), Cloudflare MCP (`docs` lookups), local
  read-only file inspection. No CLI, terminal, shell, browser automation, Git
  command, or other MCP server was used.

---

## 1. Target architecture

**One Cloudflare Worker running the existing Express API, plus Workers Static
Assets serving the built React SPA — same origin, one domain, no proxy.**

```
Browser ──► *.workers.dev (or custom domain)
              │
              ├─ /assets/*, index.html   → Workers Static Assets (SPA)
              ├─ /api/*, /health/*       → Worker (Express app)
              │                             ├─ D1  (Prisma via @prisma/adapter-d1)
              │                             └─ avatars stored in DB (BLOB)
              └─ everything else         → SPA fallback (not_found_handling)
```

Why this shape:

- The SPA already calls the API with **relative `/api/*`**
  (`apps/web/src/lib/api.ts`), so putting both on one origin keeps session and
  CSRF cookies first-party and removes CORS entirely.
- Cloudflare documents Express on Workers (`nodejs_compat`) and ships an
  Express + D1 tutorial.
- Cloudflare documents Prisma + D1 via the `@prisma/adapter-d1` driver adapter
  (supported since Prisma 5.12; this repo is on 6.19.3).
- Avatars are already stored in the database (`UserProfile.avatarData`) and
  served from it first, so **R2 is not required**.

### Rejected alternatives

| Option | Why rejected |
|---|---|
| Hyperdrive + external PostgreSQL | Cloudflare has no native managed Postgres; Hyperdrive needs an external DB host, which is a prohibited third-party provider. |
| Cloudflare Pages + proxy to Vercel/Render | Prohibited (no forwarding traffic to external hosts). Cloudflare `_redirects` cannot proxy external domains either. |
| Cloudflare Pages Functions | Superseded: the API must run on Cloudflare, not be proxied. |

---

## 2. Phase 1 audit summary

### 2.1 What is portable as-is

| Area | Finding |
|---|---|
| Frontend | Vite 6 + React 19 + React Router 7 SPA. **Zero external resources** — no CDN, fonts, analytics, or third-party APIs (verified by scanning all `apps/web` source). |
| API shape | Express 4 ESM, 14 routers, standard middleware chain. |
| Crypto | `node:crypto` (sha256 session hashing, `randomBytes`, `timingSafeEqual`) — 🟢 supported on Workers. |
| ORM logic | Prisma Client query logic, relations, transactions — portable via the D1 driver adapter. |
| Outbound calls | **None.** No webhooks, OAuth, email sending, or external APIs anywhere in `apps/api/src`. |
| Secrets in repo | None found. `.env` is gitignored and was never read. |

### 2.2 Hosting-dependency inventory (complete)

| File | Dependency | Planned action |
|---|---|---|
| `netlify.toml` | Netlify build + `/api/*` → `titanapt-api.vercel.app` | Remove at cutover |
| `apps/web/vercel.json` | Vercel rewrites → `titanapt-api.vercel.app` | Remove at cutover |
| `apps/api/vercel.json` | Vercel build command | Remove at cutover |
| `render.yaml` | Render web service + `titanapt-db` PostgreSQL | Remove at cutover |
| `CYCLE_K_DEPLOYMENT_READINESS.md` | Historical text naming Railway/Vercel/Netlify | Update docs |
| `README.md` § Production | Generic PostgreSQL hosting instructions | Update docs |
| `functions/api/[[path]].ts` | **Prohibited** Pages Function proxying to Vercel | **Content removed**; file must be deleted |
| `netlify.toml` (local edit) | Added `[functions]` dir for the above | **Reverted** to committed state |

No other hosting references exist in the repository.

### 2.3 Database inventory

- Provider `postgresql`, Prisma **6.19.3**, **28 models**, **13 enums**,
  **7 committed migrations** (all PostgreSQL DDL).
- **13 `$transaction` sites** — 8 interactive (`admin` ×3, `practice`,
  `progress`, `auth` register) and 5 batch-array (`study` ×4, `pdfImport`, `seed`).
- **1 raw query**: `SELECT 1 AS ok` (portable).
- **2 PostgreSQL array columns**: `Question.companyTags`, `Company.topicSlugs`.
- `Json` columns ×12; `Bytes` column `UserProfile.avatarData`.

### 2.4 Auth inventory

- `@node-rs/argon2` (argon2id, `memoryCost 19456`, `timeCost 2`, `parallelism 1`)
  plus a dummy-hash path for timing equalization.
- DB-backed sessions: 32 random bytes, **only SHA-256 stored**, 7-day rolling
  expiry, `ta_session` cookie (`httpOnly`, `sameSite=lax`, `secure` in prod).
- CSRF double-submit cookie `ta_csrf` + `X-CSRF-Token`.
- Roles `LEARNER/REVIEWER/ADMIN`; `helmet` CSP; credentialed CORS; four
  `express-rate-limit` instances.

### 2.5 Environment variables

`DATABASE_URL` (required), `TEST_DATABASE_URL`, `NODE_ENV`, `PORT`,
`WEB_ORIGIN`, `COOKIE_SECURE`, `TRUST_PROXY`, `ADMIN_EMAIL`, `ADMIN_PASSWORD`,
`ADMIN_DISPLAY_NAME`, `AUTO_SEED_ADMIN`, `WEB_DIST_DIR`, `UPLOAD_DIR`,
`NO_REPEAT_DAYS`, `WEAK_AREA_MIN_ATTEMPTS`, `WEAK_AREA_THRESHOLD`.

---

## 3. Required code changes (P1–P10)

These are **not optional**. `wrangler.jsonc` alone does not make the app deployable.

| # | Change | Files | Severity |
|---|---|---|---|
| **P1** | Replace `@node-rs/argon2` (native `.node` addon) with a **Workers-compatible argon2id implementation (WASM) using the identical parameters** (m=19456, t=2, p=1) so existing password hashes keep verifying. *Do **not** switch to PBKDF2/scrypt — that would invalidate every existing password and force a reset.* | `apps/api/src/lib/password.ts` | 🔴 Critical |
| **P2** | Prisma Migrate does **not** support D1. Replace `prisma migrate dev/deploy` with `wrangler d1 migrations apply`; regenerate DDL for SQLite. | `package.json`, `d1/migrations/*` | 🔴 Critical |
| **P3** | Convert the 2 PostgreSQL array columns to JSON text, and adjust any read/write of them. | `prisma/schema.prisma`, `routes/*` | 🟠 High |
| **P4** | Confirm Prisma's SQLite handling of the 13 enums during migration (cannot be pre-verified with the permitted MCPs). | `prisma/schema.prisma` | 🟠 Verify |
| **P5** | `pdfjs-dist` uses `require.resolve('pdfjs-dist/package.json')` + a filesystem font directory — will not resolve in a bundled Worker. Rework or remove these admin/lesson code paths. | `routes/admin.ts`, `routes/learning.ts`, `services/pdfImport.ts` | 🟠 High (admin-only) |
| **P6** | Remove `fs.mkdirSync/writeFileSync/rmSync` avatar writes (DB blob is already primary and sufficient). | `routes/auth.ts` | 🟡 Medium |
| **P7** | `env.ts` calls `process.exit(1)` and reads `.env` via `dotenv` + `fs.readFileSync`. Replace with thrown errors + Worker bindings/secrets. | `apps/api/src/env.ts` | 🟡 Medium |
| **P8** | **`express-rate-limit` is in-memory per isolate.** Workers isolates are ephemeral and distributed, so login/signup rate limits would **not** be global — a security regression. Replace with Cloudflare WAF rate-limiting rules or Durable Objects. | `middleware/rateLimits.ts` | 🔴 Critical (security) |
| **P9** | Remove the `express.static` + SPA catch-all block (Workers Static Assets handles it). | `apps/api/src/app.ts` | 🟢 Low |
| **P10** | Client IP must come from `CF-Connecting-IP` instead of `TRUST_PROXY`/`req.ip`. | `middleware/rateLimits.ts`, `env.ts` | 🟡 Medium |

Plus the new Worker entrypoint `apps/api/src/worker.ts` (referenced by
`wrangler.jsonc`, does not exist yet) that mounts the Express `app` and returns
`env.ASSETS.fetch(request)` for non-API paths.

**Untouched by design:** all route logic, CSRF design, session design, Prisma
query logic, the React app, seed data, and the existing test suite.

---

## 4. D1 feasibility — the five required analyses

### 4.1 Compatibility problems

See P1–P10 above. Summary of blockers:

1. **Native argon2 addon** — Workers runs V8 isolates with no native-addon
   loading; Cloudflare's Node compat page lists JS APIs only, and Wrangler's
   docs prescribe module aliasing for "packages that do not work on Workers".
   **Every existing password hash depends on this.** Final confirmation
   requires a deploy test (P1 verification in Phase 6).
2. **Prisma Migrate unsupported for D1** (Cloudflare docs: *"Prisma Migrate
   does not support D1 yet, so you cannot follow the default migration
   workflows using `prisma migrate dev` or `prisma db push`"*).
3. **2 array columns** not representable in SQLite.
4. **13 enums** — verify Prisma/SQLite behaviour during migration.
5. **`pdfjs-dist` filesystem + `require.resolve`** in a bundled Worker.
6. **In-memory rate limiting** is not global on Workers (P8).

### 4.2 Required code changes

See §3 (P1–P10).

### 4.3 Can existing production data be migrated accurately?

**Not verified, and not possible with the permitted MCPs.**

Production data lives in Render's `titanapt-db` (PostgreSQL 17 per
`render.yaml`) and/or the Vercel-side database. **Neither GitHub MCP nor
Cloudflare MCP can connect to an external PostgreSQL instance**, so no row can
be exported, counted, or validated by this workflow. No row counts, sizes, or
data-presence claims are made anywhere in this document.

What can be said from the schema alone:

- The model is fully relational with FKs, composite uniques, and 7 ordered
  migrations — mechanically convertible to SQLite.
- `cuid()` IDs, `DateTime`, `Bytes`, and `Json` round-trip; the only lossy
  *shape* change is the 2 array columns (→ JSON text, with no value loss if
  serialised correctly).
- Unknowns that only an export can answer: row counts, orphaned rows, and any
  `Restrict` FK violations that would block import.

### 4.4 Migration + rollback plan (requires explicit approval)

**Plan A — migrate existing data (needs a dump supplied by the owner):**

1. Owner supplies a `pg_dump` of the production database (cannot be fetched
   with the permitted MCPs).
2. Convert PG DDL → SQLite DDL; generate D1 migration files; apply to a **new**
   D1 database.
3. Import in FK order (`User → UserProfile/Session → Topic → Lesson/Question → …`),
   using `PRAGMA defer_foreign_keys` where required.
4. Verify: per-table row counts vs. source; spot-check password verification for
   N users; confirm sessions.
5. Deploy to a staging route; run the full Phase 6 test suite.
6. **Rollback:** production PostgreSQL is only ever read, never written; the old
   hosts stay up until cutover; the D1 database can be deleted (7-day undelete
   window). Zero data loss by construction.

**Plan B — fresh start, no data migration (lower risk):**

1. New empty D1 database; apply the converted schema.
2. Run the existing idempotent `prisma/seed.ts` (the repo ships
   `prisma/data/*.json` — topics, lessons, questions, companies, mocks).
3. Existing user accounts and sessions are **not** carried over; users re-register.
4. **Rollback:** delete the D1 database. Original data remains untouched.

**Neither plan may start without explicit approval.**

---

## 5. Phase 3 checklist (pending GitHub write access)

- [x] Remove prohibited Vercel proxy content from `functions/api/[[path]].ts`
- [ ] **Delete** `functions/api/[[path]].ts` and the empty `functions/` directory
      *(no local delete tool available in the permitted toolset)*
- [x] Revert the local `netlify.toml` edit (byte-identical to commit `86df7dc`)
- [x] Add `wrangler.jsonc`
- [x] Add `docs/CLOUDFLARE_MIGRATION.md`
- [x] Update `README.md` production section
- [ ] Apply P1–P10 code changes + create `apps/api/src/worker.ts`
- [ ] Remove `netlify.toml`, `apps/web/vercel.json`, `apps/api/vercel.json`,
      `render.yaml` — **only at cutover**, after confirming the new host works
- [ ] Secret review of every modified file before push
- [ ] Commit + push to `main`, record old/new SHAs

### Blocker

**GitHub MCP writes fail with HTTP 403 "Resource not accessible by personal
access token"** on both `push_files` (POST `/git/trees`) and
`create_or_update_file`, despite `get_me` confirming the identity is the repo
owner (`veerasingamm30-code`). The token needs `contents: write`
(fine-grained) or `repo` (classic) scope. Until then nothing can be pushed.

---

## 6. Phase 6 verification plan (post-deploy)

Frontend loads; HTTPS/SSL; SPA deep links; API responds; DB read + write;
register; login; session persistence across reloads; profile + avatar upload;
practice/mock/study flows; static assets; API error handling; env vars present;
no Vercel/Render/Netlify dependency; no secrets in GitHub; no critical runtime
errors. Each check recorded as Passed / Failed / Not verified with evidence.

Note: a pre-existing outage was observed during the audit —
`titanapt-api.vercel.app` returned HTTP 500 `FUNCTION_INVOCATION_FAILED` on
every route and `titanapt.onrender.com/health/live` returned HTTP 503
(Render "Application loading") at 13:23–13:27 UTC on 2026-12-19. This is
informational only; those hosts are out of scope for the Cloudflare target.

---

## 7. Restrictions observed

- Only GitHub MCP and Cloudflare MCP were used. No other MCP server, CLI,
  terminal, shell, browser automation, Git command, or external API.
- No Vercel, Render, Netlify, Railway, Supabase, Firebase, AWS, Azure, Google
  Cloud, or other third-party hosting API was called.
- No deployment proxy to any external host was created (the previously prepared
  one has had its content removed).
- No domain was purchased, registered, or transferred.
- No production data was read, migrated, overwritten, or deleted.
- `.env` was never read; no secrets were exposed.
- No OpenCode config was modified; no tools were installed.
