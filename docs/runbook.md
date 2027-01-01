# Release and recovery

## Configure each environment

Use separate HTTPS origins, service identities, keys, databases, backups and mail configuration for development, test and pilot. Point the public origins at the TLS termination layer and restrict direct service ports to that layer. Run each SQLite database on a persistent local volume with a single writing process. The hub runs its worker in that process. Each case uses a separate volume.

Use [.env.example](../.env.example) to configure the hub and cases. The hub bootstraps the administrator on an empty database. Keep the release allowlist, account password and relay key in the host’s secret store. A browser receives a single-use launch code through a form POST.

Replace every `replace-with-` value before starting the services. Generate a separate random key of at least 32 characters without whitespace for each release. Use the same key in its `CASE_KEY` and matching hub allowlist entry. If a deployment used example values, rotate those keys and change the administrator password in the hub. Editing `ADMIN_PASSWORD` does not update an existing account.

Set `HUB_ORIGIN` and `CASE_ORIGIN` to HTTPS origins without paths, queries or fragments. Configure the public origins before binding containers to `0.0.0.0`. HTTP is supported only for local development on loopback. Setting `CASIM_MAIL_WEBHOOK` requires a separate `CASIM_MAIL_KEY`. Leave both unset for the local mailbox.

Configure an email relay accepting JSON fields `email`, `code` and `template`, with the template set to `casim_verify_email`. Protect the relay with its own bearer credential and return a JSON acknowledgement. Local mailbox files and demo sign-in support fictional accounts on loopback.

## Deploy and register

### Cloudflare Workers

`wrangler.jsonc` deploys the hub and both cases to `casim.everydayai.work`. The Worker serves the site and routes the hub, Rapt and Signal Station to separate SQLite-backed Durable Objects. Durable Object alarms run delivery and cleanup. Wrangler's local state and any existing Node.js SQLite files are separate from production data.

Install dependencies with `npm ci`, then authenticate with `npx wrangler@4.177.0 login`. Before the first deployment, supply `ADMIN_EMAIL`, `ADMIN_PASSWORD`, `RAPT_CASE_KEY` and `SIGNAL_CASE_KEY` in an ignored secrets file. Generate independent case keys of at least 32 characters, then deploy from the account that owns the hostname.

For student addresses on Cloudflare Free, verify `mail.casim.everydayai.work` in Resend and store a domain-scoped sending key as the Worker secret `CASIM_RESEND_API_KEY`. The Worker uses `CASIM_MAIL_FROM` as the sender. Resend Free allows 100 sends per day and 3,000 per month.

When the Resend key is absent, the Worker uses the `CASIM_EMAIL` binding. That option requires a sending domain in Cloudflare Email Sending. Cloudflare limits it to verified destinations on Workers Free. A configured HTTPS relay using `CASIM_MAIL_WEBHOOK` and `CASIM_MAIL_KEY` takes precedence over both providers.

```sh
npx wrangler@4.177.0 deploy --secrets-file .dev.vars
```

Check `/api/v1/health`, sign in, and verify and activate the case releases from **Case navigator**. The built-in allowlist uses `/cases/rapt/releases/1.0.0/api/v1` and `/cases/signal/releases/1.0.0/api/v1` on the custom domain. Treat Durable Object storage as production data when deploying updates and restoring through Cloudflare point-in-time recovery.

### Docker

```sh
docker build --target hub --build-arg HUB_BUILD_ID=casim-1.0.0 -t casim-hub:1.0.0 .
docker build --target rapt -t casim-rapt:1.0.0 .
docker build --target signal -t casim-signal:1.0.0 .
```

1. Start the hub against the test volume. Confirm health and administrator sign-in.
2. Deploy the case image at its versioned origin and configure its service identity on the hub. Register the release as **Testing**. The hub checks identity, version, launch readiness and initialisation in all three participation modes.
3. Activate it in test and run the three modes, projector and exports. Confirm permission for the adaptation and review the institution’s data-handling requirements before pilot enrolment.
4. Register and activate the same release in the pilot environment. Assign it to the pilot course and rehearse a demonstration.
5. To add a later release, update the mounted JSON allowlist at TRUSTED_CASES_FILE and register the endpoint from the dashboard. Replace the file atomically and preserve entries used by pinned releases. Removing an entry or changing its API address blocks new launches and interrupts access from existing case windows until the original endpoint is approved again.

## Monitor, restore and roll back

Use **Operations** to review the hub build, case backlog and recent audit entries. Configure hosting alerts for lost health checks, pending deliveries and export failures. Use response correlation IDs to investigate failed requests.

Deploy new versions at new endpoints. Keep the former endpoint and volume available until its open sessions finish and outstanding events settle. To roll back new launches, reactivate the previous verified version. Pause affected sessions if needed, restore the original pinned deployment and retry delivery from the session dashboard. Verify that each decision advances once and historical counts reconcile.

```sh
node scripts/backup.mjs .data/local/hub.sqlite ./hub-backup.sqlite
node scripts/backup.mjs .data/local/rapt.sqlite ./rapt-backup.sqlite
```

Keep coordinated backups of the hub and case databases. To restore, stop writes, restore each file to a fresh volume and start the original versions in isolation. Reconcile pending events, verify a paused timer and compare report totals before switching traffic.

Export snapshots and import previews expire after 24 hours. Verification codes and login grants have separate expiry periods. Persistent records and backups need an institution-approved retention and deletion procedure.
