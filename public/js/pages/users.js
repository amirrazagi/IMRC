
const Store = window.Store;
const API = window.API;
const UI = window.UI;
const escapeHtml = window.escapeHtml;
/* =========================================
   IMRC Dashboard — Users Management
   ========================================= */

let currentUsers = [];
let currentPage = 1;
const PAGE_SIZE = 8;
let searchQ = '';
let statusFilter = 'all';
let renderRef = null;

async function render(container) {
  const users = Store.get(CONFIG.STORAGE.users, []);
  currentUsers = users;

  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1>مدیریت کاربران</h1>
        <div class="subtitle">مشاهد و edição اطلاعات کاربران IMRC</div>
      </div>
      <div class="page-actions">
        <button class="btn btn-primary" id="btnAddUser">+ افزودن کاربر</button>
      </div>
    </div>

    <div class="form-grid" style="margin-bottom:1rem;">
      <div class="form-field">
        <input type="search" id="userSearch" placeholder="جست‌وجو نام، ایمیل، تلفن…" class="input">
      </div>
      <div class="form-field">
        <select id="userStatusFilter" class="input">
          <option value="all">حالت وضعیت</option>
          <option value="active">فعال</option>
          <option value="inactive">غیرفعال</option>
        </select>
      </div>
    </div>

    <div id="usersTableWrap"></div>
  `;

  // Events
  document.getElementById('btnAddUser').addEventListener('click', openAddUserModal);
  document.getElementById('userSearch').addEventListener('input', (e) => {
    searchQ = e.target.value.toLowerCase();
    currentPage = 1;
    renderTable();
  });
  document.getElementById('userStatusFilter').addEventListener('change', (e) => {
    statusFilter = e.target.value;
    currentPage = 1;
    renderTable();
  });

  renderTable();
}

function renderTable() {
  let list = currentUsers.filter((u) => {
    const matchQ = !searchQ ||
      u.name.toLowerCase().includes(searchQ) ||
      u.email.toLowerCase().includes(searchQ) ||
      u.phone.toLowerCase().includes(searchQ);
    const matchS = statusFilter === 'all' || u.status === statusFilter;
    return matchQ && matchS;
  });

  const total = list.length;
  const pages = Math.ceil(total / PAGE_SIZE) || 1;
  if (currentPage > pages) currentPage = pages;
  const pageItems = list.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE);

  const columns = [
    { label: 'نام', key: 'name' },
    { label: 'ایمیل', key: 'email' },
    { label: 'تلفن', key: 'phone' },
    { label: 'نقش', key: 'role', render: (v) => v === 'admin' ? '<span class="badge badge-accent">مدیر</span>' : '<span class="badge badge-bg">کاربر</span>' },
    { label: 'وضعیت', key: 'status', render: (v) => UI.badge(v) },
    { label: 'کانفیگ', key: 'configs' },
    { label: 'خطماخی', key: 'spent', render: (v) => UI.formatPrice(v) },
  ];

  const wrap = document.getElementById('usersTableWrap');
  wrap.innerHTML = '';

  const table = document.createElement('div');
  table.className = 'table-wrap';
  table.innerHTML = `
    <table>
      <thead><tr>
        ${columns.map((c) => `<th>${c.label}</th>`).join('')}
        <th style="width:170px">عملیات</th>
      </tr></thead>
      <tbody>
        ${pageItems.map((u) => `
          <tr>
            <td>${escapeHtml(u.name)}</td>
            <td>${escapeHtml(u.email)}</td>
            <td>${escapeHtml(u.phone)}</td>
            <td>${u.role === 'admin' ? '<span class="badge badge-accent">مدیر</span>' : '<span class="badge badge-bg">کاربر</span>'}</td>
            <td>${UI.badge(u.status)}</td>
            <td>${u.configs}</td>
            <td>${UI.formatPrice(u.spent)}</td>
            <td>
              <div class="btn-group">
                <button class="btn btn-sm btn-outline" onclick="AppUsers.editUser(${u.id})">ویرایش</button>
                <button class="btn btn-sm" onclick="AppUsers.toggleStatus(${u.id})" style="background:${u.status==='active'?'var(--warn)':'var(--ok)'};color:#fff">${u.status==='active'?'غیرفعال':'فعال'}</button>
                <button class="btn btn-sm btn-danger" onclick="AppUsers.deleteUser(${u.id})">حذف</button>
              </div>
            </td>
          </tr>
        `).join('')}
      </tbody>
    </table>
  `;

  // Pagination
  const pag = document.createElement('div');
  pag.className = 'pagination';
  let html = '';
  for (let i = 1; i <= pages; i++) {
    html += `<a href="#" class="${i===currentPage?'active':''}" data-page="${i}">${i}</a>`;
  }
  pag.innerHTML = html;
  pag.querySelectorAll('a').forEach((a) => {
    a.addEventListener('click', (e) => {
      e.preventDefault();
      currentPage = Number(a.dataset.page);
      renderTable();
    });
  });

  wrap.appendChild(table);
  wrap.appendChild(pag);

  if (total === 0) {
    wrap.innerHTML = `<div class="empty-state" style="padding:1.5rem"><div class="icon">📭</div><div>کاربری یافت نشد</div></div>`;
  }
}

async function openAddUserModal() {
  const { close } = UI.openModal(
    'افزودن کاربر جدید',
    `
      <div class="form-grid">
        <div class="form-field">
          <label>نام کامل</label>
          <input type="text" id="mUserName" class="input" placeholder="علی رضایی">
        </div>
        <div class="form-field">
          <label>ایمیل</label>
          <input type="email" id="mUserEmail" class="input" placeholder="ali@example.com">
        </div>
        <div class="form-field">
          <label>تلفن</label>
          <input type="tel" id="mUserPhone" class="input" placeholder="09123456789">
        </div>
        <div class="form-field">
          <label>نقش</label>
          <select id="mUserRole" class="input">
            <option value="user">کاربر</option>
            <option value="admin">مدیر</option>
          </select>
        </div>
        <div class="form-field">
          <label>وضعیت</label>
          <select id="mUserStatus" class="input">
            <option value="active">فعال</option>
            <option value="inactive">غیرفعال</option>
          </select>
        </div>
      </div>
    `,
    `
      <button class="btn btn-secondary" id="mUserCancel">لغو</button>
      <button class="btn btn-primary" id="mUserSave">ذخیره</button>
    `
  );

  document.getElementById('mUserSave').addEventListener('click', async () => {
    const name = document.getElementById('mUserName').value.trim();
    const email = document.getElementById('mUserEmail').value.trim();
    const phone = document.getElementById('mUserPhone').value.trim();
    const role = document.getElementById('mUserRole').value;
    const status = document.getElementById('mUserStatus').value;

    if (!name || !email || !phone) {
      UI.toast('لطفاً تمام فیلدها را پر کنید', 'error');
      return;
    }

    const res = await API.request('users', 'POST', {
      name, email, phone, role, status,
      configs: 0, spent: 0, created: new Date().toLocaleString('fa-IR', { timeZone: 'Asia/Tehran' }),
    });
    if (res.ok) {
      UI.toast('کاربر با موفقیت اضافه شد', 'success');
      close();
      if (renderRef) renderRef();
    } else {
      UI.toast(res.error || 'خطا در ذخیره', 'error');
    }
  });
  document.getElementById('mUserCancel').addEventListener('click', close);
}

async function editUser(id) {
  const users = Store.get(CONFIG.STORAGE.users, []);
  const u = users.find((x) => x.id === id);
  if (!u) return;

  const { close } = UI.openModal(
    'ویرایش کاربر',
    `
      <div class="form-grid">
        <div class="form-field">
          <label>نام کامل</label>
          <input type="text" id="eUserName" class="input" value="${escapeHtml(u.name)}">
        </div>
        <div class="form-field">
          <label>ایمیل</label>
          <input type="email" id="eUserEmail" class="input" value="${escapeHtml(u.email)}">
        </div>
        <div class="form-field">
          <label>تلفن</label>
          <input type="tel" id="eUserPhone" class="input" value="${escapeHtml(u.phone)}">
        </div>
        <div class="form-field">
          <label>نقش</label>
          <select id="eUserRole" class="input">
            <option value="user" ${u.role==='user'?'selected':''}>کاربر</option>
            <option value="admin" ${u.role==='admin'?'selected':''}>مدیر</option>
          </select>
        </div>
        <div class="form-field">
          <label>وضعیت</label>
          <select id="eUserStatus" class="input">
            <option value="active" ${u.status==='active'?'selected':''}>فعال</option>
            <option value="inactive" ${u.status==='inactive'?'selected':''}>غیرفعال</option>
          </select>
        </div>
      </div>
    `,
    `
      <button class="btn btn-secondary" id="eUserCancel">لغو</button>
      <button class="btn btn-primary" id="eUserSave">ذخیره تغییرات</button>
    `
  );

  document.getElementById('eUserSave').addEventListener('click', async () => {
    const res = await API.update(CONFIG.STORAGE.users, id, {
      name: document.getElementById('eUserName').value.trim(),
      email: document.getElementById('eUserEmail').value.trim(),
      phone: document.getElementById('eUserPhone').value.trim(),
      role: document.getElementById('eUserRole').value,
      status: document.getElementById('eUserStatus').value,
    });
    if (res.ok) {
      UI.toast('کاربر به‌روز شد', 'success');
      close();
      if (renderRef) renderRef();
    } else {
      UI.toast(res.error || 'خطا', 'error');
    }
  });
  document.getElementById('eUserCancel').addEventListener('click', close);
}

async function toggleStatus(id) {
  const users = Store.get(CONFIG.STORAGE.users, []);
  const u = users.find((x) => x.id === id);
  if (!u) return;
  const newStatus = u.status === 'active' ? 'inactive' : 'active';
  const res = await API.update(CONFIG.STORAGE.users, id, { status: newStatus });
    if (res.ok) {
    UI.toast(`کاربر ${newStatus === 'active' ? 'فعال' : 'غیرفعال'} شد`, 'success');
    if (renderRef) renderRef();
  } else {
    UI.toast(res.error || 'خطا', 'error');
  }
}

async function deleteUser(id) {
  UI.confirm('آیا از حذف این کاربر مطمئن هستید؟', async () => {
    const res = await API.delete(CONFIG.STORAGE.users, id);
    if (res.ok) {
      UI.toast('کاربر حذف شد', 'success');
      if (renderRef) renderRef();
    } else {
      UI.toast(res.error || 'خطا در حذف', 'error');
    }
  });
}

async function init() {
  // re-render if container exists
}

export { render, init, setRenderRef };

function setRenderRef(fn) {
  renderRef = fn;
}

// Expose to window for inline onclick handlers
window.AppUsers = { editUser, toggleStatus, deleteUser, openAddUserModal };
