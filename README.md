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

- **GitHub Actions + Workload Identity Federation (WIF)** (pattern from `REDIS/google/wif.tf` and `db-migrator` workflow)
- **Artifact Registry image push**
- **Cloud Run deploy**
- **Terraform-managed Cloud Run service**

## GitHub Secrets Needed

- `GCP_WORKLOAD_IDENTITY_PROVIDER`
- `GCP_SERVICE_ACCOUNT_EMAIL`

## GitHub Variables Recommended

- `GCP_PROJECT_ID` (default fallback in workflow: `ghostcache`)
- `GCP_REGION` (default fallback: `us-central1`)
- `GCP_ARTIFACT_REPOSITORY` (default fallback: `ghostcache`)
- `NGINX_SERVICE_NAME` (default fallback: `ghost-proxy`)
- `API_URL` (e.g. `https://api.ghostcache.app`)
- `FRONTEND_URL` (e.g. `https://ghostcache.app`)

## Local Build

```bash
docker build -t ghostcache-nginx:dev -f nginx/Dockerfile .
```

## Terraform

See `terraform/` for independent Cloud Run infrastructure.

```bash
cd terraform
terraform init
terraform plan \
  -var="gcp_project=ghostcache" \
  -var="gcp_region=us-central1" \
  -var="service_account_email=<sa@project.iam.gserviceaccount.com>" \
  -var="api_url=https://api.ghostcache.app" \
  -var="frontend_url=https://ghostcache.app"
```

## Migration Notes

1. Keep BAAS nginx deployment running until this repo is validated.
2. Point CI/CD to this repo workflow for image build/deploy.
3. Move/retire `BAAS/.github/workflows/nginx.yaml` once cutover is confirmed.
4. Optionally remove `BAAS/nginx` after successful cutover.
