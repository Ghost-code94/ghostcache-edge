# GhostCache Cloudflare Edge

This repository owns the Cloudflare Worker that routes the public frontend and
API traffic. The former Nginx/Fly container has been retired; frontend assets
are served by the private `ghostcache-frontend-static` Worker binding.

## Host Routing

| Browser host | Frontend | API and WebSocket origin |
| --- | --- | --- |
| `ghostcache.app` | `FRONTEND_SERVICE` | `https://dev.ghostcache.app` |
| `www.ghostcache.app` | `FRONTEND_SERVICE` | `https://dev.ghostcache.app` |
| `aws-dev.ghostcache.app` | `FRONTEND_SERVICE` | AWS ALB through `aws-origin-dev.ghostcache.app` |

For AWS requests, the Worker uses Cloudflare `resolveOverride`. The URL and
`Host` remain `aws-dev.ghostcache.app`, while DNS resolution uses the Terraform
managed origin alias. This avoids Worker recursion and preserves the hostname
validated by the embedded API gateway. The origin alias is not a client URL.
For API subrequests, the Worker replaces spoofable forwarding values and seeds
`X-Real-IP` from Cloudflare's connection address so Cloudflare writes the same
strict value to `CF-Connecting-IP` at the origin.

Frontend requests never receive API credentials. The Worker removes cookies,
authorization, and inbound edge-proof headers before invoking the static
service binding.

## Deployment

The checked-in Wrangler configuration retains the existing
`ghostcache-edge-staging` Worker name and defines all public routes. The GitHub
Actions workflow deploys it on relevant `main` changes or manual dispatch.

Required repository secrets:

- `CLOUDFLARE_API_TOKEN`
- `CLOUDFLARE_ACCOUNT_ID`
- `EDGE_SHARED_SECRET`

The Cloudflare token needs Workers script and route edit access plus zone read
access for `ghostcache.app`. `EDGE_SHARED_SECRET` is forwarded only to API
origins as `X-Ghostcache-Edge-Auth`.
The value must match the API secret in both Fly and the AWS ECS SSM parameter;
Cloudflare does not expose a deployed Worker secret for Terraform to copy.

Deploy `ghostcache-frontend-static` before this Worker because Cloudflare must
resolve the service binding during deployment. The AWS Terraform runtime must
be active before testing `aws-dev.ghostcache.app`; it owns the origin DNS alias,
ALB, and API service.

## Local Validation

```bash
cd cloudflare-worker
npm install
npm test
npm run dev
```

See [cloudflare-worker/README.md](cloudflare-worker/README.md) for route policy,
cache behavior, and implementation details.
