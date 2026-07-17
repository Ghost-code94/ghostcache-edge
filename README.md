# ghostcache-nginx

Standalone OpenResty/Nginx reverse-proxy repository extracted from `BAAS/nginx`.

This repo is intended to evolve independently from BAAS while preserving the current proxy behavior.

## What Was Split Out

- `nginx/nginx.conf`
- `nginx/default` (legacy/simple config)
- `nginx/entrypoint.sh`
- `nginx/wait-for-certs.sh`
- `nginx/Dockerfile`

## Deployment Model

The intended public edge is now the Cloudflare Worker under
`cloudflare-worker/`:

- `ghostcache.app` and `www.ghostcache.app` terminate at Cloudflare
- API traffic is forwarded to `https://dev.ghostcache.app`
- frontend traffic uses an internal Cloudflare service binding to the private
  `ghostcache-frontend-static` asset Worker
- the existing Fly frontend URL remains configured only as a temporary rollback
  origin while the static deployment is validated

The Nginx container and Fly configuration remain in the repository for rollback.
They are not deleted by the Cloudflare cutover.

The legacy GCP runtime notes below are historical:

- GitHub Actions originally used Workload Identity Federation (WIF)
- Artifact Registry image push was the old publish path
- Runtime deployment in GCP remained external

## GitHub Secrets Needed

- `DOCKERHUB_USERNAME`
- `DOCKERHUB_TOKEN`
- `DOCKERHUB_NAMESPACE`

## Local Build

```bash
docker build -t ghostcache-nginx:dev -f nginx/Dockerfile .
```

## Fly Notes

- App config: [fly.toml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/fly.toml)
- Keep OAuth/public callbacks on `https://ghostcache.app/...`
- Do not switch OAuth redirect URLs to a `fly.dev` hostname
- This proxy no longer depends on the GCP metadata server for upstream auth
- `ghostcache-nginx` is no longer the intended public edge for `ghostcache.app`
- do not trigger new Fly production deploys for this repo unless you are explicitly using it as rollback capacity

## Migration Notes

1. Keep BAAS nginx deployment running until this repo is validated.
2. Point CI/CD to this repo workflow for image build/push.
3. Move/retire `BAAS/.github/workflows/nginx.yaml` once cutover is confirmed.
4. Optionally remove `BAAS/nginx` after successful cutover.

## Cloudflare Worker

The Cloudflare edge implementation lives under:

- [cloudflare-worker/README.md](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/README.md)
- [cloudflare-worker/src/index.js](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/src/index.js)

It does not modify the Nginx configuration or destroy the existing container.

Frontend-origin traffic now prefers the `FRONTEND_SERVICE` Cloudflare service
binding targeting `ghostcache-frontend-static`. `FRONTEND_URL` remains the Fly
fallback when that binding is absent. The Worker owns SPA `/index.html` rewrites,
keeps missing assets as `404`, and removes browser credentials before forwarding
any frontend-origin request.

The existing Worker service retains its legacy `ghostcache-edge-staging` name to
avoid replacing a live Cloudflare service during this migration. It is deployed
through:

- [cloudflare-worker/wrangler.toml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/wrangler.toml)
- [cloudflare-worker/package.json](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/package.json)
- [cloudflare-worker-staging.yaml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/.github/workflows/cloudflare-worker-staging.yaml)
