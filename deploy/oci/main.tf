data "oci_identity_tenancy" "this" {
  tenancy_id = var.tenancy_ocid
}

data "oci_identity_regions" "all" {}

data "oci_identity_availability_domains" "ads" {
  compartment_id = var.tenancy_ocid
}

data "oci_objectstorage_namespace" "this" {
  compartment_id = var.tenancy_ocid
}

data "oci_core_images" "ubuntu" {
  compartment_id           = var.compartment_ocid
  operating_system         = "Canonical Ubuntu"
  operating_system_version = "24.04"
  shape                    = var.instance_shape
  sort_by                  = "TIMECREATED"
  sort_order               = "DESC"
}

resource "random_string" "suffix" {
  length  = 5
  upper   = false
  special = false
}

# 웹 설정 화면(/setup) 토큰
resource "random_password" "setup_token" {
  length  = 48
  special = false
}

locals {
  home_region   = one([for r in data.oci_identity_regions.all.regions : r.name if r.key == data.oci_identity_tenancy.this.home_region_key])
  is_flex       = length(regexall("Flex$", var.instance_shape)) > 0
  namespace     = data.oci_objectstorage_namespace.this.namespace
  backup_bucket = "${var.name_prefix}-backups-${random_string.suffix.result}"
  log_bucket    = "${var.name_prefix}-logs-${random_string.suffix.result}"
  raw_base      = replace(replace(var.repo_url, "https://github.com/", "https://raw.githubusercontent.com/"), "/\\.git$/", "")
  bootstrap_url = "${local.raw_base}/${var.branch}/deploy/bootstrap.sh"
  policy_scope  = var.compartment_ocid == var.tenancy_ocid ? "tenancy" : "compartment id ${var.compartment_ocid}"
}

# ---------------------------------------------------------------- 네트워크
resource "oci_core_vcn" "main" {
  compartment_id = var.compartment_ocid
  cidr_blocks    = ["10.20.0.0/16"]
  display_name   = "${var.name_prefix}-vcn"
  dns_label      = "uniwiki"
}

resource "oci_core_internet_gateway" "main" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.main.id
  display_name   = "${var.name_prefix}-igw"
  enabled        = true
}

resource "oci_core_route_table" "public" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.main.id
  display_name   = "${var.name_prefix}-public-rt"
  route_rules {
    destination       = "0.0.0.0/0"
    destination_type  = "CIDR_BLOCK"
    network_entity_id = oci_core_internet_gateway.main.id
  }
}

resource "oci_core_security_list" "public" {
  compartment_id = var.compartment_ocid
  vcn_id         = oci_core_vcn.main.id
  display_name   = "${var.name_prefix}-public-sl"

  egress_security_rules {
    destination = "0.0.0.0/0"
    protocol    = "all"
  }

  ingress_security_rules {
    protocol = "6"
    source   = "0.0.0.0/0"
    tcp_options {
      min = 80
      max = 80
    }
  }

  ingress_security_rules {
    protocol = "6"
    source   = "0.0.0.0/0"
    tcp_options {
      min = 443
      max = 443
    }
  }

  dynamic "ingress_security_rules" {
    for_each = var.ssh_public_key == "" ? [] : [1]
    content {
      protocol = "6"
      source   = var.ssh_source_cidr
      tcp_options {
        min = 22
        max = 22
      }
    }
  }

  # 경로 MTU 탐색
  ingress_security_rules {
    protocol = "1"
    source   = "0.0.0.0/0"
    icmp_options {
      type = 3
      code = 4
    }
  }
}

resource "oci_core_subnet" "public" {
  compartment_id             = var.compartment_ocid
  vcn_id                     = oci_core_vcn.main.id
  cidr_block                 = "10.20.1.0/24"
  display_name               = "${var.name_prefix}-public"
  dns_label                  = "public"
  route_table_id             = oci_core_route_table.public.id
  security_list_ids          = [oci_core_security_list.public.id]
  prohibit_public_ip_on_vnic = false
}

# ---------------------------------------------------------------- 서버
resource "oci_core_instance" "app" {
  compartment_id      = var.compartment_ocid
  availability_domain = data.oci_identity_availability_domains.ads.availability_domains[var.availability_domain_number - 1].name
  display_name        = "${var.name_prefix}-server"
  shape               = var.instance_shape

  dynamic "shape_config" {
    for_each = local.is_flex ? [1] : []
    content {
      ocpus         = var.flex_ocpus
      memory_in_gbs = var.flex_memory_gbs
    }
  }

  source_details {
    source_type             = "image"
    source_id               = data.oci_core_images.ubuntu.images[0].id
    boot_volume_size_in_gbs = var.boot_volume_gbs
  }

  create_vnic_details {
    subnet_id        = oci_core_subnet.public.id
    assign_public_ip = true
    hostname_label   = "uniwiki"
  }

  metadata = merge(
    {
      user_data = base64encode(templatefile("${path.module}/cloud-init.yaml.tftpl", {
        repo_url          = var.repo_url
        branch            = var.branch
        domain            = var.domain
        admin_emails      = var.admin_emails
        letsencrypt_email = var.letsencrypt_email
        setup_token       = random_password.setup_token.result
        auto_deploy       = var.auto_deploy ? "1" : "0"
        namespace         = local.namespace
        backup_bucket     = local.backup_bucket
        log_bucket        = local.log_bucket
        bootstrap_url     = local.bootstrap_url
      }))
    },
    var.ssh_public_key == "" ? {} : { ssh_authorized_keys = var.ssh_public_key },
  )

  # 이미지가 새로 나오거나 입력값을 바꿔도 서버를 다시 만들지 않는다(설정은 웹 화면에서 바꾼다).
  lifecycle {
    ignore_changes = [metadata, source_details[0].source_id]
  }
}
