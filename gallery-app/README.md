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

The Vite dev server proxies `/graphql`, `/upload` and `/files` to the API on port 4000, so the client uses the
same relative URLs in development and production. `npm run seed` downloads a few sample images and creates demo data (safe to re-run). Open http://localhost:5173:

| Email | Sees |
| --- | --- |
| `photographer@example.com` | everything; creates shoots, uploads photos, shares/unshares, manages the portfolio and invoices |
| `client1@example.com` | "Harbour Engagement" only, plus its unpaid invoice |
| `client2@example.com` | "Studio Headshots" only, plus its paid invoice |

Without SMTP configured, codes and share emails are **printed in the server terminal**.
Settings live in `server/.env` (see `server/.env.example`).

Data is stored in `server/data/`: `galleria.db` (SQLite) and `uploads/` (photo files). Delete that folder to start over.

## Tests and CI

```bash
cd gallery-app/server && npm test
```

The server tests ([Vitest](https://vitest.dev)) start the real app on a random port with a throwaway database and a
fake mailer, then exercise it over HTTP the way the browser does: the sign-in flow and its limits, which shoots
each person can see, uploads, signed photo links and deletion, invoicing, payments (including signed
Stripe webhooks, checked locally without network access), and the app with every optional feature switched off. Each test file gets its own database, so they don't
depend on each other. `npm run test:watch` re-runs them as you edit.

`deploy/smoke-test.sh` starts a production build and checks it refuses to start without config and that it
serves the app with the right security headers, caching and health check.

GitHub Actions (`.github/workflows/ci.yml`) runs on every push and pull request:

- server type check, tests and build on Node 22 and 24
- client type check and build
- `npm audit` of production dependencies (fails on high severity)
- ShellCheck on the deploy scripts
- the production smoke test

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

## Optional features: invoicing and online payments

Both are self-contained modules you can switch on or off with one setting in `server/.env` (or
`/etc/galleria/galleria.env` on a server; `sudo ./deploy/install.sh --reconfigure` also asks).

| Setting | Default | What it adds |
| --- | --- | --- |
| `FEATURE_INVOICES` | `true` | Invoices for clients, optionally tied to a shoot: line items, tax, due dates, numbering (`INV-0001`), email delivery, a printable/PDF view, and recording payments received by e-transfer, cash or cheque. Clients see their invoices once sent and get a receipt when paid. |
| `FEATURE_PAYMENTS` | `false` | A **Pay by card** button on unpaid invoices, using [Stripe Checkout](https://stripe.com/payments/checkout). Needs `FEATURE_INVOICES`. |

Switching a feature off removes its screens, nav links, API fields, routes and email messages. Its
tables aren't even created if it was never on. Existing invoices stay in the database and come back
when it's switched on again. The server refuses to start with an invalid combination, for example
payments without invoices, or payments in production without Stripe keys.

**How payments work:** the client is sent to Stripe's hosted checkout page, so card details never touch
this server. The invoice is only marked paid when Stripe's **signed webhook** confirms it, never because
the browser came back to the success page. Duplicate notifications are ignored, and a payment in the
wrong currency, or of less than the amount due, doesn't close the invoice. To set it up:

1. In the Stripe dashboard, copy your secret key into `STRIPE_SECRET_KEY`.
2. Add a webhook endpoint `https://<your domain>/payments/stripe/webhook` for the events
   `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Put its signing secret in
   `STRIPE_WEBHOOK_SECRET`.
3. Set `FEATURE_PAYMENTS=true` and restart.

In development with no Stripe key, **Pay** opens a built-in test checkout instead (clearly marked, no
money moves), so the whole flow can be tried locally. Start the server with `FEATURE_PAYMENTS=true npm run dev`.
To use Stripe's own test mode locally, set `sk_test_…` keys and run
`stripe listen --forward-to localhost:4000/payments/stripe/webhook`.

Other invoice settings: `BUSINESS_NAME`, `BUSINESS_DETAILS`, `CURRENCY` (default `CAD`),
`INVOICE_TAX_RATE` / `INVOICE_TAX_LABEL` (e.g. `5` / `GST`), `INVOICE_DUE_DAYS`, `INVOICE_PREFIX`. See
`server/.env.example`.

**Adding another feature:** write a server module that exports a `Feature`
(`server/src/features/types.ts`) and a client module that exports a `ClientFeature`
(`client/src/featureKit.tsx`), then list each in its `features/index.ts`. A feature can add GraphQL
types and fields, HTTP routes, database tables, pages and nav links, and UI in the slots core pages
expose. It can also let more people sign in.

## Deploying to a Linux server

`deploy/install.sh` installs everything on a fresh **Ubuntu 22.04+ or Debian 12+** server (any provider,
1 GB RAM is plenty) and is also how you update. Before running it:

1. Point your domain's DNS **A/AAAA record** at the server, and make sure ports **80 and 443** are open.
2. Have SMTP credentials ready (Postmark, Resend, Amazon SES, Mailgun, your email host…). Sign-in codes can't
   reach clients without it.

Then, on the server:

```bash
git clone <your-repo-url> galleria
```

```bash
cd galleria/gallery-app && sudo ./deploy/install.sh
```

It asks for the domain, the photographer's email and the SMTP details, then:

- installs Node.js 24 and [Caddy](https://caddyserver.com) from their official apt repositories
  (Caddy gets and renews the HTTPS certificate automatically)
- builds the app as an unprivileged `galleria` user into `/opt/galleria/releases/<timestamp>`
- runs it as a hardened systemd service (`galleria`) that can only write to `/var/lib/galleria`
- writes config to `/etc/galleria/galleria.env` (readable by root and the service only) with a freshly
  generated `FILE_URL_SECRET`
- schedules a daily backup and checks `/healthz` before declaring success

To skip the prompts (e.g. from automation), pass settings as variables plus `--non-interactive`:

```bash
sudo DOMAIN=photos.example.com PHOTOGRAPHER_EMAIL=you@example.com SMTP_HOST=smtp.postmarkapp.com SMTP_USER=xxx SMTP_PASS=xxx MAIL_FROM='Your Studio <photos@example.com>' ./deploy/install.sh --non-interactive
```

Already run your own web server? Use `--no-caddy` and proxy your domain to `http://127.0.0.1:4000`.

### Updating

```bash
cd galleria && git pull && cd gallery-app && sudo ./deploy/install.sh
```

Your configuration and data are kept. The new version is built next to the old one and only switched in if it
passes the health check; if it doesn't start, the script rolls back to the previous version automatically.
The last 3 releases are kept. To change settings later, run `sudo ./deploy/install.sh --reconfigure`
(current values are offered as defaults) or edit `/etc/galleria/galleria.env` and `sudo systemctl restart galleria`.

### Day-to-day

| Task | Command |
| --- | --- |
| Status / logs | `systemctl status galleria` · `journalctl -u galleria -f` |
| HTTPS / proxy logs | `journalctl -u caddy -f` |
| Back up now | `sudo systemctl start galleria-backup` |
| List / restore backups | `sudo /opt/galleria/current/deploy/restore.sh [backup-name]` |

**Backups** run daily at about 03:30 into `/var/backups/galleria/<timestamp>/` and are kept for 14 days. Each is a
consistent SQLite snapshot plus the photos; unchanged photos are hard-linked between backups, so daily backups
cost little extra disk. They are on the same disk as the app, so **also copy `/var/backups/galleria` off the server**
(e.g. with rclone or restic to S3/B2, or your provider's volume snapshots). Restoring moves the current data aside
rather than deleting it.

### Scaling beyond one server

This setup is a single server, which comfortably handles a photographer's client base. To run several
instances, move photos to S3/R2/GCS (swap the storage functions in `server/src/files.ts` for presigned URLs),
the database to Postgres, and the rate-limit counters to Redis.
