# Cloudflare Edge Worker

This folder contains the Cloudflare Worker replacement for the Nginx edge proxy.

It does not modify the live Nginx config in [nginx.conf](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/nginx/nginx.conf).

## Deployment

The existing service keeps its original `ghostcache-edge-staging` name so the
migration updates the same Worker instead of creating a replacement:

- Worker name: `ghostcache-edge-staging`
- target surface: Cloudflare `workers.dev`
- staging route: `edge-staging.ghostcache.app/*`
- production routes:
  - `ghostcache.app/*`
  - `www.ghostcache.app/*`
  - `aws-dev.ghostcache.app/*`

The staging route remains available even after production hostnames are attached,
so you can keep validating behavior on `edge-staging.ghostcache.app`.

Frontend requests use the private `ghostcache-frontend-static` Worker through
a required service binding. API and WebSocket requests from `ghostcache.app`
and `www.ghostcache.app` are forwarded to `https://dev.ghostcache.app`.
Requests from `aws-dev.ghostcache.app` retain that public URL and Host but use
`aws-origin-dev.ghostcache.app` as a Cloudflare DNS resolve override to reach
the Terraform-managed AWS ALB without recursively invoking this Worker.

For API requests, the Worker replaces client-supplied forwarding values with
Cloudflare's connection address and seeds the same-zone subrequest's
`X-Real-IP`. Cloudflare derives the origin's `CF-Connecting-IP` from that value;
both embedded gateway rate limiting and application audit/rate-limit code trust
the Cloudflare-owned header.

### GitHub Actions Secrets

The staging deploy workflow needs:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `EDGE_SHARED_SECRET`

The Cloudflare API token must be able to:

- edit Workers scripts
- edit Workers routes in the `ghostcache.app` zone
- read the `ghostcache.app` zone

`EDGE_SHARED_SECRET` is synced into the Worker as a Cloudflare secret during deploy
and forwarded to `ghostcache-api` as `X-Ghostcache-Edge-Auth`. The Worker also
forwards `X-Ghostcache-Edge-Host`, which the API can validate against an allowed
host list such as `ghostcache.app`.

The same `EDGE_SHARED_SECRET` value must be provisioned for the Fly API and the
AWS ECS API SSM parameter. The Worker secret is not stored in Wrangler, the
infra repo does not own that Worker binding, and Cloudflare does not allow the
deployed value to be read back for synchronization.

### Local Usage

From [cloudflare-worker/](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker):

```bash
npm install
npm run dev
```

Deploy staging manually:

```bash
npm install
npm run deploy:staging
```

### GitHub Actions Workflow

The repo includes a staging deploy workflow:

- [cloudflare-worker-staging.yaml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/.github/workflows/cloudflare-worker-staging.yaml)

It deploys on:

- manual `workflow_dispatch`
- pushes to `main` that touch `cloudflare-worker/**`

## Scope

The Worker covers:

- API vs frontend origin routing
- auth compatibility rewrites
- websocket pass-through for `/ws`
- no-store handling for sensitive API routes
- immutable caching for hashed frontend assets
- basic security headers
- explicit route-policy handling for critical parity paths

## Frontend Origin Binding

Frontend requests require the `FRONTEND_SERVICE` Cloudflare service binding.
The checked-in Wrangler configuration binds it to the Worker service
named `ghostcache-frontend-static`:

```toml
[[services]]
binding = "FRONTEND_SERVICE"
service = "ghostcache-frontend-static"
```

There is no public frontend fallback. Binding failures propagate instead of
sending cookies or navigation traffic to an unexpected origin. Deploy
`ghostcache-frontend-static` before this configuration because Cloudflare must
resolve a configured service binding at deploy time.

The static service receives frontend requests only. The edge Worker removes
`Cookie`, `Authorization`, and inbound GhostCache edge-proof headers before that
request crosses the binding.

## AWS Origin Override

`AWS_ORIGIN_HOST` is a hostname, not a URL. It must be in the same Cloudflare
zone as `aws-dev.ghostcache.app` and point to the AWS ALB. Terraform creates the
record only when the AWS runtime is enabled. Origin selection is based on the
incoming URL hostname; forwarding headers supplied by a client cannot select
the AWS backend.

## SPA And Compatibility Routing

Browser document navigations are identified from `GET`/`HEAD` plus
`Sec-Fetch-Mode: navigate`, `Sec-Fetch-Dest: document`, or an HTML `Accept`
header. Those requests are sent to `/index.html`; query parameters are retained.
The root path and known UI routes such as `GET /login`, `GET /logout`, and
`GET /maps/view/*` use the same shell behavior.

Non-navigation requests under the legacy API compatibility prefixes continue to
be rewritten to `/api/*`. This lets a document navigation to a client route such
as `/password-reset/...` receive the SPA while an application fetch to the same
path still reaches the API. Explicit `/api/*` paths always remain API routes.

File-like paths retain their original path instead of falling back to the SPA,
so missing JavaScript, CSS, images, fonts, and metadata remain `404`. Immutable
cache headers are applied only to successful versioned-asset responses; error
responses are forced to `no-store`.

## Critical Paths

The current scaffold now models these high-risk areas explicitly:

- `/api/agent/*`
  - no-store
  - cache bypass
  - long timeout hint
  - buffering-disabled hint
- `/media/*`
  - no-store first
  - cookie forwarding preserved
  - no Cloudflare cache by default
- `/ws*`
  - websocket pass-through to API origin
- auth compatibility:
  - `POST /login` -> `/api/login`
  - `POST /logout` -> `/api/logout`
  - `/user-info` -> `/api/user-info`
  - `/auth/csrf` -> `/api/auth/csrf`
- upload paths:
  - `/api/upload/avatar`
  - `/api/upload/post-image`
  - `/api/upload/video`
  - `/api/stories`
  - includes draft body-size checks and long timeout hints

## Important Gaps

The Worker does not yet fully replicate:

- Cloudflare-native rate limiting and WAF behavior
- per-user media cache keys from Nginx
- every OpenResty/Lua diagnostic behavior
- the browser-specific CSP Trusted Types mutation
- exact upstream timeout semantics from Nginx
- full Cloudflare cache-key parity for authenticated media

## Recommended Cloudflare Split

Keep these in Cloudflare config instead of Worker code:

- cache rules
- WAF/rate limiting
- security headers where possible
- custom hostname / TLS config

Keep these in Worker code:

- custom rewrites
- origin selection
- websocket handling
- sensitive cache-control overrides

## Current Migration Stance

The migration is intentionally conservative:

- sensitive routes default to `no-store`
- media caching is disabled first instead of guessed
- compatibility aliases are explicit
- static asset caching is preserved where low-risk
- frontend delivery has a single private service-binding origin
- SPA navigation rewrites no longer depend on the frontend origin server

That is the right direction for a first cutover candidate. Performance tuning and
cache reintroduction should come after parity testing.

## Tests

The routing and origin-boundary tests use Node's built-in test runner:

```bash
npm test
```

They cover the required service binding, SPA navigation rewrites, API
compatibility collisions, missing-asset behavior, response caching, credential
stripping, and host-safe AWS origin selection. The Cloudflare deployment
workflow runs this suite before syncing secrets or deploying the Worker.

## Files

- Worker implementation: [src/index.js](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/src/index.js)
- Deployable Wrangler config: [wrangler.toml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/wrangler.toml)
- Wrangler config example: [wrangler.toml.example](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/wrangler.toml.example)
- Worker package metadata: [package.json](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/package.json)
