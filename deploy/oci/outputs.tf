output "public_ip" {
  value       = oci_core_instance.app.public_ip
  description = "서버 공인 IP"
}

output "dns_record" {
  value       = "DNS에 A 레코드를 넣으세요: ${var.domain} → ${oci_core_instance.app.public_ip}"
  description = "도메인 관리 화면에서 할 일"
}

output "site_url" {
  value = "https://${var.domain}"
}

output "setup_url" {
  value       = nonsensitive("https://${var.domain}/setup?token=${random_password.setup_token.result}")
  description = "설치가 끝나고 HTTPS가 준비되면(DNS 반영 후 몇 분) 이 링크로 Google 로그인과 운영자를 설정한다. 비밀번호처럼 다룰 것."
}

output "backup_bucket" {
  value = local.backup_bucket
}

output "log_bucket" {
  value = local.log_bucket
}

output "next_steps" {
  value = <<-EOT
    1) 도메인 DNS에 A 레코드 ${var.domain} → ${oci_core_instance.app.public_ip} 를 넣습니다(Cloudflare라면 프록시 끔).
    2) 서버가 스스로 설치를 마치고(10~20분) DNS가 반영되면 HTTPS 인증서를 자동으로 받습니다.
    3) setup_url 을 열어 Google 로그인(클라이언트 ID·보안 비밀)과 운영자 이메일을 넣습니다.
    설치 진행 상황: OCI 콘솔 → 인스턴스 → 콘솔 기록(Console history).
  EOT
}
