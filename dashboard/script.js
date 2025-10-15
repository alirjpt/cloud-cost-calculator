const API_URL = "https://g3betqkpy0.execute-api.us-east-1.amazonaws.com";
const BUDGET_LIMIT = 100;

function formatUsd(value) {
  return `$${value.toFixed(2)}`;
}

function setStatus(total) {
  const statusEl = document.getElementById('status');
  const withinBudget = total <= BUDGET_LIMIT;
  statusEl.textContent = withinBudget ? '✅ Within Budget' : '⚠️ Over Budget';
  statusEl.classList.remove('status-ok', 'status-warn');
  statusEl.classList.add(withinBudget ? 'status-ok' : 'status-warn');
}

function setBadgeColor(el, level) {
  // level: 'ok' | 'warn'
  el.classList.remove('bg-emerald-400/80','bg-cyan-400/80','bg-slate-400/80','bg-rose-400/80');
  if (level === 'warn') el.classList.add('bg-rose-400/80');
  else el.classList.add('bg-emerald-400/80');
}

function countUp(el, toValue, durationMs = 900) {
  const start = performance.now();
  const fromValue = 0;
  function frame(now) {
    const progress = Math.min(1, (now - start) / durationMs);
    const eased = 1 - Math.pow(1 - progress, 3);
    const value = fromValue + (toValue - fromValue) * eased;
    el.textContent = formatUsd(value);
    if (progress < 1) requestAnimationFrame(frame);
  }
  requestAnimationFrame(frame);
}

function projectEndOfMonth(currentTotal, dataset) {
  if (!dataset.length) return 0;
  const byDate = dataset.map(d => ({ ...d, day: new Date(d.date).getDate() }));
  const daysSoFar = byDate.length;
  const avgDaily = currentTotal / daysSoFar;
  const today = new Date(byDate[byDate.length - 1].date);
  const year = today.getUTCFullYear();
  const month = today.getUTCMonth();
  const lastDay = new Date(Date.UTC(year, month + 1, 0)).getUTCDate();
  return avgDaily * lastDay;
}

function getQueryFlag(name) {
  const sp = new URLSearchParams(window.location.search);
  return sp.has(name);
}

function generateDemoData(days = 30) {
  const today = new Date();
  const out = [];
  let base = 4.2;
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(today);
    d.setDate(today.getDate() - i);
    const jitter = (Math.sin(i) + Math.random() - 0.5) * 0.8;
    const amount = Math.max(0.2, base + jitter);
    out.push({ date: d.toISOString().slice(0, 10), amount: Number(amount.toFixed(2)) });
  }
  const services = [
    { service: 'Amazon EC2', amount: 42.3 },
    { service: 'Amazon S3', amount: 18.1 },
    { service: 'Amazon RDS', amount: 13.7 },
    { service: 'AWS Lambda', amount: 6.4 },
    { service: 'Amazon CloudWatch', amount: 3.2 }
  ];
  return {
    periodStart: out[0].date,
    periodEnd: out[out.length - 1].date,
    totalsDaily: out,
    total: out.reduce((s, x) => s + x.amount, 0),
    avgDaily: out.reduce((s, x) => s + x.amount, 0) / out.length,
    byService: services
  };
}

async function fetchBillingData() {
  const loader = document.getElementById('loader');
  const content = document.getElementById('content');
  const errorCard = document.getElementById('error');

  try {
    loader.classList.remove('hidden');
    content.classList.add('hidden');
    errorCard.classList.add('hidden');

    const demo = getQueryFlag('demo');
    let payload;
    if (demo) {
      payload = generateDemoData(30);
    } else {
      const response = await fetch(`${API_URL}/cost?days=30&group=SERVICE`, { cache: 'no-store' });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      payload = await response.json();
    }

    const data = (payload.totalsDaily || [])
      .filter(d => d && d.date && typeof d.amount === 'number')
      .sort((a, b) => new Date(a.date) - new Date(b.date));

    document.getElementById('period-info').textContent = `${payload.periodStart || '—'} → ${payload.periodEnd || '—'}`;

    const total = typeof payload.total === 'number' ? payload.total : data.reduce((s, i) => s + i.amount, 0);
    const projected = projectEndOfMonth(total, data);

    setStatus(total);
    countUp(document.getElementById('total-cost'), total);
    countUp(document.getElementById('this-month-total'), total);
    document.getElementById('last-month-total').textContent = 'Calculating…';
    countUp(document.getElementById('projected-total'), projected);

    // Badges
    setBadgeColor(document.getElementById('badge-this-month'), total > BUDGET_LIMIT ? 'warn' : 'ok');
    setBadgeColor(document.getElementById('badge-projected'), projected > BUDGET_LIMIT ? 'warn' : 'ok');

    // Last month (simple heuristic: previous calendar month sum if present in data)
    const lastMonthTotal = estimateLastMonth(data);
    if (lastMonthTotal != null) {
      countUp(document.getElementById('last-month-total'), lastMonthTotal);
      setBadgeColor(document.getElementById('badge-last-month'), lastMonthTotal > BUDGET_LIMIT ? 'warn' : 'ok');
    } else {
      document.getElementById('last-month-total').textContent = 'N/A';
    }

    renderChart(data);
    renderTable(data);
    renderServiceBreakdown(payload.byService || [], total);

    loader.classList.add('hidden');
    content.classList.remove('hidden');
  } catch (error) {
    console.error('Error fetching cost data:', error);
    loader.classList.add('hidden');
    errorCard.classList.remove('hidden');
  }
}

function estimateLastMonth(data) {
  if (!data.length) return null;
  const lastDate = new Date(data[data.length - 1].date);
  const prevMonth = new Date(Date.UTC(lastDate.getUTCFullYear(), lastDate.getUTCMonth() - 1, 1));
  const prevMonthEnd = new Date(Date.UTC(lastDate.getUTCFullYear(), lastDate.getUTCMonth(), 0));

  let sum = 0;
  let count = 0;
  for (const d of data) {
    const dt = new Date(d.date);
    if (dt >= prevMonth && dt <= prevMonthEnd) {
      sum += d.amount;
      count++;
    }
  }
  return count ? sum : null;
}

function renderChart(data) {
  const ctx = document.getElementById('costChart').getContext('2d');
  const labels = data.map(item => item.date);
  const amounts = data.map(item => item.amount);

  new Chart(ctx, {
    type: 'line',
    data: {
      labels,
      datasets: [{
        label: 'AWS Daily Cost ($)',
        data: amounts,
        borderColor: '#38bdf8',
        backgroundColor: 'rgba(56, 189, 248, 0.10)',
        borderWidth: 2,
        tension: 0.35,
        fill: true,
        pointRadius: 3.5,
        pointHoverRadius: 5,
        pointBackgroundColor: '#38bdf8',
        pointBorderWidth: 0
      }]
    },
    options: {
      responsive: true,
      maintainAspectRatio: false,
      interaction: { mode: 'nearest', intersect: false },
      plugins: {
        legend: { display: false },
        tooltip: {
          callbacks: {
            label: (ctx) => ` $${ctx.parsed.y.toFixed(2)} on ${ctx.label}`
          }
        }
      },
      scales: {
        x: { grid: { color: 'rgba(148,163,184,0.1)' }, ticks: { color: '#cbd5e1' } },
        y: {
          beginAtZero: true,
          grid: { color: 'rgba(148,163,184,0.1)' },
          ticks: {
            color: '#cbd5e1',
            callback: value => `$${Number(value).toFixed(2)}`
          }
        }
      }
    }
  });
}

function renderTable(data) {
  const tbody = document.getElementById('cost-rows');
  tbody.innerHTML = '';
  const rows = [...data].reverse();
  for (const item of rows) {
    const tr = document.createElement('tr');
    const tdDate = document.createElement('td');
    tdDate.className = 'px-4 py-3 text-slate-200 whitespace-nowrap';
    tdDate.textContent = item.date;
    const tdAmt = document.createElement('td');
    tdAmt.className = 'px-4 py-3 text-slate-100 font-medium text-right';
    tdAmt.textContent = formatUsd(item.amount);
    tr.appendChild(tdDate);
    tr.appendChild(tdAmt);
    tbody.appendChild(tr);
  }
}

function renderServiceBreakdown(byService, total) {
  // Donut chart
  const ctx = document.getElementById('serviceChart').getContext('2d');
  const labels = byService.map(s => s.service);
  const values = byService.map(s => s.amount);
  const colors = ['#22d3ee', '#38bdf8', '#8b5cf6', '#34d399', '#f59e0b', '#f43f5e', '#a3e635', '#fb7185'];
  if (labels.length) {
    new Chart(ctx, {
      type: 'doughnut',
      data: {
        labels,
        datasets: [{
          data: values,
          backgroundColor: labels.map((_, i) => colors[i % colors.length]),
          borderWidth: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom', labels: { color: '#cbd5e1' } } }
      }
    });
  }

  // Table
  const tbody = document.getElementById('service-rows');
  if (!tbody) return;
  tbody.innerHTML = '';
  const sum = total || values.reduce((s, v) => s + v, 0);
  byService.forEach(item => {
    const pct = sum ? (item.amount / sum) * 100 : 0;
    const tr = document.createElement('tr');
    const tdSvc = document.createElement('td');
    tdSvc.className = 'px-4 py-3 text-slate-200';
    tdSvc.textContent = item.service;
    const tdAmt = document.createElement('td');
    tdAmt.className = 'px-4 py-3 text-slate-100 font-medium text-right';
    tdAmt.textContent = formatUsd(item.amount);
    const tdPct = document.createElement('td');
    tdPct.className = 'px-4 py-3 text-slate-300 text-right';
    tdPct.textContent = `${pct.toFixed(1)}%`;
    tr.appendChild(tdSvc);
    tr.appendChild(tdAmt);
    tr.appendChild(tdPct);
    tbody.appendChild(tr);
  });
}

document.addEventListener('DOMContentLoaded', fetchBillingData);
