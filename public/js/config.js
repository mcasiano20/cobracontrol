(function (global) {
  const { formatearFechaHora, escapeHtml } = global.CobraValidators;

  const uiState = {
    auditFilter: ''
  };

  function readImageAsDataUrl(file) {
    return new Promise((resolve, reject) => {
      if (file.size > 1024 * 1024) {
        reject(new Error('El logo no debe superar 1 MB.'));
        return;
      }
      const reader = new FileReader();
      reader.onload = () => resolve(String(reader.result));
      reader.onerror = () => reject(new Error('No se pudo leer la imagen.'));
      reader.readAsDataURL(file);
    });
  }

  async function render(container) {
    if (!global.CobraApp.isAdmin()) {
      container.innerHTML = `
        <div class="alert alert-warning">
          Solo el rol <strong>admin</strong> puede modificar la configuración de empresa, respaldos y auditoría.
        </div>
      `;
      return;
    }

    const [config, backupStatus, auditLogs] = await Promise.all([
      global.CobraDB.getConfig(),
      global.CobraDB.getBackupReminder(),
      global.CobraDB.getAll('auditoria')
    ]);

    const sortedAudit = [...auditLogs]
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))
      .filter((row) => {
        const q = uiState.auditFilter.trim().toLowerCase();
        if (!q) return true;
        return `${row.usuario} ${row.modulo} ${row.accion} ${row.detalle}`.toLowerCase().includes(q);
      });

    container.innerHTML = `
      ${
        backupStatus.needsBackup
          ? `<div class="alert alert-warning">
               <strong>Recordatorio de respaldo:</strong>
               ${
                 backupStatus.lastBackupAt
                   ? `Han pasado ${backupStatus.daysSince} días desde el último respaldo JSON (${escapeHtml(formatearFechaHora(backupStatus.lastBackupAt))}).`
                   : 'Aún no has realizado ningún respaldo JSON de la base local.'
               }
             </div>`
          : ''
      }

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Respaldo y Restauración (JSON)</h3>
          <span style="font-size:12px;color:var(--text-light);">
            Último respaldo: ${backupStatus.lastBackupAt ? escapeHtml(formatearFechaHora(backupStatus.lastBackupAt)) : 'Nunca'}
          </span>
        </div>
        <div class="toolbar">
          <button type="button" class="btn btn-primary" id="btn-export-backup">Descargar respaldo JSON</button>
          <input type="file" id="restore-file-input" accept=".json" style="max-width:320px;" />
          <button type="button" class="btn btn-danger" id="btn-restore-backup">Restaurar desde JSON</button>
        </div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Datos de la Empresa, Plazo y Plantillas</h3>
        </div>
        <form id="config-form">
          <div class="grid-3">
            <div class="form-group">
              <label for="cfg-nombre">Razón Social</label>
              <input type="text" id="cfg-nombre" value="${escapeHtml(config.nombre)}" required />
            </div>
            <div class="form-group">
              <label for="cfg-ruc">RUC Empresa</label>
              <input type="text" id="cfg-ruc" maxlength="11" value="${escapeHtml(config.ruc)}" required />
            </div>
            <div class="form-group">
              <label for="cfg-entidad">Código Entidad Central de Riesgo</label>
              <input type="text" id="cfg-entidad" value="${escapeHtml(config.codigoEntidad)}" required />
            </div>
          </div>

          <div class="grid-3">
            <div class="form-group">
              <label for="cfg-direccion">Dirección</label>
              <input type="text" id="cfg-direccion" value="${escapeHtml(config.direccion)}" />
            </div>
            <div class="form-group">
              <label for="cfg-telefono">Teléfono</label>
              <input type="text" id="cfg-telefono" value="${escapeHtml(config.telefono)}" />
            </div>
            <div class="form-group">
              <label for="cfg-correo">Correo de Cobranzas</label>
              <input type="email" id="cfg-correo" value="${escapeHtml(config.correo)}" />
            </div>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="cfg-plazo">Plazo de aviso previo (horas)</label>
              <input type="number" id="cfg-plazo" min="1" max="720" value="${escapeHtml(String(config.plazoHoras || 72))}" required />
            </div>
            <div class="form-group">
              <label for="cfg-logo">Logo de la empresa (PNG/JPG, máx. 1 MB)</label>
              <div style="display:flex;gap:8px;align-items:center;">
                <input type="file" id="cfg-logo" accept="image/*" />
                ${
                  config.logoDataUrl
                    ? `<img src="${config.logoDataUrl}" alt="Logo actual" style="height:38px;border:1px solid var(--border);border-radius:4px;" />
                       <button type="button" class="btn btn-outline btn-sm" id="btn-remove-logo">Quitar</button>`
                    : ''
                }
              </div>
            </div>
          </div>

          <div class="form-group">
            <label for="cfg-cuentas">Cuentas Bancarias (para carta y correo)</label>
            <textarea id="cfg-cuentas" rows="3">${escapeHtml(config.cuentasBancarias)}</textarea>
          </div>

          <div class="form-group">
            <label for="cfg-nota-legal">Nota Legal de la Carta</label>
            <textarea id="cfg-nota-legal" rows="2">${escapeHtml(config.notaLegal)}</textarea>
          </div>

          <div class="form-group">
            <label for="cfg-plantilla-carta">Plantilla Carta Aviso Previo (variables: {{FECHA_LIMITE}}, {{MONTO_TOTAL}}, {{CLIENTE}})</label>
            <textarea id="cfg-plantilla-carta" rows="3">${escapeHtml(config.plantillaCarta)}</textarea>
          </div>

          <div class="form-group">
            <label for="cfg-plantilla-wa">Plantilla WhatsApp</label>
            <textarea id="cfg-plantilla-wa" rows="3">${escapeHtml(config.plantillaWhatsapp)}</textarea>
          </div>

          <div class="grid-2">
            <div class="form-group">
              <label for="cfg-plantilla-mail-subj">Asunto Correo</label>
              <input type="text" id="cfg-plantilla-mail-subj" value="${escapeHtml(config.plantillaCorreoAsunto)}" />
            </div>
            <div class="form-group">
              <label for="cfg-plantilla-mail-body">Cuerpo Correo</label>
              <textarea id="cfg-plantilla-mail-body" rows="4">${escapeHtml(config.plantillaCorreoCuerpo)}</textarea>
            </div>
          </div>

          <button type="submit" class="btn btn-primary">Guardar configuración</button>
        </form>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Bitácora de Auditoría (${sortedAudit.length})</h3>
          <input type="text" id="audit-search" placeholder="Filtrar auditoría..." value="${escapeHtml(uiState.auditFilter)}" style="max-width:260px;" />
        </div>
        ${
          sortedAudit.length === 0
            ? '<p style="color:var(--text-light);">No hay eventos de auditoría todavía.</p>'
            : `<div class="table-wrap" style="max-height:360px;overflow-y:auto;">
                <table>
                  <thead>
                    <tr>
                      <th>Fecha y hora</th>
                      <th>Usuario</th>
                      <th>Rol</th>
                      <th>Módulo</th>
                      <th>Acción</th>
                      <th>Detalle</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${sortedAudit
                      .slice(0, 200)
                      .map(
                        (a) => `
                      <tr>
                        <td style="white-space:nowrap;">${escapeHtml(formatearFechaHora(a.fecha))}</td>
                        <td><strong>${escapeHtml(a.usuario)}</strong></td>
                        <td>${escapeHtml(a.rol)}</td>
                        <td>${escapeHtml(a.modulo)}</td>
                        <td>${escapeHtml(a.accion)}</td>
                        <td>${escapeHtml(a.detalle)}</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    let pendingLogo = config.logoDataUrl || '';

    const btnRemoveLogo = container.querySelector('#btn-remove-logo');
    if (btnRemoveLogo) {
      btnRemoveLogo.addEventListener('click', async () => {
        pendingLogo = '';
        await global.CobraDB.saveConfig({ logoDataUrl: '' });
        global.CobraApp.toast('Logo eliminado.', 'info');
        render(container);
      });
    }

    container.querySelector('#cfg-logo').addEventListener('change', async (e) => {
      const file = e.target.files && e.target.files[0];
      if (!file) return;
      try {
        pendingLogo = await readImageAsDataUrl(file);
        global.CobraApp.toast('Logo cargado. Haz clic en "Guardar configuración" para aplicarlo.', 'info');
      } catch (err) {
        global.CobraApp.toast(err.message, 'error');
      }
    });

    container.querySelector('#config-form').addEventListener('submit', async (e) => {
      e.preventDefault();
      const user = global.CobraApp.getUser();
      const payload = {
        nombre: container.querySelector('#cfg-nombre').value.trim(),
        ruc: container.querySelector('#cfg-ruc').value.trim(),
        codigoEntidad: container.querySelector('#cfg-entidad').value.trim(),
        direccion: container.querySelector('#cfg-direccion').value.trim(),
        telefono: container.querySelector('#cfg-telefono').value.trim(),
        correo: container.querySelector('#cfg-correo').value.trim(),
        plazoHoras: Math.max(1, Number(container.querySelector('#cfg-plazo').value) || 72),
        logoDataUrl: pendingLogo,
        cuentasBancarias: container.querySelector('#cfg-cuentas').value,
        notaLegal: container.querySelector('#cfg-nota-legal').value,
        plantillaCarta: container.querySelector('#cfg-plantilla-carta').value,
        plantillaWhatsapp: container.querySelector('#cfg-plantilla-wa').value,
        plantillaCorreoAsunto: container.querySelector('#cfg-plantilla-mail-subj').value,
        plantillaCorreoCuerpo: container.querySelector('#cfg-plantilla-mail-body').value
      };

      await global.CobraDB.saveConfig(payload);
      await global.CobraDB.logAudit({
        usuario: user?.username,
        rol: user?.role,
        modulo: 'Configuración',
        accion: 'Actualizar configuración',
        detalle: `Plazo: ${payload.plazoHoras}h, Entidad: ${payload.codigoEntidad}`
      });
      global.CobraApp.toast('Configuración guardada.', 'success');
      render(container);
    });

    container.querySelector('#btn-export-backup').addEventListener('click', async () => {
      const user = global.CobraApp.getUser();
      const backup = await global.CobraDB.exportBackupJson(user);
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `CobraControl_Respaldo_${new Date().toISOString().slice(0, 10)}.json`;
      a.click();
      URL.revokeObjectURL(url);
      await global.CobraApp.refreshBackupBadge();
      global.CobraApp.toast('Respaldo JSON descargado.', 'success');
      render(container);
    });

    container.querySelector('#btn-restore-backup').addEventListener('click', async () => {
      const input = container.querySelector('#restore-file-input');
      const file = input.files && input.files[0];
      if (!file) {
        return global.CobraApp.toast('Selecciona un archivo .json para restaurar.', 'warning');
      }
      if (!global.confirm('¿Restaurar respaldo? Esto reemplazará los datos actuales en este navegador.')) {
        return;
      }
      try {
        const text = await file.text();
        const json = JSON.parse(text);
        const user = global.CobraApp.getUser();
        await global.CobraDB.importBackupJson(json, user);
        await global.CobraApp.refreshBackupBadge();
        global.CobraApp.toast('Respaldo restaurado correctamente.', 'success');
        render(container);
      } catch (err) {
        global.CobraApp.toast(err.message || 'Archivo de respaldo inválido.', 'error');
      }
    });

    container.querySelector('#audit-search').addEventListener('input', (e) => {
      uiState.auditFilter = e.target.value;
      render(container);
    });
  }

  global.CobraApp.registerView('config', { render });
})(window);
