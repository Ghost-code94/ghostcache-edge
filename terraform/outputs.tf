output "nginx_proxy_url" {
  description = "Cloud Run URL for nginx reverse proxy"
  value       = google_cloud_run_v2_service.nginx_proxy.uri
}

output "image_ref" {
  description = "Artifact Registry image reference used by Cloud Run"
  value       = local.image_ref
}
