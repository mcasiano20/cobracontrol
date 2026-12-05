(function (global) {
  const {
    separarNombreRuc10,
    formatearMoneda,
    formatearFechaLatam,
    formatearFechaAAAAMMDD,
    escapeHtml
  } = global.CobraValidators;

  const uiState = {
    mode: 'never', // 'never' | 'last_load' | 'selected'
    markInfocorp: true
  };

  function selectTargetFacturas(facturas, cargas) {
    const activas = facturas.filter((f) => Number(f.saldo) > 0 && f.estado !== 'BAJA');

    if (uiState.mode === 'selected') {
      const selected = new Set(global.CobraCartera.getSelectedIds());
      return activas.filter((f) => selected.has(f.id));
    }

    if (uiState.mode === 'last_load') {
      const sortedCargas = [...cargas].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
      const last = sortedCargas[0];
      if (!last) return [];
      return activas.filter((f) => f.cargaId === last.id || f.ultimaCargaId === last.id);
    }

    return activas.filter((f) => !f.exportadoCentralAt);
  }

  function buildRowData(f, rucMap, config) {
    const rucInfo = rucMap.get(f.ruc);
    const isNatural = String(f.ruc).startsWith('10');
    const tipoPersona = isNatural ? 'N' : 'J';
    const rawNombre = (rucInfo && rucInfo.razonSocial) || f.cliente || '';
    const split = isNatural ? separarNombreRuc10(rawNombre) : null;

    const direccion = f.direccion || (rucInfo && rucInfo.direccion) || '';
    const distrito = f.distrito || (rucInfo && rucInfo.distrito) || '';
    const provincia = f.provincia || (rucInfo && rucInfo.provincia) || '';
    const departamento = f.departamento || (rucInfo && rucInfo.departamento) || '';

    const observaciones = [];
    if (rucInfo && global.CobraRuc.esAlertaRuc(rucInfo)) {
      observaciones.push(`RUC SUNAT: ${rucInfo.estado} / ${rucInfo.condicion}`);
    }
    if (!direccion || !distrito || !provincia || !departamento) {
      observaciones.push('Falta dirección/ubigeo completo');
    }
    if (!f.fechaVencimiento) {
      observaciones.push('Sin fecha de vencimiento');
    }
    if (f.estado === 'PREVENTIVO') {
      observaciones.push('Aún en PREVENTIVO (sin carta pre aviso)');
    } else if (f.estado === 'CARTA PRE AVISO') {
      const sem = global.CobraCartera.getSemaforoInfo(f);
      if (sem.code !== 'rojo') {
        observaciones.push(`Plazo de aviso vigente (${sem.label})`);
      }
    }

    return {
      factura: f,
      rucInfo,
      observaciones,
      exportRow: {
        'Código Entidad': config.codigoEntidad || 'ENT001',
        'Tipo Doc': '6',
        'RUC/DNI': f.ruc,
        'Tipo de Persona': tipoPersona,
        'Apellido Paterno': split ? split.apellidoPaterno : '',
        'Apellido Materno': split ? split.apellidoMaterno : '',
        'Nombres / Razón Social': split ? split.nombres || split.nombreCompleto : rawNombre,
        Dirección: direccion,
        Distrito: distrito,
        Provincia: provincia,
        Departamento: departamento,
        Comprobante: f.comprobante,
        'Fecha Vencimiento': formatearFechaAAAAMMDD(f.fechaVencimiento),
        Monto: Math.round((Number(f.saldo) || 0) * 100) / 100
      }
    };
  }

  async function render(container) {
    const [facturas, cargas, rucs, config] = await Promise.all([
      global.CobraDB.getAll('facturas'),
      global.CobraDB.getAll('cargas'),
      global.CobraDB.getAll('clientes_ruc'),
      global.CobraDB.getConfig()
    ]);

    const rucMap = new Map(rucs.map((r) => [r.ruc, r]));
    const targets = selectTargetFacturas(facturas, cargas);
    const prepared = targets.map((f) => buildRowData(f, rucMap, config));
    const withObs = prepared.filter((p) => p.observaciones.length > 0);
    const totalMonto = prepared.reduce((acc, p) => acc + p.exportRow.Monto, 0);
    const editable = global.CobraApp.canEdit();

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Generar Archivo de Carga — Central de Riesgo</h3>
          ${
            editable
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                   <button type="button" class="btn btn-outline btn-sm" id="btn-central-check-rucs" ${prepared.length === 0 ? 'disabled' : ''}>
                     Verificar RUCs en SUNAT
                   </button>
                   <button type="button" class="btn btn-primary btn-sm" id="btn-central-export" ${prepared.length === 0 ? 'disabled' : ''}>
                     Exportar Excel (${prepared.length})
                   </button>
                 </div>`
              : ''
          }
        </div>

        <div class="toolbar">
          <label style="font-weight:600;">Documentos a incluir:</label>
          <select id="central-mode" style="width:auto;min-width:240px;">
            <option value="never" ${uiState.mode === 'never' ? 'selected' : ''}>Nunca exportados (activos)</option>
            <option value="last_load" ${uiState.mode === 'last_load' ? 'selected' : ''}>Última carga</option>
            <option value="selected" ${uiState.mode === 'selected' ? 'selected' : ''}>Seleccionados en Cartera (${global.CobraCartera.getSelectedIds().length})</option>
          </select>

          ${
            editable
              ? `<label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                   <input type="checkbox" id="chk-mark-infocorp" ${uiState.markInfocorp ? 'checked' : ''} style="width:auto;" />
                   Cambiar estado a INFOCORP al exportar
                 </label>`
              : ''
          }
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Documentos a Exportar</div>
            <div class="kpi-value">${prepared.length}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Monto Total a Reportar</div>
            <div class="kpi-value">${formatearMoneda(totalMonto)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Con Observaciones</div>
            <div class="kpi-value" style="color:${withObs.length ? 'var(--warning)' : 'var(--success)'};">${withObs.length}</div>
          </div>
        </div>
      </div>

      ${
        withObs.length > 0
          ? `<div class="card">
               <div class="card-header">
                 <h3 class="card-title" style="color:var(--warning);">Observaciones previas a la exportación (${withObs.length})</h3>
               </div>
               <div class="table-wrap" style="max-height:240px;overflow-y:auto;">
                 <table>
                   <thead>
                     <tr>
                       <th>RUC</th>
                       <th>Cliente</th>
                       <th>Comprobante</th>
                       <th>Observaciones</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${withObs
                       .map(
                         (item) => `
                       <tr>
                         <td>${escapeHtml(item.factura.ruc)}</td>
                         <td>${escapeHtml(item.factura.cliente)}</td>
                         <td>${escapeHtml(item.factura.comprobante)}</td>
                         <td style="color:#92400e;font-weight:600;">${escapeHtml(item.observaciones.join(' · '))}</td>
                       </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>
             </div>`
          : ''
      }

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Vista previa del formato de Central de Riesgo</h3>
        </div>
        ${
          prepared.length === 0
            ? '<p style="color:var(--text-light);">No hay documentos pendientes según el filtro elegido.</p>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Entidad</th>
                      <th>Tipo</th>
                      <th>RUC/DNI</th>
                      <th>Pers.</th>
                      <th>Ap. Paterno</th>
                      <th>Ap. Materno</th>
                      <th>Nombres / Razón Social</th>
                      <th>Dirección</th>
                      <th>Distrito</th>
                      <th>Provincia</th>
                      <th>Departamento</th>
                      <th>Comprobante</th>
                      <th>F. Venc.</th>
                      <th class="num">Monto</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${prepared
                      .map(({ exportRow: r }) => {
                        return `
                        <tr>
                          <td>${escapeHtml(r['Código Entidad'])}</td>
                          <td>${escapeHtml(r['Tipo Doc'])}</td>
                          <td>${escapeHtml(r['RUC/DNI'])}</td>
                          <td>${escapeHtml(r['Tipo de Persona'])}</td>
                          <td>${escapeHtml(r['Apellido Paterno'] || '-')}</td>
                          <td>${escapeHtml(r['Apellido Materno'] || '-')}</td>
                          <td>${escapeHtml(r['Nombres / Razón Social'])}</td>
                          <td>${escapeHtml(r['Dirección'] || '-')}</td>
                          <td>${escapeHtml(r.Distrito || '-')}</td>
                          <td>${escapeHtml(r.Provincia || '-')}</td>
                          <td>${escapeHtml(r.Departamento || '-')}</td>
                          <td>${escapeHtml(r.Comprobante)}</td>
                          <td>${escapeHtml(r['Fecha Vencimiento'])}</td>
                          <td class="num">${formatearMoneda(r.Monto)}</td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    container.querySelector('#central-mode').addEventListener('change', (e) => {
      uiState.mode = e.target.value;
      render(container);
    });

    const chkInfocorp = container.querySelector('#chk-mark-infocorp');
    if (chkInfocorp) {
      chkInfocorp.addEventListener('change', () => {
        uiState.markInfocorp = chkInfocorp.checked;
      });
    }

    const btnCheckRucs = container.querySelector('#btn-central-check-rucs');
    if (btnCheckRucs) {
      btnCheckRucs.addEventListener('click', async () => {
        const missingRucs = [
          ...new Set(prepared.filter((p) => !p.rucInfo).map((p) => p.factura.ruc))
        ];
        if (!missingRucs.length) {
          global.CobraApp.toast('Todos los RUCs de esta lista ya fueron consultados.', 'info');
          return;
        }
        btnCheckRucs.disabled = true;
        btnCheckRucs.textContent = `Consultando (${missingRucs.length})...`;
        for (const ruc of missingRucs) {
          try {
            await global.CobraRuc.consultarRuc(ruc);
          } catch {
            // Ignorar error individual
          }
        }
        global.CobraApp.toast(`Se consultaron ${missingRucs.length} RUC(s) en SUNAT.`, 'success');
        render(container);
      });
    }

    const btnExport = container.querySelector('#btn-central-export');
    if (btnExport) {
      btnExport.addEventListener('click', async () => {
        if (!global.XLSX) {
          return global.CobraApp.toast('La librería SheetJS aún está cargando.', 'warning');
        }
        if (!prepared.length) return;

        const rows = prepared.map((p) => p.exportRow);
        const wb = global.XLSX.utils.book_new();
        const ws = global.XLSX.utils.json_to_sheet(rows);
        global.XLSX.utils.book_append_sheet(wb, ws, 'CentralRiesgo');
        const fileName = `Central_Riesgo_${new Date().toISOString().slice(0, 10)}.xlsx`;
        global.XLSX.writeFile(wb, fileName);

        const user = global.CobraApp.getUser();
        const nowIso = new Date().toISOString();
        const updatedFacturas = prepared.map(({ factura }) => {
          const nextEstado = uiState.markInfocorp ? 'INFOCORP' : factura.estado;
          return {
            ...factura,
            estado: nextEstado,
            montoReportado: factura.montoReportado || factura.saldo,
            exportadoCentralAt: nowIso,
            updatedAt: nowIso,
            historial: [
              ...(factura.historial || []),
              {
                fecha: nowIso,
                tipo: 'CENTRAL_RIESGO',
                detalle: `Exportado a Central de Riesgo (${fileName}) por ${formatearMoneda(factura.saldo)}${uiState.markInfocorp ? ' → INFOCORP' : ''}`,
                usuario: user?.username || 'sistema'
              }
            ]
          };
        });

        await global.CobraDB.putMany('facturas', updatedFacturas);
        await global.CobraDB.logAudit({
          usuario: user?.username,
          rol: user?.role,
          modulo: 'Central de Riesgo',
          accion: 'Exportar archivo Central de Riesgo',
          detalle: `${fileName}: ${updatedFacturas.length} registro(s), total ${formatearMoneda(totalMonto)}`
        });

        global.CobraApp.toast(
          `Excel generado y ${updatedFacturas.length} comprobante(s) marcados como exportados.`,
          'success'
        );
        render(container);
      });
    }
  }

  global.CobraApp.registerView('central', { render });
})(window);
