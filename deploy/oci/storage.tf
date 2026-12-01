# 백업·로그 보관 버킷(비공개)과 보관 기간 규칙
resource "oci_objectstorage_bucket" "backups" {
  compartment_id = var.compartment_ocid
  namespace      = local.namespace
  name           = local.backup_bucket
  access_type    = "NoPublicAccess"
  storage_tier   = "Standard"
}

resource "oci_objectstorage_bucket" "logs" {
  compartment_id = var.compartment_ocid
  namespace      = local.namespace
  name           = local.log_bucket
  access_type    = "NoPublicAccess"
  storage_tier   = "Standard"
}

# 일간 7개·주간 4개 보관(명세 확정), 배포 전·수동 백업은 30일
resource "oci_objectstorage_object_lifecycle_policy" "backups" {
  count     = var.create_iam ? 1 : 0
  namespace = local.namespace
  bucket    = oci_objectstorage_bucket.backups.name

  rules {
    name        = "daily-7-days"
    action      = "DELETE"
    is_enabled  = true
    target      = "objects"
    time_amount = 7
    time_unit   = "DAYS"
    object_name_filter {
      inclusion_prefixes = ["daily/"]
    }
  }

  rules {
    name        = "weekly-28-days"
    action      = "DELETE"
    is_enabled  = true
    target      = "objects"
    time_amount = 28
    time_unit   = "DAYS"
    object_name_filter {
      inclusion_prefixes = ["weekly/"]
    }
  }

  rules {
    name        = "predeploy-manual-30-days"
    action      = "DELETE"
    is_enabled  = true
    target      = "objects"
    time_amount = 30
    time_unit   = "DAYS"
    object_name_filter {
      inclusion_prefixes = ["predeploy/", "manual/"]
    }
  }

  depends_on = [time_sleep.iam_propagation]
}

resource "oci_objectstorage_object_lifecycle_policy" "logs" {
  count     = var.create_iam ? 1 : 0
  namespace = local.namespace
  bucket    = oci_objectstorage_bucket.logs.name

  rules {
    name        = "archive-after-30-days"
    action      = "ARCHIVE"
    is_enabled  = true
    target      = "objects"
    time_amount = 30
    time_unit   = "DAYS"
  }

  rules {
    name        = "delete-after-retention"
    action      = "DELETE"
    is_enabled  = true
    target      = "objects"
    time_amount = var.log_retention_days
    time_unit   = "DAYS"
  }

  depends_on = [time_sleep.iam_propagation]
}
