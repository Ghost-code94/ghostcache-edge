# Nginx Deployment Audit and Split Plan

## Current State in BAAS

### Source of truth
- Runtime config and image assets are in `BAAS/nginx/*`.
- Main OpenResty config is `BAAS/nginx/nginx.conf`.

### Build/deploy paths in BAAS workflows
- `BAAS/.github/workflows/nginx.yaml`
  - Self-hosted runner
  - Docker Buildx
  - Pushes `ghostcode94/nginx-io:latest`
- `BAAS/.github/workflows/ar.yaml`
  - Optional build flag `build_nginx`
  - Pushes `us-central1-docker.pkg.dev/ghostcache/ghostcache/ghostcache_app_nginx:latest`

### Infra ownership
- Runtime service ownership remains outside this repo.
- WIF/GitHub federation pattern is already proven in existing repos.

### GCP workflow pattern reference
- `db-migrator/.github/workflows/gradle-build.yaml` uses:
  - `google-github-actions/auth@v2` with WIF
  - `google-github-actions/setup-gcloud@v2`
  - Artifact Registry push using `gcloud auth configure-docker`

## New Independent Repo: `ghostcache-nginx`

This repo now contains:
- `nginx/*` extracted from BAAS
- `.github/workflows/nginx-gcp.yaml` (WIF-based build/push only; mirrors BAAS `ar.yaml` behavior for nginx image publishing)

## Cutover Plan

1. Configure GitHub secrets and variables in the new repo.
2. Run `nginx-gcp.yaml` manually (`workflow_dispatch`) or push to `main` to build + push image to Artifact Registry.
3. Validate proxy routes and headers after your existing GCP runtime picks up the new image.
4. Point DNS/traffic to new service revision as needed.
5. Retire BAAS nginx workflows:
   - `BAAS/.github/workflows/nginx.yaml`
   - nginx branch in `BAAS/.github/workflows/ar.yaml`
6. After stability window, remove `BAAS/nginx` folder.

## Rollback

- Re-run BAAS `ar.yaml` with `build_nginx=true` and republish prior image.
- Or roll back the runtime service to a prior image/revision in your existing GCP deployment flow.
