/* =========================================
   IMRC Auth — Login / Session / Permissions
   ========================================= */

const Auth = {
  isAuthenticated() {
    return !!Store.get(CONFIG.STORAGE.token);
  },

  getUser() {
    return Store.get(CONFIG.STORAGE.user, null);
  },

  async login(username, password) {
    await sleep(CONFIG.DELAY);

    const demo = CONFIG.DEMO_CREDENTIALS;
    if (username === demo.username && password === demo.password) {
      const user = {
        id: 1,
        name: 'مدیر سیستم',
        username: 'admin',
        email: 'admin@imrc.example',
        role: 'admin',
        avatar: 'MR',
      };
      const token = 'imrc_demo_token_' + Date.now();

      Store.set(CONFIG.STORAGE.token, token);
      Store.set(CONFIG.STORAGE.user, user);
      return { ok: true, user, token };
    }

    return { ok: false, error: 'نام کاربری یا رمز عبور اشتباه است' };
  },

  async logout() {
    await sleep(CONFIG.DELAY / 2);
    Store.remove(CONFIG.STORAGE.token);
    Store.remove(CONFIG.STORAGE.user);
    return { ok: true };
  },

  hasPermission(role = 'admin') {
    const user = this.getUser();
    return user && user.role === role;
  },
};

function sleep(ms) {
  return new Promise((r) => setTimeout(r, ms));
}

window.Auth = Auth;
