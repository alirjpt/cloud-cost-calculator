variable "region" {
  description = "AWS region for all resources"
  type        = string
  default     = "us-east-1"
}

variable "alert_email" {
  description = "Email address to subscribe for budget alerts"
  type        = string
}

variable "monthly_budget_amount" {
  description = "Monthly budget amount in USD for alerts"
  type        = number
  default     = 1
}