/* =========================================
   IMRC UI Components — Toast, Modal, Table, Utils
   ========================================= */

const UI = {
  toast(message, type = 'info') {
    let el = document.getElementById('ui-toast');
    if (!el) {
      el = document.createElement('div');
      el.id = 'ui-toast';
      el.className = 'toast';
      document.body.appendChild(el);
    }
    el.className = `toast show toast-${type}`;
    el.innerHTML = `
      <div class="toast-icon">${type === 'success' ? '✅' : type === 'error' ? '❌' : type === 'warn' ? '⚠️' : 'ℹ️'}</div>
      <div>${escapeHtml(message)}</div>
    `;
    setTimeout(() => { el.classList.remove('show'); }, 3500);
  },

  confirm(message, onConfirm, onCancel) {
    if (!confirm(message)) { if (onCancel) onCancel(); return; }
    if (onConfirm) onConfirm();
  },

  openModal(title, bodyHtml, footerHtml, onClose) {
    let overlay = document.getElementById('ui-modal-overlay');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'ui-modal-overlay';
      overlay.className = 'modal-overlay';
      document.body.appendChild(overlay);
    }
    const modal = document.createElement('div');
    modal.className = 'modal';
    modal.innerHTML = `
      <div class="modal-header">
        <h3>${escapeHtml(title)}</h3>
        <button class="modal-close" aria-label="بستن">✕</button>
      </div>
      <div class="modal-body">${bodyHtml}</div>
      <div class="modal-footer">${footerHtml || ''}</div>
    `;
    overlay.appendChild(modal);
    overlay.classList.add('active');

    const close = () => {
      overlay.classList.remove('active');
      setTimeout(() => overlay.remove(), 300);
      if (onClose) onClose();
    };
    modal.querySelector('.modal-close').addEventListener('click', close);
    overlay.addEventListener('click', (e) => { if (e.target === overlay) close(); });
    return { close };
  },

  renderTable(containerId, { columns, data, rowActions, emptyMessage = 'رکوردی یافت نشد' }) {
    const container = document.getElementById(containerId);
    if (!container) return;
    if (!data || data.length === 0) {
      container.innerHTML = `<div class="empty-state"><div class="icon">📭</div><div>${emptyMessage}</div></div>`;
      return;
    }
    const thead = columns.map((c) => `<th>${escapeHtml(c.label)}</th>`).join('');
    const rows = data.map((item) => {
      const cells = columns.map((c) => {
        let val = item[c.key] !== undefined ? item[c.key] : '';
        if (c.render) val = c.render(val, item);
        return `<td>${val}</td>`;
      }).join('');
      const actions = rowActions ? rowActions(item) : '';
      return `<tr>${cells}<td style="width:140px">${actions}</td></tr>`;
    }).join('');
    container.innerHTML = `<table><thead><tr>${thead}<th style="width:140px">عملیات</th></tr></thead><tbody>${rows}</tbody></table>`;
  },

  badge(status) {
    const map = {
      active: '<span class="status active"><span class="status-dot"></span>فعال</span>',
      inactive: '<span class="status inactive"><span class="status-dot"></span>غیرفعال</span>',
      pending: '<span class="status pending"><span class="status-dot"></span>در انتظار</span>',
      completed: '<span class="status completed"><span class="status-dot"></span>تکمیل شده</span>',
      cancelled: '<span class="status cancelled"><span class="status-dot"></span>لغو شده</span>',
      paid: '<span class="status ok"><span class="status-dot"></span>پرداخت شده</span>',
      unpaid: '<span class="status warn"><span class="status-dot"></span>نپرداختی</span>',
      refunded: '<span class="status danger"><span class="status-dot"></span>بازپرداخت شده</span>',
      published: '<span class="status ok"><span class="status-dot"></span>منتشر شده</span>',
      draft: '<span class="status warn"><span class="status-dot"></span>پیش‌نویس</span>',
    };
    return map[status] || `<span class="status">${escapeHtml(status)}</span>`;
  },

  formatPrice(toman) {
    return new Intl.NumberFormat('fa-IR').format(toman) + ' تومان';
  },

  formatNumber(n) {
    return new Intl.NumberFormat('fa-IR').format(n);
  },
};

function escapeHtml(text) {
  if (text == null) return '';
  return String(text)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

window.UI = UI;
window.escapeHtml = escapeHtml;
