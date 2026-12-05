(function (global) {
  const VIEW_TITLES = {
    dashboard: 'Dashboard de Cobranzas',
    importar: 'Carga de Excel y Alta Manual',
    cartera: 'Cartera, Semáforo y Pagos',
    ruc: 'Consulta RUC (SUNAT)',
    central: 'Exportar a Central de Riesgo',
    cartas: 'Cartas de Aviso y Mensajes',
    config: 'Configuración, Respaldo y Auditoría'
  };

  const state = {
    user: null,
    currentView: 'dashboard',
    views: {}
  };

  function $(id) {
    return document.getElementById(id);
  }

  function toast(message, type = 'info') {
    const root = $('toast-root');
    if (!root) return;
    const item = document.createElement('div');
    item.className = `toast toast-${type}`;
    item.textContent = message;
    root.appendChild(item);
    setTimeout(() => {
      item.remove();
    }, 4200);
  }

  function openModal({ title, bodyHtml, footerHtml = '', onMount }) {
    const root = $('modal-root');
    if (!root) return;
    root.innerHTML = `
      <div class="modal-panel">
        <div class="modal-header">
          <h3>${global.CobraValidators.escapeHtml(title)}</h3>
          <button type="button" class="btn-icon" data-close-modal aria-label="Cerrar">✕</button>
        </div>
        <div class="modal-body">${bodyHtml}</div>
        ${footerHtml ? `<div class="modal-footer">${footerHtml}</div>` : ''}
      </div>
    `;
    root.classList.remove('hidden');

    root.querySelectorAll('[data-close-modal]').forEach((btn) => {
      btn.addEventListener('click', closeModal);
    });
    if (typeof onMount === 'function') {
      onMount(root);
    }
  }

  function closeModal() {
    const root = $('modal-root');
    if (!root) return;
    root.classList.add('hidden');
    root.innerHTML = '';
  }

  function hasRole(...roles) {
    return Boolean(state.user && roles.includes(state.user.role));
  }

  function canEdit() {
    return hasRole('admin', 'analista');
  }

  function isAdmin() {
    return hasRole('admin');
  }

  function applyRolePermissions(container = document) {
    const role = state.user ? state.user.role : '';
    container.querySelectorAll('[data-roles]').forEach((el) => {
      const allowed = el
        .getAttribute('data-roles')
        .split(',')
        .map((r) => r.trim());
      if (allowed.includes(role)) {
        el.classList.remove('hidden');
      } else {
        el.classList.add('hidden');
      }
    });
  }

  function registerView(name, handler) {
    state.views[name] = handler;
  }

  async function refreshBackupBadge() {
    const pill = $('backup-warning');
    if (!pill || !global.CobraDB) return;
    try {
      const status = await global.CobraDB.getBackupReminder();
      if (status.needsBackup) {
        pill.classList.remove('hidden');
        pill.textContent =
          status.daysSince === null
            ? '⚠ Sin respaldo JSON'
            : `⚠ ${status.daysSince}d sin respaldo`;
      } else {
        pill.classList.add('hidden');
      }
    } catch {
      pill.classList.add('hidden');
    }
  }

  async function navigate(viewName) {
    const navBtn = document.querySelector(`.nav-item[data-view="${viewName}"]`);
    if (navBtn && navBtn.classList.contains('hidden')) {
      viewName = 'dashboard';
    }

    state.currentView = viewName;
    $('page-title').textContent = VIEW_TITLES[viewName] || 'CobraControl';

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.view === viewName);
    });

    document.querySelectorAll('.view-section').forEach((sec) => {
      const active = sec.id === `view-${viewName}`;
      sec.classList.toggle('active', active);
      sec.classList.toggle('hidden', !active);
    });

    closeMobileSidebar();

    const section = $(`view-${viewName}`);
    const viewModule = state.views[viewName];
    if (viewModule && typeof viewModule.render === 'function') {
      await viewModule.render(section);
      applyRolePermissions(section);
    } else if (section) {
      section.innerHTML = `
        <div class="card">
          <h3 class="card-title">${VIEW_TITLES[viewName] || viewName}</h3>
          <p class="text-muted">Módulo listo para integrarse en los siguientes pasos.</p>
        </div>
      `;
    }
  }

  function openMobileSidebar() {
    $('sidebar').classList.add('open');
    $('sidebar-backdrop').classList.remove('hidden');
  }

  function closeMobileSidebar() {
    $('sidebar').classList.remove('open');
    $('sidebar-backdrop').classList.add('hidden');
  }

  function showLoginScreen(errorMsg = '') {
    state.user = null;
    $('app-shell').classList.add('hidden');
    $('login-screen').classList.remove('hidden');
    const errEl = $('login-error');
    if (errorMsg) {
      errEl.textContent = errorMsg;
      errEl.classList.remove('hidden');
    } else {
      errEl.classList.add('hidden');
    }
  }

  async function enterApp(user) {
    state.user = user;
    $('header-username').textContent = user.username;
    const roleEl = $('header-role');
    roleEl.textContent = user.role;
    roleEl.className = `role-badge role-${user.role}`;

    $('login-screen').classList.add('hidden');
    $('app-shell').classList.remove('hidden');

    await global.CobraDB.init();
    applyRolePermissions(document);
    await refreshBackupBadge();
    await navigate('dashboard');
  }

  async function checkSession() {
    try {
      const res = await fetch('/api/me', { credentials: 'same-origin' });
      if (!res.ok) {
        showLoginScreen();
        return;
      }
      const data = await res.json();
      if (data && data.ok && data.user) {
        await enterApp(data.user);
      } else {
        showLoginScreen();
      }
    } catch {
      showLoginScreen('No se pudo verificar la sesión con el servidor.');
    }
  }

  async function handleLoginSubmit(event) {
    event.preventDefault();
    const username = $('login-username').value.trim();
    const password = $('login-password').value;
    const errEl = $('login-error');
    const submitBtn = $('login-submit');

    errEl.classList.add('hidden');
    if (!username || !password) {
      errEl.textContent = 'Ingresa tu usuario y contraseña.';
      errEl.classList.remove('hidden');
      return;
    }

    submitBtn.disabled = true;
    submitBtn.textContent = 'Validando...';

    try {
      const res = await fetch('/api/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ username, password })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        errEl.textContent = data.error || 'No se pudo iniciar sesión.';
        errEl.classList.remove('hidden');
        return;
      }
      $('login-password').value = '';
      await enterApp(data.user);
      toast(`Bienvenido, ${data.user.username}`, 'success');
    } catch {
      errEl.textContent = 'Error de conexión al intentar iniciar sesión.';
      errEl.classList.remove('hidden');
    } finally {
      submitBtn.disabled = false;
      submitBtn.textContent = 'Ingresar al sistema';
    }
  }

  async function handleLogout() {
    try {
      await fetch('/api/logout', { method: 'POST', credentials: 'same-origin' });
    } catch {
      // Ignorar errores de red al cerrar sesión
    }
    showLoginScreen();
    toast('Sesión cerrada.');
  }

  function bindGlobalEvents() {
    $('login-form').addEventListener('submit', handleLoginSubmit);
    $('btn-logout').addEventListener('click', handleLogout);

    $('toggle-password').addEventListener('click', () => {
      const input = $('login-password');
      const isHidden = input.type === 'password';
      input.type = isHidden ? 'text' : 'password';
      $('toggle-password').textContent = isHidden ? 'Ocultar' : 'Ver';
    });

    document.querySelectorAll('.nav-item').forEach((btn) => {
      btn.addEventListener('click', () => navigate(btn.dataset.view));
    });

    $('open-sidebar').addEventListener('click', openMobileSidebar);
    $('close-sidebar').addEventListener('click', closeMobileSidebar);
    $('sidebar-backdrop').addEventListener('click', closeMobileSidebar);

    $('backup-warning').addEventListener('click', () => {
      if (isAdmin()) {
        navigate('config');
      } else {
        toast('Solicita al administrador realizar un respaldo JSON.', 'warning');
      }
    });

    $('modal-root').addEventListener('click', (e) => {
      if (e.target === $('modal-root')) closeModal();
    });
  }

  document.addEventListener('DOMContentLoaded', () => {
    bindGlobalEvents();
    checkSession();
  });

  global.CobraApp = {
    getUser: () => state.user,
    hasRole,
    canEdit,
    isAdmin,
    registerView,
    navigate,
    toast,
    openModal,
    closeModal,
    applyRolePermissions,
    refreshBackupBadge
  };
})(window);
