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

This repo can now run as a Fly edge proxy in front of the existing Fly apps:

- `ghostcache-nginx` terminates public HTTP traffic for `ghostcache.app`
- upstream API target defaults to `https://ghostcache-api.fly.dev`
- upstream frontend target defaults to `https://ghostcache-frontend.fly.dev`
- public TLS should be handled by Fly certificates, not by the container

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

## Cloudflare Worker Draft

A non-production Cloudflare Worker replacement draft lives under:

- [cloudflare-worker/README.md](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/README.md)
- [cloudflare-worker/src/index.js](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/src/index.js)

This is only a migration scaffold. It does not modify the live Nginx config.

The draft is now deployable as an isolated staging Worker on `workers.dev` via:

- [cloudflare-worker/wrangler.toml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/wrangler.toml)
- [cloudflare-worker/package.json](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/cloudflare-worker/package.json)
- [cloudflare-worker-staging.yaml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/.github/workflows/cloudflare-worker-staging.yaml)
