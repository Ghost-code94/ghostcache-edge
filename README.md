# GhostCache Edge

This repository owns the Cloudflare Worker at the public GhostCache boundary.
It serves the static frontend through a private service binding and routes API,
media, OAuth, payment, and WebSocket traffic to the selected API runtime.

## Routing

| Browser host | Frontend | API and WebSocket origin |
| --- | --- | --- |
| `ghostcache.app` | `FRONTEND_SERVICE` | `https://dev.ghostcache.app` |
| `www.ghostcache.app` | `FRONTEND_SERVICE` | `https://dev.ghostcache.app` |
| `aws-dev.ghostcache.app` | `FRONTEND_SERVICE` | Read allowlist: West; writes, stateful reads, and WebSockets: East |

The Worker keeps the browser-visible host unchanged. For AWS it uses Cloudflare
`resolveOverride` with the Terraform-managed East and West origin aliases,
without recursively invoking the public Worker route. Only explicitly audited
GET/HEAD paths may use the read-only West runtime. Unknown reads fail closed to
East, and a failed or replication-lagged West read retries once against East.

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
