terraform {
  required_providers {
    aws = {
      source  = "hashicorp/aws"
      version = "~> 5.0"
    }
  }
  required_version = ">= 1.5.0"
}

provider "aws" {
  region = "us-east-1"
}

# -----------------------------------------------------
# PHASE 1: Use existing S3 bucket (no deletion attempt)
# -----------------------------------------------------
data "aws_s3_bucket" "dashboard_bucket" {
  bucket = "cloud-cost-dashboard-f15a966a"
}

# -----------------------------------------------------
# PHASE 2: IAM Role for Lambda
# -----------------------------------------------------
resource "aws_iam_role" "lambda_exec_role" {
  name = "lambda_execution_role"

  assume_role_policy = jsonencode({
    Version = "2012-10-17",
    Statement = [{
      Action = "sts:AssumeRole",
      Effect = "Allow",
      Principal = {
        Service = "lambda.amazonaws.com"
      }
    }]
  })
}

# Attach basic Lambda permissions
resource "aws_iam_role_policy_attachment" "lambda_basic_execution" {
  role       = aws_iam_role.lambda_exec_role.name
  policy_arn = "arn:aws:iam::aws:policy/service-role/AWSLambdaBasicExecutionRole"
}

# Attach custom inline Cost Explorer permissions (since AWSCostExplorerReadOnlyAccess fails)
resource "aws_iam_role_policy" "lambda_cost_explorer_inline" {
  name = "lambda_cost_explorer_inline_policy"
  role = aws_iam_role.lambda_exec_role.id

  policy = jsonencode({
    Version = "2012-10-17",
    Statement = [
      {
        Effect   = "Allow",
        Action   = [
          "ce:GetCostAndUsage",
          "ce:GetDimensionValues",
          "ce:GetCostForecast"
        ],
        Resource = "*"
      }
      ,
      {
        Effect = "Allow",
        Action = [
          "sns:Publish"
        ],
        Resource = aws_sns_topic.billing_alerts.arn
      }
    ]
  })
}

# -----------------------------------------------------
# PHASE 3: Lambda Function
# -----------------------------------------------------
resource "aws_lambda_function" "cost_calculator" {
  function_name = "cost_calculator"
  role          = aws_iam_role.lambda_exec_role.arn
  handler       = "lambda_function.lambda_handler"
  runtime       = "python3.9"
  filename      = "${path.module}/lambda/lambda_function.zip"
  timeout       = 10
  environment {
    variables = {
      ALERT_TOPIC_ARN  = aws_sns_topic.billing_alerts.arn
      THRESHOLD_USD    = tostring(var.monthly_budget_amount)
      AWS_REGION       = var.region
    }
  }
}

# -----------------------------------------------------
# PHASE 4: API Gateway
# -----------------------------------------------------
resource "aws_apigatewayv2_api" "lambda_api" {
  name          = "dashboard_api"
  protocol_type = "HTTP"
}

resource "aws_apigatewayv2_integration" "lambda_integration" {
  api_id                 = aws_apigatewayv2_api.lambda_api.id
  integration_type       = "AWS_PROXY"
  integration_uri        = aws_lambda_function.cost_calculator.invoke_arn
  payload_format_version = "2.0"
}

resource "aws_apigatewayv2_route" "lambda_route" {
  api_id    = aws_apigatewayv2_api.lambda_api.id
  route_key = "GET /cost"
  target    = "integrations/${aws_apigatewayv2_integration.lambda_integration.id}"
}

resource "aws_apigatewayv2_stage" "default_stage" {
  api_id      = aws_apigatewayv2_api.lambda_api.id
  name        = "$default"
  auto_deploy = true
}

# -----------------------------------------------------
# PHASE 5: Lambda invoke permissions
# -----------------------------------------------------
resource "aws_lambda_permission" "api_gateway_permission" {
  statement_id  = "AllowExecutionFromAPIGateway"
  action        = "lambda:InvokeFunction"
  function_name = aws_lambda_function.cost_calculator.function_name
  principal     = "apigateway.amazonaws.com"
  source_arn    = "${aws_apigatewayv2_api.lambda_api.execution_arn}/*/*"
}

# -----------------------------------------------------
# PHASE 6: SNS Billing Alerts
# -----------------------------------------------------
resource "aws_sns_topic" "billing_alerts" {
  name = "billing_alerts_topic"
}

resource "aws_sns_topic_subscription" "email_subscription" {
  topic_arn = aws_sns_topic.billing_alerts.arn
  protocol  = "email"
  endpoint  = var.alert_email
}

# -----------------------------------------------------
# PHASE 7: AWS Budgets (monthly) -> SNS notification
# -----------------------------------------------------
resource "aws_budgets_budget" "monthly_cost_budget" {
  name              = "monthly_cost_budget"
  budget_type       = "COST"
  limit_amount      = tostring(var.monthly_budget_amount)
  limit_unit        = "USD"
  time_unit         = "MONTHLY"
  cost_types {
    include_credit             = true
    include_discount           = true
    include_other_subscription = true
    include_refund             = true
    include_subscription       = true
    include_support            = true
    include_tax                = true
    use_amortized              = false
    use_blended                = false
  }

  notification {
    comparison_operator = "GREATER_THAN"
    notification_type   = "ACTUAL"
    threshold           = 50
    threshold_type      = "PERCENTAGE"
    subscriber_sns_topic_arns = [aws_sns_topic.billing_alerts.arn]
  }

  notification {
    comparison_operator = "GREATER_THAN"
    notification_type   = "ACTUAL"
    threshold           = 100
    threshold_type      = "PERCENTAGE"
    subscriber_sns_topic_arns = [aws_sns_topic.billing_alerts.arn]
  }
}

# -----------------------------------------------------
# OUTPUTS
# -----------------------------------------------------
output "api_endpoint" {
  description = "Invoke this URL to get cost data"
  value       = "https://${aws_apigatewayv2_api.lambda_api.id}.execute-api.us-east-1.amazonaws.com"
}

output "website_url" {
  description = "Your existing S3 hosted website URL"
  value       = "http://${data.aws_s3_bucket.dashboard_bucket.bucket}.s3-website-us-east-1.amazonaws.com"
}
