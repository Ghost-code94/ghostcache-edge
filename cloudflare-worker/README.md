# Cloudflare Worker Draft

This folder is a draft replacement for the current Nginx edge proxy.

It does not modify the live Nginx config in [nginx.conf](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/nginx/nginx.conf).

## Staging Deployment

This draft is deployable as a separate staging Worker:

- Worker name: `ghostcache-edge-staging`
- target surface: Cloudflare `workers.dev`
- staging route: `edge-staging.ghostcache.app/*`
- production routes:
  - `ghostcache.app/*`
  - `www.ghostcache.app/*`

The staging route remains available even after production hostnames are attached,
so you can keep validating behavior on `edge-staging.ghostcache.app`.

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

The Worker draft is intended to cover:

- API vs frontend origin routing
- auth compatibility rewrites
- websocket pass-through for `/ws`
- no-store handling for sensitive API routes
- immutable caching for hashed frontend assets
- basic security headers
- explicit route-policy handling for critical parity paths

## Critical Paths Drafted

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

This is only a migration scaffold. It does not yet fully replicate:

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

This draft is intentionally conservative:

- sensitive routes default to `no-store`
- media caching is disabled first instead of guessed
- compatibility aliases are explicit
- static asset caching is preserved where low-risk

That is the right direction for a first cutover candidate. Performance tuning and
cache reintroduction should come after parity testing.

## Files

- Worker implementation draft: [src/index.js](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/src/index.js)
- Deployable Wrangler config: [wrangler.toml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/wrangler.toml)
- Wrangler config example: [wrangler.toml.example](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/wrangler.toml.example)
- Worker package metadata: [package.json](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/package.json)
