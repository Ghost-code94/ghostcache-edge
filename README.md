# GhostCache Edge

This repository owns the Cloudflare Worker at the public GhostCache boundary.
It serves the static frontend through a private service binding and routes API,
media, OAuth, payment, and WebSocket traffic to the selected API runtime.

The unshipped automated compute-switch controller has been removed. There is no
durable switch object or switch-control endpoint in this Worker. Existing routing,
maintenance behavior and shared-primary CSRF/owner-cell safeguards remain; the
legacy routing-only workflow stays blocked for a shared production database.
Removing orchestration does not make automatic provider failover safe. See
`ghostcache-api-jobs/docs/compute-switch-removal.md` for the rollback handoff.

## Routing

| Browser host | Frontend | API and WebSocket origin |
| --- | --- | --- |
| `ghostcache.app` | `FRONTEND_SERVICE` | Fly by default; AWS only after guarded promotion |
| `www.ghostcache.app` | `FRONTEND_SERVICE` | Fly by default; AWS only after guarded promotion |
| `aws-dev.ghostcache.app` | `FRONTEND_SERVICE` | Read allowlist: West; writes, stateful reads, and WebSockets: East |

The Worker keeps the browser-visible host unchanged. For AWS it uses Cloudflare
`resolveOverride` with the Terraform-managed East and West origin aliases,
without recursively invoking the public Worker route. Only explicitly audited
GET/HEAD paths may use the read-only West runtime. Unknown reads fail closed to
East, and a failed or replication-lagged West read retries once against East.

The no-store `/runtime-config.js` response gives the frontend one consistent
same-origin API base, WebSocket base, and CSRF cookie name. Keeping browser
traffic on `/api` and `/ws` ensures the Worker adds the edge proof before it
proxies to either runtime. The `PRIMARY_RUNTIME` Worker
secret controls only the canonical apex and `www` hosts; a missing, `fly`, or
invalid value selects Fly, while `aws-dev.ghostcache.app` always selects AWS.

Use the manual **Select Primary Runtime** workflow for a cutover. AWS promotion
requires the exact confirmation `promote:aws:discardable-staging-writes`, checks
both East and West through `aws-dev`, then validates canonical traffic. A
failed post-switch check automatically restores Fly. Manual rollback requires
`rollback:fly:discard-aws-writes` and intentionally performs no AWS-to-Fly data
synchronization because the current AWS environment is disposable staging.
Before selecting AWS, apply the infra repository's canonical-host preparation
described in its promotion runbook.

Immediately before either transition, the workflow stores a time-bounded
`maintenance:<expiry>` routing state. The canonical apex and `www` then return
no-store `503` responses with `Retry-After: 30` for frontend, API, media, and
new WebSocket requests. `/healthz` remains available, and `aws-dev` remains
reachable for staging validation. Once the target passes canonical checks, the
workflow replaces maintenance with `aws` or `fly`. Any error attempts to
restore Fly; if the runner disappears before cleanup, maintenance expires after
15 minutes and the Worker fails safe to Fly.

This staging freeze covers new requests through the canonical Worker. It does
not terminate established WebSockets or stop an already-loaded canonical tab
that still calls the direct Fly hostname. A production cutover still requires
an API mutation freeze and client draining.

The workflow uses `/.well-known/ghostcache/runtime-health` and its `/east`
variant for credential-free data-plane validation. Both rewrite internally to
the API's public `/health` endpoint; AWS sends the normal probe to West and
forces the `/east` variant to East. Fly receives the normal probe directly.
These endpoints are no-store and discard caller authorization headers.

## Responsibilities

- Select the Fly or AWS API origin from the request hostname.
- Serve SPA navigation and static assets through `FRONTEND_SERVICE`.
- Preserve WebSocket upgrades for `/ws` routes.
- Apply compatibility rewrites for legacy API paths.
- Prevent caching of authentication, media, upload, agent, and payment traffic.
- Strip browser credentials before frontend service-binding requests.
- Replace spoofable forwarding headers before API subrequests.
- Forward the edge proof headers expected by the API boundary.

Cloudflare supplies the connection address. The Worker discards client-provided
forwarding values, seeds the same-zone API subrequest from that address, and
allows Cloudflare to write the canonical `CF-Connecting-IP` value received by
the embedded API gateway.

## Cloudflare Resources

The deployed Worker service is still named `ghostcache-edge-staging`. That is a
legacy Cloudflare resource identifier retained to avoid replacing the live
Worker while it owns production routes. Repository naming and the deployed
resource identifier are intentionally independent.

`FRONTEND_SERVICE` must resolve to `ghostcache-frontend-static`. Deploy the
frontend Worker before deploying this repository. The AWS runtime must be
active before testing `aws-dev.ghostcache.app` because Terraform owns its origin
alias, ALB, and API service.

## Configuration

Runtime variables in [wrangler.toml](wrangler.toml):

- `API_URL`: Fly API origin.
- `AWS_EAST_ORIGIN_HOST`: same-zone East AWS origin alias used by `resolveOverride`.
- `AWS_WEST_ORIGIN_HOST`: same-zone read-only West AWS origin alias.

`PRIMARY_RUNTIME` is a Worker secret managed by the manual selection workflow.
Its accepted states are `fly`, `aws`, and a workflow-generated, time-bounded
`maintenance:<unix-expiry>`. Missing, malformed, or expired values fail safe to
Fly. Do not add a committed default that can accidentally promote AWS during
an ordinary edge deployment.

Required GitHub Actions secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `EDGE_SHARED_SECRET`

The Cloudflare token needs Workers script and route edit access plus zone read
access for `ghostcache.app`. `EDGE_SHARED_SECRET` is stored as a Worker secret
and must match the API value configured on Fly and in AWS SSM.

## Development

```bash
npm ci
npm test
npm run dev
```

Deploy manually with `npm run deploy`. Stream production logs with
`npm run tail`.

The test suite covers origin selection, SPA navigation, compatibility rewrites,
credential stripping, WebSocket forwarding, cache boundaries, and host-safe AWS
resolution.

## Shared Neon compute mode (adoption groundwork)

DATABASE_TOPOLOGY=external-shared-primary changes the safety behavior of the edge:
AWS reads stay on the owner/East compute cell, and maintenance or an invalid
PRIMARY_RUNTIME remains closed until explicitly changed to fly or aws. Maintenance
expiry no longer implicitly selects Fly, because routing cannot transfer database
authority.

Set the same DATABASE_TOPOLOGY GitHub repository variable when eventually enabling
this Worker configuration. The legacy Select Primary Runtime workflow then refuses
to run. Automated ownership handoff is not provided; do not enable
shared production traffic using the old routing-only workflow.
