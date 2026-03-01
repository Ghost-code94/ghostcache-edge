# ghostcache-nginx

Standalone OpenResty/Nginx reverse-proxy repository extracted from `BAAS/nginx`.

This repo is intended to evolve independently from BAAS while preserving the current proxy behavior.

## What Was Split Out

- `nginx/nginx.conf`
- `nginx/default` (legacy/simple config)
- `nginx/entrypoint.sh`
- `nginx/wait-for-certs.sh`
- `nginx/Dockerfile`

## Deployment Model (GCP)

This repo follows the same GCP patterns already used in your stack:

- **GitHub Actions + Workload Identity Federation (WIF)** (same auth flow pattern as `db-migrator/.github/workflows/gradle-build.yaml`)
- **Artifact Registry image push**
- Runtime deployment in GCP remains external (same model as BAAS image pipelines)

## GitHub Secrets Needed

- `GCP_WORKLOAD_IDENTITY_PROVIDER`
- `GCP_SERVICE_ACCOUNT_EMAIL`

## GitHub Variables Recommended

- `GCP_PROJECT_ID` (default fallback in workflow: `ghostcache`)
- `GCP_REGION` (default fallback: `us-central1`)
- `GCP_ARTIFACT_REPOSITORY` (default fallback: `ghostcache`)

## Local Build

```bash
docker build -t ghostcache-nginx:dev -f nginx/Dockerfile .
```

## Migration Notes

1. Keep BAAS nginx deployment running until this repo is validated.
2. Point CI/CD to this repo workflow for image build/push.
3. Move/retire `BAAS/.github/workflows/nginx.yaml` once cutover is confirmed.
4. Optionally remove `BAAS/nginx` after successful cutover.
