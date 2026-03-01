variable "gcp_project" {
  type = string
}

variable "gcp_region" {
  type    = string
  default = "us-central1"
}

variable "service_name" {
  type    = string
  default = "ghost-proxy"
}

variable "service_account_email" {
  type = string
}

variable "artifact_repository" {
  type    = string
  default = "ghostcache"
}

variable "image_name" {
  type    = string
  default = "ghostcache_app_nginx"
}

variable "image_tag" {
  type    = string
  default = "latest"
}

variable "api_url" {
  type = string
}

variable "frontend_url" {
  type = string
}

variable "deploy_timestamp" {
  type    = string
  default = "manual"
}

variable "allow_unauthenticated" {
  type    = bool
  default = true
}
