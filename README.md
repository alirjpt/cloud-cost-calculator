# Cloud Cost Dashboard

Single-page dashboard + AWS backend to visualize AWS daily costs and trigger budget alerts.

## Features
- Daily cost trend (Chart.js) and totals
- Service-wise breakdown (donut chart)
- Demo mode for portfolio (`?demo=1`)
- Alerts:
  - AWS Budgets -> SNS email at 50% and 100%
  - Lambda optional alert when MTD >= threshold

## Deploy
1. Set variables in `terraform/terraform.tfvars`:
```
alert_email           = "alinawaz9912@gmail.com"
monthly_budget_amount = 1
```
2. `cd terraform && terraform init && terraform apply`
3. Open `dashboard/index.html?demo=1` for demo data, or without `?demo=1` for live data.

## API
`GET /cost?days=30&group=SERVICE` ->
```
{
  "periodStart": "YYYY-MM-DD",
  "periodEnd": "YYYY-MM-DD",
  "total": 123.45,
  "avgDaily": 4.12,
  "totalsDaily": [{"date":"YYYY-MM-DD","amount":3.21}, ...],
  "byService": [{"service":"Amazon EC2","amount":42.3}, ...]
}
```


