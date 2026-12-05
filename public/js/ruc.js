(function (global) {
  const { validarRuc, formatearFechaHora, escapeHtml } = global.CobraValidators;

  function esAlertaRuc(info) {
    if (!info) return false;
    const est = String(info.estado || '').toUpperCase();
    const cond = String(info.condicion || '').toUpperCase();
    return est.includes('BAJA') || cond.includes('NO HABIDO') || cond.includes('NO HALLADO');
  }

  async function consultarRuc(ruc, { forceRefresh = false } = {}) {
    const val = validarRuc(ruc);
    if (!val.valid) {
      throw new Error(val.error);
    }

    if (!forceRefresh) {
      const cached = await global.CobraDB.getByKey('clientes_ruc', val.value);
      if (cached) {
        return cached;
      }
    }

    const res = await fetch(`/api/ruc?ruc=${encodeURIComponent(val.value)}`, {
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || 'Error al consultar el RUC.');
    }

    const record = {
      ruc: val.value,
      razonSocial: data.razonSocial || '',
      estado: data.estado || 'DESCONOCIDO',
      condicion: data.condicion || 'DESCONOCIDO',
      direccion: data.direccion || '',
      departamento: data.departamento || '',
      provincia: data.provincia || '',
      distrito: data.distrito || '',
      demo: Boolean(data.demo),
      mensaje: data.mensaje || '',
      updatedAt: new Date().toISOString()
    };

    await global.CobraDB.put('clientes_ruc', record);
    return record;
  }

  function renderRucCard(info) {
    if (!info) return '';
    const alertRisk = esAlertaRuc(info);
    return `
      <div class="card" style="margin-top:14px;">
        <div class="card-header">
          <h4 class="card-title">Resultado SUNAT — RUC ${escapeHtml(info.ruc)}</h4>
          ${
            info.demo
              ? '<span class="badge semaforo-ambar">MODO DEMO (sin RUC_API_TOKEN)</span>'
              : '<span class="badge semaforo-verde">CONSULTA EN VIVO</span>'
          }
        </div>
        ${
          alertRisk
            ? `<div class="alert alert-danger">
                <strong>⚠ ALERTA ANTES DE REPORTAR:</strong> El contribuyente figura como
                <strong>${escapeHtml(info.estado)}</strong> / <strong>${escapeHtml(info.condicion)}</strong>.
                Verifica la situación legal antes de enviarlo a la Central de Riesgo.
              </div>`
            : ''
        }
        ${
          info.demo && info.mensaje
            ? `<div class="alert alert-info">${escapeHtml(info.mensaje)}</div>`
            : ''
        }
        <div class="grid-2">
          <div>
            <p><strong>Razón Social / Nombre:</strong><br/>${escapeHtml(info.razonSocial || '-')}</p>
            <p><strong>Estado:</strong>
              <span class="badge ${String(info.estado).toUpperCase().includes('BAJA') ? 'semaforo-rojo' : 'semaforo-verde'}">
                ${escapeHtml(info.estado)}
              </span>
            </p>
            <p><strong>Condición:</strong>
              <span class="badge ${String(info.condicion).toUpperCase().includes('NO HABIDO') ? 'semaforo-rojo' : 'semaforo-verde'}">
                ${escapeHtml(info.condicion)}
              </span>
            </p>
          </div>
          <div>
            <p><strong>Dirección Fiscal:</strong><br/>${escapeHtml(info.direccion || '-')}</p>
            <p><strong>Ubigeo:</strong> ${escapeHtml([info.distrito, info.provincia, info.departamento].filter(Boolean).join(' - ') || '-')}</p>
            <p><strong>Actualizado:</strong> ${escapeHtml(formatearFechaHora(info.updatedAt))}</p>
          </div>
        </div>
      </div>
    `;
  }

  async function render(container) {
    const cachedList = (await global.CobraDB.getAll('clientes_ruc'))
      .sort((a, b) => String(b.updatedAt).localeCompare(String(a.updatedAt)));

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Consultar Contribuyente en SUNAT</h3>
        </div>
        <p style="color:var(--text-muted);margin-top:0;">
          Ingresa un RUC de 11 dígitos. Si no hay <code>RUC_API_TOKEN</code> configurado en el servidor, se responderá en modo demo (prueba RUCs terminados en <strong>999</strong>, <strong>888</strong> o <strong>777</strong> para simular alertas de BAJA / NO HABIDO).
        </p>
        <form id="ruc-search-form" class="toolbar" style="align-items:flex-end;">
          <div class="form-group" style="margin:0;min-width:240px;flex:1;max-width:340px;">
            <label for="ruc-query-input">Número de RUC</label>
            <input type="text" id="ruc-query-input" maxlength="11" placeholder="Ej. 20100070970" required />
          </div>
          <button type="submit" class="btn btn-primary" id="btn-ruc-search">Consultar RUC</button>
          <button type="button" class="btn btn-outline" id="btn-ruc-refresh">Forzar consulta fresca</button>
        </form>
        <div id="ruc-result-box"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">RUCs consultados y guardados (${cachedList.length})</h3>
        </div>
        ${
          cachedList.length === 0
            ? '<p style="color:var(--text-light);">Aún no hay consultas RUC almacenadas.</p>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>RUC</th>
                      <th>Razón Social</th>
                      <th>Estado</th>
                      <th>Condición</th>
                      <th>Dirección</th>
                      <th>Origen</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${cachedList
                      .map(
                        (item) => `
                      <tr>
                        <td><strong>${escapeHtml(item.ruc)}</strong></td>
                        <td>${escapeHtml(item.razonSocial)}</td>
                        <td><span class="badge ${String(item.estado).toUpperCase().includes('BAJA') ? 'semaforo-rojo' : 'semaforo-verde'}">${escapeHtml(item.estado)}</span></td>
                        <td><span class="badge ${String(item.condicion).toUpperCase().includes('NO HABIDO') ? 'semaforo-rojo' : 'semaforo-verde'}">${escapeHtml(item.condicion)}</span></td>
                        <td>${escapeHtml([item.direccion, item.distrito, item.provincia].filter(Boolean).join(', '))}</td>
                        <td>${item.demo ? 'Demo' : 'API'}</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    const runSearch = async (forceRefresh) => {
      const ruc = container.querySelector('#ruc-query-input').value.trim();
      const box = container.querySelector('#ruc-result-box');
      const btn = container.querySelector('#btn-ruc-search');
      btn.disabled = true;
      btn.textContent = 'Consultando...';
      try {
        const info = await consultarRuc(ruc, { forceRefresh });
        box.innerHTML = renderRucCard(info);
        const user = global.CobraApp.getUser();
        await global.CobraDB.logAudit({
          usuario: user?.username,
          rol: user?.role,
          modulo: 'Consulta RUC',
          accion: 'Consultar RUC',
          detalle: `${info.ruc} - ${info.estado} / ${info.condicion} (${info.demo ? 'demo' : 'vivo'})`
        });
      } catch (err) {
        box.innerHTML = `<div class="alert alert-danger" style="margin-top:12px;">${escapeHtml(err.message)}</div>`;
      } finally {
        btn.disabled = false;
        btn.textContent = 'Consultar RUC';
      }
    };

    container.querySelector('#ruc-search-form').addEventListener('submit', (e) => {
      e.preventDefault();
      runSearch(false);
    });
    container.querySelector('#btn-ruc-refresh').addEventListener('click', () => runSearch(true));
  }

  global.CobraRuc = {
    consultarRuc,
    esAlertaRuc,
    renderRucCard
  };

  global.CobraApp.registerView('ruc', { render });
})(window);
