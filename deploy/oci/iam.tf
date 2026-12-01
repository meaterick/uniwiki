# 서버가 키 파일 없이(인스턴스 주체) 백업·로그를 올리게 하는 권한과, 버킷 수명 주기 규칙에 필요한 서비스 권한
resource "oci_identity_dynamic_group" "server" {
  count          = var.create_iam ? 1 : 0
  provider       = oci.home
  compartment_id = var.tenancy_ocid
  name           = "${var.name_prefix}-server-${random_string.suffix.result}"
  description    = "UniWiki server instance"
  matching_rule  = "ALL {instance.id = '${oci_core_instance.app.id}'}"
}

resource "oci_identity_policy" "server" {
  count          = var.create_iam ? 1 : 0
  provider       = oci.home
  compartment_id = var.compartment_ocid
  name           = "${var.name_prefix}-server-${random_string.suffix.result}"
  description    = "UniWiki server: upload backups and logs"
  statements = [
    "Allow dynamic-group ${oci_identity_dynamic_group.server[0].name} to manage objects in ${local.policy_scope} where any {target.bucket.name='${local.backup_bucket}', target.bucket.name='${local.log_bucket}'}",
    "Allow dynamic-group ${oci_identity_dynamic_group.server[0].name} to read buckets in ${local.policy_scope}",
  ]
}

resource "oci_identity_policy" "lifecycle" {
  count          = var.create_iam ? 1 : 0
  provider       = oci.home
  compartment_id = var.compartment_ocid
  name           = "${var.name_prefix}-lifecycle-${random_string.suffix.result}"
  description    = "Object Storage lifecycle rules for UniWiki buckets"
  statements = [
    "Allow service objectstorage-${var.region} to manage object-family in ${local.policy_scope}",
  ]
}

# 권한이 퍼지는 데 시간이 걸린다.
resource "time_sleep" "iam_propagation" {
  create_duration = var.create_iam ? "90s" : "0s"
  depends_on      = [oci_identity_policy.server, oci_identity_policy.lifecycle]
}
