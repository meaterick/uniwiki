terraform {
  required_version = ">= 1.2.0"
  required_providers {
    oci = {
      source  = "oracle/oci"
      version = ">= 5.30.0"
    }
    random = {
      source  = "hashicorp/random"
      version = ">= 3.4.0"
    }
    time = {
      source  = "hashicorp/time"
      version = ">= 0.9.0"
    }
  }
}

# Resource Manager가 인증을 넣어 준다.
provider "oci" {
  region = var.region
}

# 권한(IAM) 리소스는 홈 리전에서만 만들 수 있다.
provider "oci" {
  alias  = "home"
  region = local.home_region
}
