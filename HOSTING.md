# Free online setup for one shop user

This project uses Spring Boot, PostgreSQL and a Vite/React frontend. The intended
zero-monthly-cost starter setup is:

- **Database:** Neon PostgreSQL on its free plan. The app uses Neon's pooled endpoint
  for requests and the direct endpoint for Flyway migrations. Neon suspends idle compute
  and resumes it on the next query.
- **API:** Render free web service, defined in `render.yaml`. It sleeps after 15
  minutes without a request, so the first request after a quiet period may take about
  a minute to wake.
- **Website:** Cloudflare Pages, connected to this GitHub repository with the
  `frontend` directory as the project root.

Free plans and quotas can change. This setup is intended to keep initial hosting at
zero cost; it does not promise uninterrupted service or backups.

## One-time provider setup

### 1. Create the Neon database

1. Create a free Neon project and choose the AWS Singapore region so it is near the
   Render service region.
2. In **Connect**, copy both connection details: the pooled connection for app traffic
   (hostname contains `-pooler`) and the direct connection for migrations (hostname
   without `-pooler`). Neon recommends pooled connections for web app traffic and direct
   connections for schema migrations.
3. Use the same Neon database role and password for both URLs. Neon requires SSL; keep
   `sslmode=require` on both JDBC URLs.

### 2. Create the API on Render

1. Sign in to Render and create a Blueprint from this GitHub repository.
2. Select the `simplify-dashboard-and-inventory-ui` branch (or the branch containing
   the release you want to use). Render reads `render.yaml` and uses the Dockerfile.
3. Enter these private environment values from Neon's **Connect** dialog:
   - `DB_URL`: JDBC URL for Neon's pooled endpoint, with `?sslmode=require`.
   - `DB_MIGRATION_URL`: JDBC URL for the direct endpoint, without `-pooler`, with
     `?sslmode=require`.
   - `DB_USER`: Neon role name.
   - `DB_PASSWORD`: Neon role password.
4. Set `APP_CORS_ALLOWED_ORIGINS` to the exact Cloudflare Pages origin after creating
   the site (for the first API deploy, a temporary `http://localhost:5173` value is OK).
5. Wait for the service to deploy and copy its HTTPS address, such as
   `https://bflex-api.onrender.com`.

The `/health` endpoint is used by Render to check that the service has started. Flyway
applies any pending database migrations at startup.

### 3. Create the website on Cloudflare Pages

Create a Pages project connected to this repository and configure:

- Root directory: `frontend`
- Build command: `npm run build`
- Output directory: `dist`
- Environment variable: `VITE_API_BASE_URL=https://YOUR-RENDER-SERVICE.onrender.com/api/v1`
- Environment variable: `VITE_NEON_AUTH_URL` set to the Neon Auth base URL for the
  same Neon project and branch.

Use the real Render service address, then deploy. Copy the Pages HTTPS address,
typically `https://YOUR-PROJECT.pages.dev`.

### 4. Allow the website to call the API

In Render → the `bflex-api` service → Environment, change
`APP_CORS_ALLOWED_ORIGINS` to the exact Cloudflare Pages origin, for example
`https://bflex-cloth-shop.pages.dev` (no trailing slash). Save and redeploy.

The API requires a verified Neon token and an active OWNER record in public.staff.
Only /health is public. There is no signup or staff creation UI.

Set these backend environment variables before deploying this version.
- NEON_AUTH_BASE_URL must equal the token issuer from your existing Neon Auth branch.
- NEON_AUTH_JWKS_URL must equal the branch's published JWKS URL (available in Neon Auth settings).
- DB_URL, DB_USER and DB_PASSWORD must connect to that same branch with migration V12 applied.

Keep VITE_NEON_AUTH_URL pointing at that branch in the frontend. Register the frontend
origin as a trusted domain in Neon Auth. Deploy the backend and frontend together.
Missing authentication configuration prevents backend startup.

## Local development

Authentication is required locally too. The Vite proxy continues to forward /api.
Use the same branch's Auth configuration and an explicitly linked active OWNER.

## Verification after deployment

Check signed-out API requests return 401, signed-in accounts without an active OWNER
link return 403, and your Owner can browse and save. Sign out and reload to check the
login page returns. Inspect audit_event for mutation attempts and response status.
Audit records contain request metadata, not before/after field values. An unfinished
attempt uses status 0. Existing JWTs may remain valid until expiration after logout.
Disable a staff row to remove shop access immediately.

Removing signup UI does not disable the hosted Auth signup endpoint. Accounts created
there cannot access shop APIs without an active OWNER staff link. No user management
endpoint is exposed by this application.

## Before using real shop records

- Confirm the production Render environment has both Neon JDBC URLs, database
  credentials, and the exact Pages origin. Configure `VITE_NEON_AUTH_URL` in Cloudflare
  Pages for the sign-in page.
- Verify the HTTPS site can sign in, browse inventory, and complete a small test sale.
- Keep an independent backup/export of the database. The free hosting setup does not
  provide a complete business continuity plan.
