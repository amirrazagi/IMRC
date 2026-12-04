
const Store = window.Store;
const CONFIG = window.CONFIG;
const UI = window.UI;
/* =========================================
   IMRC Dashboard — Overview Page
   ========================================= */

let chartRevenue = null;
let chartUsers = null;

async function render(container) {
  const users = Store.get(CONFIG.STORAGE.users, []);
  const products = Store.get(CONFIG.STORAGE.products, []);
  const orders = Store.get(CONFIG.STORAGE.orders, []);
  const finance = Store.get(CONFIG.STORAGE.finance, []);

  // Stats
  const totalUsers = users.length;
  const activeUsers = users.filter((u) => u.status === 'active').length;
  const totalRevenue = orders.filter((o) => o.payment === 'paid').reduce((s, o) => s + o.amount, 0);
  const monthlyRevenue = orders.filter((o) => o.payment === 'paid').reduce((s, o) => s + o.amount, 0); // demo: all time
  const totalOrders = orders.length;
  const pendingOrders = orders.filter((o) => o.status === 'pending').length;
  const growth = '+12%'; // demo

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1>نمای کلی</h1>
        <div class="subtitle">بررسی سریع وضعیت سیستم IMRC</div>
      </div>
      <div class="page-actions">
        <button class="btn btn-secondary" id="btnRefresh">🔄 بروزرسانی</button>
        <button class="btn btn-primary" id="btnExport">📤 خروجی گزارش</button>
      </div>
    </div>

    <!-- Stats Cards -->
    <div class="stats-grid">
      <div class="stat-card accent">
        <div class="icon">👥</div>
        <div class="stat-content">
          <div class="stat-label">کل کاربران</div>
          <div class="stat-value">${UI.formatNumber(totalUsers)}</div>
          <div class="stat-trend up"><span class="trend-dot"></span> رشد ${growth}</div>
        </div>
      </div>
      <div class="stat-card ok">
        <div class="icon">✅</div>
        <div class="stat-content">
          <div class="stat-label">کاربران فعال</div>
          <div class="stat-value">${UI.formatNumber(activeUsers)}</div>
          <div class="stat-trend up"><span class="trend-dot"></span> از کل:${Math.round((activeUsers / Math.max(1, totalUsers)) * 100)}%</div>
        </div>
      </div>
      <div class="stat-card">
        <div class="icon">💰</div>
        <div class="stat-content">
          <div class="stat-label">در آمد کل</div>
          <div class="stat-value">${UI.formatPrice(totalRevenue)}</div>
          <div class="stat-trend up"><span class="trend-dot"></span> ماهانه ${UI.formatPrice(monthlyRevenue)}</div>
        </div>
      </div>
      <div class="stat-card warn">
        <div class="icon">🧾</div>
        <div class="stat-content">
          <div class="stat-label">سفارش‌ها</div>
          <div class="stat-value">${UI.formatNumber(totalOrders)}</div>
          <div class="stat-trend warn"><span class="trend-dot"></span> در انتظار:${pendingOrders}</div>
        </div>
      </div>
    </div>

    <!-- Charts Row -->
    <div class="grid" style="grid-template-columns: 1fr 1fr;">
      <div class="section-card">
        <div class="section-header">
          <h2>💰 درآمد روزانه</h2>
        </div>
        <canvas id="chartRevenue" height="240"></canvas>
      </div>
      <div class="section-card">
        <div class="section-header">
          <h2>👥 رشد کاربران</h2>
        </div>
        <canvas id="chartUsers" height="240"></canvas>
      </div>
    </div>

    <!-- Recent Activity -->
    <div class="section-card">
      <div class="section-header">
        <h2>🕒 آخرین فعالیت‌ها</h2>
      </div>
      <div id="recentActivity"></div>
    </div>

    <!-- Recent Transactions -->
    <div class="section-card">
      <div class="section-header">
        <h2>💳 آخرین تراکنش‌ها</h2>
      </div>
      <div id="recentTransactions"></div>
    </div>
  `;

  // Wire up buttons
  document.getElementById('btnRefresh').addEventListener('click', () => {
    UI.toast('داده‌ها بروزرسانی شدند', 'success');
    render(container);
  });
  document.getElementById('btnExport').addEventListener('click', () => {
    UI.toast('فایل گزارش تولید شد (نمایشی)', 'info');
  });

  // Render charts
  initCharts(finance);

  // Recent activity (mock combined)
  renderRecentActivity(users, orders);
  renderRecentTransactions(orders, users);
}

function initCharts(finance) {
  const labels = finance.map((f) => f.date);
  const revData = finance.map((f) => f.revenue);
  const userData = finance.map((f) => f.users);

  const ctxRev = document.getElementById('chartRevenue');
  if (ctxRev) {
    if (chartRevenue) chartRevenue.destroy();
    chartRevenue = new Chart(ctxRev.getContext('2d'), {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{
          label: 'درآمد (تومان)',
          data: revData,
          borderColor: CONFIG.CHART_COLORS.primary,
          backgroundColor: CONFIG.CHART_COLORS.primary + '22',
          fill: true,
          tension: 0.4,
          pointRadius: 4,
          pointHoverRadius: 6,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#9ca3af', callback: (v) => UI.formatPrice(v) } },
          x: { grid: { display: false }, ticks: { color: '#9ca3af' } },
        },
      },
    });
  }

  const ctxUsr = document.getElementById('chartUsers');
  if (ctxUsr) {
    if (chartUsers) chartUsers.destroy();
    chartUsers = new Chart(ctxUsr.getContext('2d'), {
      type: 'bar',
      data: {
        labels: labels,
        datasets: [{
          label: 'کاربر جدید',
          data: userData,
          backgroundColor: CONFIG.CHART_COLORS.secondary,
          borderRadius: 6,
        }],
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: {
          y: { grid: { color: 'rgba(255,255,255,0.05)' }, ticks: { color: '#9ca3af' } },
          x: { grid: { display: false }, ticks: { color: '#9ca3af' } },
        },
      },
    });
  }
}

function renderRecentActivity(users, orders) {
  const el = document.getElementById('recentActivity');
  const items = [
    { who: users[0]?.name || 'کاربر', what: 'کانفیگ جدید خرید', time: '۱۴۰۳/۰۴/۱۵ ۱۴:۳۰', type: 'ok' },
    { who: users[1]?.name || 'کاربر', what: 'حساب کاربری فعال شد', time: '۱۴۰۳/۰۴/۱۴ ۰۹:۱۵', type: 'info' },
    { who: users[2]?.name || 'کاربر', what: 'اشتراك منقضی شد', time: '۱۴۰۳/۰۴/۱۳ ۱۶:۴۵', type: 'warn' },
    { who: users[0]?.name || 'کاربر', what: 'کانفیگلمانيا دانلود شد', time: '۱۴۰۳/۰۴/۱۲ ۲۰:۱۰', type: 'ok' },
  ];
  el.innerHTML = items.map((it) => `
    <div style="display:flex; align-items:center; gap:0.75rem; padding:0.75rem 0; border-bottom:1px solid var(--border);">
      <div style="width:32px; height:32px; border-radius:50%; background:var(--surface-2); display:flex; align-items:center; justify-content:center; font-size:1rem; flex-shrink:0;">${it.who.charAt(0)}</div>
      <div class="stat-content" style="flex:1">
        <div style="font-size:0.9rem; font-weight:600">${escapeHtml(it.who)}</div>
        <div style="font-size:0.8rem; color:var(--text-muted)">${escapeHtml(it.what)}</div>
      </div>
      <div style="font-size:0.75rem; color:var(--text-muted); white-space:nowrap">${it.time}</div>
      <span class="badge badge-${it.type}">${it.type === 'ok' ? 'موفق' : it.type === 'warn' ? 'هشدار' : 'اطلاعات'}</span>
    </div>
  `).join('');
}

function renderRecentTransactions(orders, users) {
  const el = document.getElementById('recentTransactions');
  const recent = [...orders].sort((a, b) => new Date(b.date) - new Date(a.date)).slice(0, 6);
  UI.renderTable('recentTransactionsTablePlaceholder', {}); // placeholder guard
  el.innerHTML = `
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th>سفارش</th>
            <th>مشتری</th>
            <th>مبلغ</th>
            <th>وضعیت</th>
            <th>پرداخت</th>
            <th>تاریخ</th>
          </tr>
        </thead>
        <tbody>
          ${recent.map((o) => {
            const user = users.find((u) => u.id === o.userId);
            return `
              <tr>
                <td>#${o.id}</td>
                <td>${escapeHtml(user?.name || '—')}</td>
                <td>${UI.formatPrice(o.amount)}</td>
                <td>${UI.badge(o.status)}</td>
                <td>${UI.badge(o.payment)}</td>
                <td style="font-size:0.8rem; color:var(--text-muted)">${o.date}</td>
              </tr>
            `;
          }).join('')}
        </tbody>
      </table>
    </div>
    ${recent.length === 0 ? '<div class="empty-state" style="padding:1.5rem"><div class="icon">📭</div><div>تراکنشی ثبت نشده است</div></div>' : ''}
  `;
}

async function init() {
  // placeholder for page-specific init
}

export { render, init };
