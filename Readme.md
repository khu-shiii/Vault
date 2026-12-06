# Vault

Cryptographic document attestation platform using SHA-256 Merkle trees, an immutable hash-chained audit log, and zero-upload client verification.

## Features
- **Hash-only storage**: Files are chunked (256 KB), hashed with domain-separated SHA-256 leaf (`0x00`) and internal node (`0x01`) prefixes into a Merkle tree, and registered. File bytes are never persisted.
- **Browser-side hashing**: `/verify` and document versioning compute SHA-256 and Merkle leaf hashes locally in the browser; only hashes are sent to the server.
- **Immutable hash-chained audit log**: Every upload and view is appended per document via `appendAudit()` and protected by a PostgreSQL trigger blocking `UPDATE` and `DELETE`. Documents also support external chain-head anchors (`/api/documents/:id/anchor`).
- **Document versioning**: Upload new versions while preserving the genesis hash chain and detecting superseded vs. current versions on `/verify`.
- **Invite-only team access & RBAC**: The first signup creates an organization and becomes `ADMIN`; additional members join exclusively through single-use admin-issued invite links (`/register?invite=...`). Roles: `ADMIN`, `SIGNER`, `VIEWER`, `PUBLIC_VERIFIER`.
- **Security hardening**: httpOnly JWT cookies (`jose`, `argon2`) with `tokenVersion` revocation, Redis-backed (Upstash-compatible) / in-memory rate limiting, per-IP login limits and temporary account lockout, security headers middleware (`CSP`, `HSTS`, `X-Content-Type-Options`, `Referrer-Policy`, `frame-ancestors 'none'`), and scheduled cleanup for expired/revoked refresh tokens.
- **Analytics**: 30-day verification metrics and optional FastAPI statistical anomaly scoring (`services/anomaly`).

## Setup
```bash
npm install
cp .env.example .env     # set DATABASE_URL, POSTGRES_PASSWORD, and both JWT secrets
npx prisma migrate dev
SEED_PASSWORD=ChangeMe123! npx prisma db seed
npm test
npm run dev              # http://localhost:3000
```
Seeded dev login: `admin@example.com` / the `SEED_PASSWORD` you used.

### Docker Compose
Set `POSTGRES_PASSWORD` (and JWT secrets) in `.env`, then run:
```bash
docker compose up --build
```
Postgres and the `anomaly` service remain on the internal Docker network (not published to host ports).

## Environment Variables
- `DATABASE_URL`: PostgreSQL connection string
- `JWT_ACCESS_SECRET` / `JWT_REFRESH_SECRET`: 32+ hex-byte secrets (`node -e "console.log(require('crypto').randomBytes(32).toString('hex'))"`)
- `REDIS_URL`: Optional (`redis://...`, `rediss://...`, or Upstash REST `https://...`); falls back to in-memory when empty
- `TRUST_PROXY`: Set `"true"` only when running behind a trusted reverse proxy (`TRUST_PROXY_HOPS`, default `1`)
- `MAX_UPLOAD_BYTES` / `MAX_UPLOAD_MB`: Configurable file upload size limit (default `20971520` / 20 MB)
- `CRON_SECRET`: Optional bearer token to authorize `POST /api/cron/cleanup-tokens`
- `ANOMALY_URL`: URL for the FastAPI anomaly service (e.g. `http://localhost:8000`)
- `TEST_DATABASE_URL`: Optional separate PostgreSQL database for `npm test`

## API
| Method | Path | Auth |
|---|---|---|
| GET / POST | `/api/auth/register` | First user creates org; subsequent signups require `?invite=TOKEN` |
| POST | `/api/auth/login`, `/refresh`, `/logout` | Public (rate-limited, lockout on repeated login failures) |
| GET | `/api/auth/me` | Authenticated |
| GET / POST | `/api/invitations` | `ADMIN` (`user:manage`) |
| DELETE | `/api/invitations/:id` | `ADMIN` (`user:manage`) |
| GET / POST | `/api/users` | `ADMIN` (`user:manage`) |
| PATCH | `/api/users/:id` | `ADMIN` (`user:manage`) |
| GET | `/api/security-events` | `ADMIN` (`user:manage`) |
| GET / POST | `/api/documents` | `document:read` / `document:upload` (`ADMIN`, `SIGNER`) |
| GET | `/api/documents/:id` | `document:read` (appends `VIEW` audit entry) |
| POST | `/api/documents/:id/versions` | `document:upload` (hash-only version registration) |
| GET / POST | `/api/documents/:id/anchor` | `document:read` |
| POST | `/api/verify`, `/api/verify/hashes` | Public, rate-limited |
| GET | `/api/analytics`, `/api/analytics/anomalies` | `document:read` |
| POST | `/api/cron/cleanup-tokens` | `CRON_SECRET` bearer token or `ADMIN` |

Tests write rows to the DB (the audit log is append-only), so set `TEST_DATABASE_URL` to use a separate database.
