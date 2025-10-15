import boto3
import json
import os
from datetime import datetime, timedelta, timezone


def _get_query_params(event):
    try:
        qp = event.get('queryStringParameters') or {}
        return {k: v for k, v in qp.items() if v is not None}
    except Exception:
        return {}


def _iso_date(d):
    return d.strftime('%Y-%m-%d')


def _get_daily_costs(client, start_iso, end_iso):
    resp = client.get_cost_and_usage(
        TimePeriod={'Start': start_iso, 'End': end_iso},
        Granularity='DAILY',
        Metrics=['UnblendedCost']
    )
    items = []
    for r in resp.get('ResultsByTime', []):
        date = r['TimePeriod']['Start']
        amount = float(r['Total']['UnblendedCost']['Amount'])
        items.append({'date': date, 'amount': amount})
    return items


def _get_by_service(client, start_iso, end_iso):
    resp = client.get_cost_and_usage(
        TimePeriod={'Start': start_iso, 'End': end_iso},
        Granularity='MONTHLY',
        Metrics=['UnblendedCost'],
        GroupBy=[{'Type': 'DIMENSION', 'Key': 'SERVICE'}]
    )
    by_service = []
    for r in resp.get('ResultsByTime', []):
        for group in r.get('Groups', []):
            service = group['Keys'][0]
            amount = float(group['Metrics']['UnblendedCost']['Amount'])
            by_service.append({'service': service, 'amount': amount})
    # aggregate duplicates across months (should be one month when querying current month)
    agg = {}
    for item in by_service:
        agg[item['service']] = agg.get(item['service'], 0.0) + item['amount']
    return [{'service': k, 'amount': v} for k, v in sorted(agg.items(), key=lambda x: x[1], reverse=True)]


def lambda_handler(event, context):
    region = os.environ.get('AWS_REGION', 'us-east-1')
    client = boto3.client('ce', region_name=region)  # Cost Explorer
    sns = boto3.client('sns', region_name=region)

    qp = _get_query_params(event)
    try:
        days = int(qp.get('days', '30'))
    except ValueError:
        days = 30
    group = (qp.get('group') or '').upper()

    # Use UTC dates and end at yesterday to avoid partial day zeros
    today = datetime.now(timezone.utc).date()
    end_date = today - timedelta(days=0)  # CE end is exclusive; we'll pass today to include up to yesterday
    start_date = end_date - timedelta(days=days)

    start_iso = _iso_date(start_date)
    end_iso = _iso_date(end_date)

    totals_daily = _get_daily_costs(client, start_iso, end_iso)
    total_amount = sum(d['amount'] for d in totals_daily)
    avg_daily = (total_amount / len(totals_daily)) if totals_daily else 0.0

    by_service = []
    if group == 'SERVICE':
        by_service = _get_by_service(client, start_iso, end_iso)

    body = {
        'periodStart': totals_daily[0]['date'] if totals_daily else start_iso,
        'periodEnd': totals_daily[-1]['date'] if totals_daily else end_iso,
        'total': total_amount,
        'avgDaily': avg_daily,
        'totalsDaily': totals_daily,
        'byService': by_service
    }

    # Optional SNS alert if threshold crossed
    try:
        threshold = float(os.environ.get('THRESHOLD_USD', '0'))
        topic_arn = os.environ.get('ALERT_TOPIC_ARN')
        if topic_arn and threshold > 0 and total_amount >= threshold:
            sns.publish(
                TopicArn=topic_arn,
                Subject=f"Cost Alert: MTD spend ${total_amount:.2f} exceeded ${threshold:.2f}",
                Message=json.dumps({
                    'total': total_amount,
                    'threshold': threshold,
                    'periodStart': body['periodStart'],
                    'periodEnd': body['periodEnd']
                })
            )
    except Exception as e:
        # Do not fail the request on alerting errors
        print(f"Alert publish error: {e}")

    return {
        'statusCode': 200,
        'headers': {
            'Content-Type': 'application/json',
            'Cache-Control': 'no-store',
            'Access-Control-Allow-Origin': '*',
            'Access-Control-Allow-Headers': 'Content-Type',
            'Access-Control-Allow-Methods': 'GET,OPTIONS'
        },
        'body': json.dumps(body)
    }
