
const Store = window.Store;
/* =========================================
   IMRC Dashboard — Finance (Stub)
   ========================================= */

async function render(container) {
  container.innerHTML = `
    <div class="page-header">
      <div>
        <h1>مدیریت مالی</h1>
        <div class="subtitle"> najve hin i IMRC</div>
      </div>
    </div>
    <div class="empty-state" style="padding:2rem">
      <div class="icon">💰</div>
      <div style="font-size:1.1rem; font-weight:600">صفحه مدیریت مالی</div>
      <div style="color:var(--text-muted); margin-top:0.5rem">این بخش در مرحلهٔ توسعه است</div>
    </div>
  `;
}

function init() {}

export { render, init };
