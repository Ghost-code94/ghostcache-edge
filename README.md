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

- GitHub Actions + Workload Identity Federation (WIF)
- Artifact Registry image push
- Runtime deployment in GCP remained external

## GitHub Secrets Needed

- `GCP_WORKLOAD_IDENTITY_PROVIDER`
- `GCP_SERVICE_ACCOUNT_EMAIL`
- `GCP_PROJECT_ID`
- `GCP_REGION`
- `GCP_ARTIFACT_REPOSITORY`

## Local Build

```bash
docker build -t ghostcache-nginx:dev -f nginx/Dockerfile .
```

## Fly Notes

- App config: [fly.toml](/Users/ghost/Founder/ghostcacheApp/ghostcache-nginx/fly.toml)
- Keep OAuth/public callbacks on `https://ghostcache.app/...`
- Do not switch OAuth redirect URLs to a `fly.dev` hostname
- This proxy no longer depends on the GCP metadata server for upstream auth

## Migration Notes

1. Keep BAAS nginx deployment running until this repo is validated.
2. Point CI/CD to this repo workflow for image build/push.
3. Move/retire `BAAS/.github/workflows/nginx.yaml` once cutover is confirmed.
4. Optionally remove `BAAS/nginx` after successful cutover.
