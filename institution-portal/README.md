# NavGuide Cloud Institution Portal

Cloud-native, multi-tenant indoor accessibility portal for **any institution or public venue** (hospitals, malls, transit hubs, universities, corporate offices, museums, civic buildings), paired with real-time Android app sync, SOS escalation, and IoT beacon telemetry.

## Architecture Highlights

- **Stateless Auth:** HS256 JWT tokens (`server/auth.mjs`) + scrypt password hashing for horizontal scaling.
- **Managed Database Ready:** PostgreSQL (`DATABASE_URL` via `pg`) with auto-created tables (`institutions`, `buildings`, `sos_alerts`, `telemetry_events`), or zero-config local JSON fallback (`server/data/db.json`).
- **Object Storage Ready:** S3-compatible uploads (`S3_BUCKET`, AWS S3 / Cloudflare R2 / MinIO via `@aws-sdk/client-s3`) for floor plans and `MapDoc` snapshots, with local disk fallback (`server/uploads/`).
- **Real-Time Event Stream (SSE):** Instant push updates to the Android app (`/api/public/events`) and Portal (`/api/events`) on facility closures, SOS alerts, and telemetry.
- **Cloud SOS & Telemetry:** `/api/public/sos` (with optional `SOS_WEBHOOK_URL`) and `/api/public/telemetry` feeding the portal's **Cloud Ops, SOS & Telemetry** console.

## Local Development

```bash
cd institution-portal
npm install
npm run dev
```

- **Portal UI:** `http://localhost:5173`
- **API & Healthcheck:** `http://localhost:4000/api/health`

## Full Cloud Stack via Docker Compose (Portal + PostgreSQL + RustFS S3)

```bash
cd institution-portal
docker compose up --build
```

- Portal: `http://localhost:4000`
- S3 Console (RustFS): `http://localhost:9001` (`navguide_s3` / `navguide_s3_secret`)
- PostgreSQL: `localhost:5432`

## Tests

```bash
npm test
npm run build
```
