# OttoFocus / Galleria

A private photo-delivery app for a photographer. The photographer uploads shoots and shares each one with clients
by email. Clients sign in with their email and a one-time code (OTP) and only ever see the shoots shared with them.

- `client`: Vite + React + TypeScript + Apollo Client
- `server`: Express + Apollo Server 5 (TypeScript), SQLite (`node:sqlite`, needs Node 22.13+) and private file storage

## Run it locally

```bash
cd gallery-app/server && npm install && npm run seed && npm run dev
```

```bash
cd gallery-app/client && npm install && npm run dev
```

`npm run seed` downloads a few sample images and creates demo data (safe to re-run). Open http://localhost:5173:

| Email | Sees |
| --- | --- |
| `photographer@example.com` | everything; creates shoots, uploads photos, shares/unshares, manages the portfolio |
| `client1@example.com` | "Harbour Engagement" only |
| `client2@example.com` | "Studio Headshots" only |

Without SMTP configured, codes and share emails are **printed in the server terminal**.
Settings live in `server/.env` (see `server/.env.example`).

Data is stored in `server/data/`: `galleria.db` (SQLite) and `uploads/` (photo files). Delete that folder to start over.

## How access works

- **Sign-in:** `requestOtp(email)` sends a 6-digit code only to the photographer or to an email with at least one
  shared shoot, but always answers the same way so nobody can probe which emails have access.
  Codes expire after 10 minutes, are single-use, are void after 5 wrong guesses, and only their hash is stored.
- **Rate limits:** per IP, 10 code requests and 30 guesses per 15 minutes; per email, 5 codes and 15 guesses per hour.
- **Sessions:** a random bearer token valid for 7 days (only its hash is stored), sent as `Authorization: Bearer …`.
- **Shoots:** checked on every request. The photographer (`PHOTOGRAPHER_EMAIL`) sees everything; a client sees a shoot
  only while their email is shared on it. Unknown and unshared shoots return the same error; clients never see who
  else a shoot is shared with.
- **Photo files:** uploaded via `POST /upload` (photographer only), stored outside any public folder under random
  names, and type-checked from the file's bytes (JPEG, PNG, WebP, GIF, AVIF; SVG/HTML are rejected).
  Shoot photos are served from `GET /files/:id` only with an HMAC-signed link that the API hands out after the access
  check and that expires within 1–2 hours. Portfolio photos are public.
  Unsharing blocks the API at once; a link the client already loaded keeps working until it expires (at most 2 hours).

## Deploying

```bash
cd gallery-app/server && npm run build && npm start
```

```bash
cd gallery-app/client && VITE_API_URL=https://api.yourdomain.com/graphql npm run build
```

Serve `client/dist` from any static host with a fallback to `index.html`. With `NODE_ENV=production`, the server
refuses to start unless `PHOTOGRAPHER_EMAIL`, `FILE_URL_SECRET`, `SMTP_HOST` and https `APP_URL` / `PUBLIC_API_URL`
are set. Run it behind HTTPS (e.g. Caddy, nginx, or your platform's proxy) and set `TRUST_PROXY` to the number of
proxies so rate limits see real client IPs.

**Put `DATA_DIR` on a persistent disk and back it up** (the `.db` file and `uploads/` together). This setup is meant
for a single server. To run several instances, move photos to S3/R2/GCS (swap the storage functions in
`server/src/files.ts` for presigned URLs), the database to Postgres, and the rate-limit counters to Redis.
