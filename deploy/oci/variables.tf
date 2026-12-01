# Resource Manager가 자동으로 채우는 값
variable "tenancy_ocid" {
  type = string
}

variable "region" {
  type = string
}

variable "compartment_ocid" {
  type        = string
  description = "서버와 버킷을 만들 구획"
}

# 필수 입력
variable "domain" {
  type        = string
  description = "사이트 도메인(예: uniwiki.kr). 설치 후 DNS A 레코드를 출력된 IP로 지정한다."
  validation {
    condition     = can(regex("^([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\\.)+[a-z]{2,63}$", var.domain))
    error_message = "도메인 형식이 아닙니다. 소문자로 입력하세요(예: uniwiki.kr)."
  }
}

variable "admin_emails" {
  type        = string
  default     = ""
  description = "운영자가 될 Google 이메일(쉼표로 여러 개). 설정 화면에서도 바꿀 수 있다."
}

# 서버
variable "instance_shape" {
  type        = string
  default     = "VM.Standard.E2.1.Micro"
  description = "Always Free: VM.Standard.E2.1.Micro(1GB) 또는 VM.Standard.A1.Flex(ARM)"
}

variable "flex_ocpus" {
  type    = number
  default = 1
}

variable "flex_memory_gbs" {
  type    = number
  default = 6
}

variable "boot_volume_gbs" {
  type    = number
  default = 50
}

variable "availability_domain_number" {
  type        = number
  default     = 1
  description = "가용성 도메인 번호(서울·춘천은 1)"
}

variable "ssh_public_key" {
  type        = string
  default     = ""
  description = "(선택) 비상용 SSH 공개 키. 비워 두면 22번 포트를 열지 않는다."
}

variable "ssh_source_cidr" {
  type    = string
  default = "0.0.0.0/0"
}

# 고급
variable "letsencrypt_email" {
  type    = string
  default = ""
}

variable "repo_url" {
  type    = string
  default = "https://github.com/meaterick/uniwiki.git"
}

variable "branch" {
  type    = string
  default = "main"
}

variable "auto_deploy" {
  type        = bool
  default     = true
  description = "main 브랜치에 테스트를 통과한 커밋이 올라오면 자동 배포"
}

variable "create_iam" {
  type        = bool
  default     = true
  description = "서버가 백업·로그를 올릴 권한(동적 그룹·정책)과 버킷 수명 주기 권한을 만든다. 테넌시 관리자 권한 필요."
}

variable "log_retention_days" {
  type        = number
  default     = 365
  description = "로그 보관 일수(개인정보처리방침의 접속 기록 보관 기간과 맞춘다)"
}

variable "name_prefix" {
  type    = string
  default = "uniwiki"
}
