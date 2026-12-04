/* =========================================
   IMRC App — Router, Sidebar, Topbar, Auth Guard
   ========================================= */

const CONFIG = window.CONFIG;
const Auth = window.Auth;
const Store = window.Store;
const UI = window.UI;
const API = window.API;

const NAV_ITEMS = [
  { id: CONFIG.ROUTES.OVERVIEW, label: 'داشبورد', icon: '📊' },
  { id: CONFIG.ROUTES.USERS, label: 'کاربران', icon: '👥' },
  { id: CONFIG.ROUTES.PRODUCTS, label: 'محصولات', icon: '📦' },
  { id: CONFIG.ROUTES.ORDERS, label: 'سفارش‌ها', icon: '🧾' },
  { id: CONFIG.ROUTES.FINANCE, label: 'مالی', icon: '💰' },
  { id: CONFIG.ROUTES.ANALYTICS, label: 'تحلیل و آمار', icon: '📈' },
  { id: CONFIG.ROUTES.NOTIFICATIONS, label: 'اعلان‌ها', icon: '🔔', badge: true },
  { id: CONFIG.ROUTES.SETTINGS, label: 'تنظیمات', icon: '⚙️' },
];

let currentPage = null;
let pageModules = {};

const App = {
  async init() {
    // Auth guard — redirect to standalone login page
    if (!Auth.isAuthenticated()) {
      location.href = '/login.html';
      return;
    }

    this.renderShell();
    await navigateTo(CONFIG.ROUTES.OVERVIEW);
    this.bindGlobalEvents();
  },

  renderShell() {
    const app = document.getElementById('app');
    if (!app) return;

    const user = Auth.getUser() || {};
    app.innerHTML = `
      <aside class="sidebar" id="sidebar">
        <div class="sidebar-header">
          <div class="logo">I</div>
          <div class="brand-name">${CONFIG.appName}</div>
        </div>
        <div class="nav-section">فهرست اصلی</div>
        <nav class="nav" id="nav"></nav>
        <div style="padding:1rem; border-top:1px solid var(--border); margin-top:auto;">
          <div style="display:flex; align-items:center; gap:0.75rem; margin-bottom:0.75rem;">
            <div class="avatar">${(user.name || 'U').charAt(0)}</div>
            <div>
              <div class="name" style="font-weight:700; font-size:0.9rem">${escapeHtml(user.name || 'مدیر')}</div>
              <div class="role" style="font-size:0.75rem">${escapeHtml(user.role || 'admin')}</div>
            </div>
          </div>
          <button class="btn btn-danger btn-sm" id="btnLogout" style="width:100%; display:flex; justify-content:center; gap:0.5rem;">
            🚪 خروج
          </button>
        </div>
      </aside>

      <div class="main-wrapper" id="mainWrapper">
        <header class="topbar">
          <div class="topbar-left">
            <button class="mobile-menu-btn" id="btnMobileMenu">☰</button>
            <div class="search-box">
              <input type="search" id="globalSearch" placeholder="جست‌وجو در داشبورد…">
              <span class="search-icon">🔍</span>
            </div>
          </div>
          <div class="topbar-right">
            <button class="notif-btn" id="btnNotif" title="اعلان‌ها">
              🔔<span class="dot"></span>
            </button>
            <button class="lang-btn" id="btnLang" title="زبان">FA</button>
            <div class="user-profile">
              <div class="avatar">${(user.name || 'U').charAt(0)}</div>
              <div class="user-info">
                <div class="name">${escapeHtml(user.name || 'مدیر')}</div>
                <div class="role">${escapeHtml(user.role || 'admin')}</div>
              </div>
            </div>
          </div>
        </header>

        <main class="main-content">
          <nav class="breadcrumb" id="breadcrumb"></nav>
          <div id="pageContainer"></div>
        </main>
      </div>
    `;

    // Render nav items
    const navEl = document.getElementById('nav');
    navEl.innerHTML = NAV_ITEMS.map((item) => {
      const badgeHtml = item.badge
        ? `<span class="badge badge-accent">3</span>`
        : '';
      return `
        <button class="nav-item ${currentPage === item.id ? 'active' : ''}" data-page="${item.id}">
          <span class="icon">${item.icon}</span>
          <span class="nav-label">${item.label}</span>
          ${badgeHtml}
        </button>
      `;
    }).join('');

    // Sidebar toggle
    document.getElementById('btnMobileMenu').addEventListener('click', () => {
      document.getElementById('sidebar').classList.toggle('open');
    });

    // Logout
    document.getElementById('btnLogout').addEventListener('click', async () => {
      await Auth.logout();
      navigateTo(CONFIG.ROUTES.LOGIN);
    });

    // Global search
    document.getElementById('globalSearch').addEventListener('input', (e) => {
      const q = e.target.value.toLowerCase();
      document.querySelectorAll('.nav-item').forEach((btn) => {
        const text = btn.querySelector('.nav-label').textContent.toLowerCase();
        btn.style.display = text.includes(q) ? 'flex' : 'none';
      });
    });
  },

  setActiveNav(pageId) {
    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.page === pageId);
    });
  },

  bindGlobalEvents() {
    // Nav delegation
    document.getElementById('nav').addEventListener('click', (e) => {
      const btn = e.target.closest('.nav-item');
      if (!btn) return;
      const page = btn.dataset.page;
      if (page) navigateTo(page);
    });
  },
};

async function navigateTo(pageId) {
  if (!Auth.isAuthenticated() && pageId !== CONFIG.ROUTES.LOGIN) {
    navigateTo(CONFIG.ROUTES.LOGIN);
    return;
  }

  currentPage = pageId;

  // Update breadcrumb
  const item = NAV_ITEMS.find((x) => x.id === pageId) || { label: pageId };
  const bc = document.getElementById('breadcrumb');
  if (bc) bc.innerHTML = `<a href="#" onclick="return false">${CONFIG.appName}</a> <span>›</span> <span class="current">${item.label}</span>`;

  // Update sidebar active
  if (document.getElementById('sidebar')) App.setActiveNav(pageId);

  // Close mobile sidebar
  const sidebar = document.getElementById('sidebar');
  if (sidebar) sidebar.classList.remove('open');

  const container = document.getElementById('pageContainer');
  if (!container) return;

  // Show loader
  container.innerHTML = `<div style="display:flex; align-items:center; justify-content:center; min-height:300px; color:var(--text-muted);"><div class="loader"></div></div>`;

  // Lazy load page module
  if (!pageModules[pageId]) {
    try {
      const mod = await import(`./pages/${pageId}.js`);
      pageModules[pageId] = mod;
    } catch (err) {
      console.error(err);
      container.innerHTML = `<div class="empty-state"><div class="icon">⚠️</div><div>صفحه ${item.label} در دسترس نیست.</div></div>`;
      return;
    }
  }

  try {
    if (pageModules[pageId].setRenderRef) {
      pageModules[pageId].setRenderRef(() => navigateTo(pageId));
    }
    await pageModules[pageId].render(container);
    if (pageModules[pageId].init) pageModules[pageId].init();
  } catch (err) {
    console.error(err);
    container.innerHTML = `<div class="empty-state"><div class="icon">❌</div><div>خطا در بارگذاری صفحه: ${escapeHtml(err.message)}</div></div>`;
  }
}

function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

window.App = App;
