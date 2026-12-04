/* =========================================
   IMRC Admin Dashboard — Configuration
   ========================================= */

const CONFIG = {
  appName: 'IMRC مدیریت',
  appVersion: '1.0.0',
  theme: 'dark',
  accentColor: '#e53935',

  // Storage keys (localStorage simulate backend)
  STORAGE: {
    token: 'imrc_token',
    user: 'imrc_user',
    users: 'imrc_users',
    products: 'imrc_products',
    orders: 'imrc_orders',
    settings: 'imrc_settings',
    notifications: 'imrc_notifications',
    finance: 'imrc_finance',
  },

  // Mock backend delay (ms) for realistic feel
  DELAY: 600,

  // Default admin credentials for demo
  DEMO_CREDENTIALS: {
    username: 'admin',
    password: 'admin123',
  },

  // Routes
  ROUTES: {
    LOGIN: 'login',
    OVERVIEW: 'overview',
    USERS: 'users',
    PRODUCTS: 'products',
    ORDERS: 'orders',
    FINANCE: 'finance',
    ANALYTICS: 'analytics',
    NOTIFICATIONS: 'notifications',
    SETTINGS: 'settings',
  },

  // Chart colors
  CHART_COLORS: {
    primary: '#e53935',
    secondary: '#3b82f6',
    success: '#22c55e',
    warning: '#f59e0b',
    danger: '#ef4444',
    gradient: ['#e53935', '#c62828', '#b71c1c'],
  },
};

/* =========================================
   Storage Helpers (simulate DB / API)
   ========================================= */

const Store = {
  get(key, def = null) {
    try {
      const raw = localStorage.getItem(key);
      if (raw === null) return def;
      return JSON.parse(raw);
    } catch (e) {
      return def;
    }
  },
  set(key, value) {
    try {
      localStorage.setItem(key, JSON.stringify(value));
      return true;
    } catch (e) {
      return false;
    }
  },
  remove(key) {
    try {
      localStorage.removeItem(key);
      return true;
    } catch (e) {
      return false;
    }
  },
};

/* =========================================
   Seed initial mock data (run once)
   ========================================= */

function seedData() {
  // Users
  if (!Store.get(CONFIG.STORAGE.users)) {
    Store.set(CONFIG.STORAGE.users, [
      { id: 1, name: 'علی_REZAI', email: 'ali@example.com', phone: '09123456789', role: 'user', status: 'active', created: '1403/01/15', configs: 3, spent: 450000 },
      { id: 2, name: 'سارا محمدی', email: 'sara@example.com', phone: '09129876543', role: 'user', status: 'active', created: '1403/02/20', configs: 5, spent: 720000 },
      { id: 3, name: 'Reza Ahmadi', email: 'reza@example.com', phone: '09351112233', role: 'user', status: 'inactive', created: '1403/03/05', configs: 1, spent: 150000 },
      { id: 4, name: 'نسرین حسینی', email: 'nasrin@example.com', phone: '09120001122', role: 'admin', status: 'active', created: '1402/11/10', configs: 0, spent: 0 },
      { id: 5, name: 'amir razagi', email: 'amir@example.com', phone: '09124445566', role: 'user', status: 'active', created: '1403/04/01', configs: 2, spent: 310000 },
    ]);
  }

  // Products (WireGuard configs)
  if (!Store.get(CONFIG.STORAGE.products)) {
    Store.set(CONFIG.STORAGE.products, [
      { id: 101, name: 'کانفیگ ترکیه ۵ گیگ', category: 'WireGuard', price: 45000, stock: 120, status: 'published', created: '1403/03/10' },
      { id: 102, name: 'کانفیگ آلمان ۱۰ گیگ', category: 'WireGuard', price: 85000, stock: 85, status: 'published', created: '1403/03/12' },
      { id: 103, name: 'کانفیگ امارات نامحدود', category: 'WireGuard', price: 175000, stock: 40, status: 'draft', created: '1403/03/15' },
      { id: 104, name: 'کانفیگ فرانسه ۲۰ گیگ', category: 'WireGuard', price: 140000, stock: 60, status: 'published', created: '1403/03/18' },
      { id: 105, name: 'کانفیگ ژاپن ۵ گیگ', category: 'WireGuard', price: 55000, stock: 0, status: 'published', created: '1403/03/20' },
    ]);
  }

  // Orders
  if (!Store.get(CONFIG.STORAGE.orders)) {
    Store.set(CONFIG.STORAGE.orders, [
      { id: 8001, userId: 1, productId: 101, amount: 45000, status: 'completed', payment: 'paid', date: '1403/04/10 14:30' },
      { id: 8002, userId: 2, productId: 102, amount: 85000, status: 'pending', payment: 'unpaid', date: '1403/04/11 09:15' },
      { id: 8003, userId: 5, productId: 103, amount: 175000, status: 'completed', payment: 'paid', date: '1403/04/12 16:45' },
      { id: 8004, userId: 3, productId: 104, amount: 140000, status: 'cancelled', payment: 'refunded', date: '1403/04/13 11:00' },
      { id: 8005, userId: 1, productId: 104, amount: 140000, status: 'completed', payment: 'paid', date: '1403/04/14 20:10' },
      { id: 8006, userId: 2, productId: 105, amount: 55000, status: 'pending', payment: 'unpaid', date: '1403/04/15 08:40' },
    ]);
  }

  // Notifications
  if (!Store.get(CONFIG.STORAGE.notifications)) {
    Store.set(CONFIG.STORAGE.notifications, [
      { id: 1, title: 'سرور ترکیه به روزرسانی شد', body: 'آنلاین و پایدار است', type: 'info', read: false, date: '1403/04/15 09:00' },
      { id: 2, title: ' کاربر جدید ثبت نام کرد', body: 'امیر رضایی به سیستم پیوست', type: 'user', read: false, date: '1403/04/14 22:10' },
      { id: 3, title: 'هشدار موجودی کم', body: 'کانفیگ ژاپن به پایان نزدیک است', type: 'warning', read: true, date: '1403/04/13 15:20' },
    ]);
  }

  // Finance snapshots (last 7 days)
  if (!Store.get(CONFIG.STORAGE.finance)) {
    Store.set(CONFIG.STORAGE.finance, [
      { date: '۱۴۰۳/۰۴/۰۹', revenue: 125000, users: 12, orders: 5 },
      { date: '۱۴۰۳/۰۴/۱۰', revenue: 180000, users: 18, orders: 7 },
      { date: '۱۴۰۳/۰۴/۱۱', revenue: 95000, users: 9, orders: 4 },
      { date: '۱۴۰۳/۰۴/۱۲', revenue: 210000, users: 24, orders: 9 },
      { date: '۱۴۰۳/۰۴/۱۳', revenue: 155000, users: 15, orders: 6 },
      { date: '۱۴۰۳/۰۴/۱۴', revenue: 275000, users: 31, orders: 12 },
      { date: '۱۴۰۳/۰۴/۱۵', revenue: 190000, users: 22, orders: 8 },
    ]);
  }
}

/* Run once on load */
seedData();

window.CONFIG = CONFIG;
window.Store = Store;
