/* =========================================
   IMRC API — Mock backend over localStorage
   Ready to connect to Cloudflare Workers + D1
   ========================================= */

const API = {
  base: '', // set to Worker URL when deploying

  // Generic request wrapper
  async request(endpoint, method = 'GET', body = null) {
    await sleep(CONFIG.DELAY);
    const path = endpoint.startsWith('/') ? endpoint.slice(1) : endpoint;

    switch (path) {
      case 'users':
        if (method === 'GET') return this._list(CONFIG.STORAGE.users);
        if (method === 'POST') return this._create(CONFIG.STORAGE.users, body);
        break;
      case 'products':
        if (method === 'GET') return this._list(CONFIG.STORAGE.products);
        if (method === 'POST') return this._create(CONFIG.STORAGE.products, body);
        break;
      case 'orders':
        if (method === 'GET') return this._list(CONFIG.STORAGE.orders);
        if (method === 'POST') return this._create(CONFIG.STORAGE.orders, body);
        break;
      case 'notifications':
        if (method === 'GET') return this._list(CONFIG.STORAGE.notifications);
        break;
      case 'finance':
        if (method === 'GET') return this._list(CONFIG.STORAGE.finance);
        break;
      case 'settings':
        if (method === 'GET') return { ok: true, data: Store.get(CONFIG.STORAGE.settings, {}) };
        if (method === 'POST') {
          Store.set(CONFIG.STORAGE.settings, body);
          return { ok: true };
        }
        break;
    }

    // Single item by ID: /users/1 or /users?id=1
    const match = path.match(/^(\w+)\/(\d+)$/);
    if (match) {
      const [, collection, id] = match;
      return this._getItem(CONFIG.STORAGE[collection], Number(id));
    }

    return { ok: false, error: 'نقطه پای در یافت نشد' };
  },

  async _list(collectionKey) {
    const list = Store.get(collectionKey, []);
    return { ok: true, data: list };
  },

  async _create(collectionKey, item) {
    const list = Store.get(collectionKey, []);
    const newItem = { ...item, id: Date.now(), created: new Date().toISOString() };
    list.unshift(newItem);
    Store.set(collectionKey, list);
    return { ok: true, data: newItem };
  },

  async _getItem(collectionKey, id) {
    const list = Store.get(collectionKey, []);
    const item = list.find((x) => x.id === id);
    if (!item) return { ok: false, error: 'یافت نشد' };
    return { ok: true, data: item };
  },

  async update(collectionKey, id, updates) {
    await sleep(CONFIG.DELAY / 2);
    const list = Store.get(collectionKey, []);
    const idx = list.findIndex((x) => x.id === id);
    if (idx === -1) return { ok: false, error: 'یافت نشد' };
    list[idx] = { ...list[idx], ...updates };
    Store.set(collectionKey, list);
    return { ok: true, data: list[idx] };
  },

  async delete(collectionKey, id) {
    await sleep(CONFIG.DELAY / 2);
    const list = Store.get(collectionKey, []);
    const filtered = list.filter((x) => x.id !== id);
    if (filtered.length === list.length) return { ok: false, error: 'یافت نشد' };
    Store.set(collectionKey, filtered);
    return { ok: true };
  },

  async markNotificationRead(id) {
    return this.update(CONFIG.STORAGE.notifications, id, { read: true });
  },
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

window.API = API;
