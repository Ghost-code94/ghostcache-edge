locals {
  image_ref = "${var.gcp_region}-docker.pkg.dev/${var.gcp_project}/${var.artifact_repository}/${var.image_name}:${var.image_tag}"
}

resource "google_cloud_run_v2_service" "nginx_proxy" {
  name     = var.service_name
  location = var.gcp_region
  ingress  = "INGRESS_TRAFFIC_ALL"

  template {
    service_account                  = var.service_account_email
    timeout                          = "60s"
    max_instance_request_concurrency = 500

    scaling {
      min_instance_count = 0
      max_instance_count = 1
    }

    containers {
      image = local.image_ref

      ports {
        container_port = 80
      }

      resources {
        cpu_idle = true
        limits = {
          cpu    = "1"
          memory = "256Mi"
        }
      }

      env {
        name  = "API_URL"
        value = var.api_url
      }

      env {
        name  = "FRONTEND_URL"
        value = var.frontend_url
      }

      env {
        name  = "DEPLOY_TIMESTAMP"
        value = var.deploy_timestamp
      }
    }

    annotations = {
      "run.googleapis.com/cpu-throttling"    = "true"
      "run.googleapis.com/startup-cpu-boost" = "true"
    }
  }

  traffic {
    percent = 100
    type    = "TRAFFIC_TARGET_ALLOCATION_TYPE_LATEST"
  }
}

resource "google_cloud_run_v2_service_iam_member" "public_invoker" {
  count    = var.allow_unauthenticated ? 1 : 0
  project  = var.gcp_project
  location = google_cloud_run_v2_service.nginx_proxy.location
  name     = google_cloud_run_v2_service.nginx_proxy.name
  role     = "roles/run.invoker"
  member   = "allUsers"
}
