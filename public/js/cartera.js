(function (global) {
  const {
    formatearMoneda,
    formatearFechaLatam,
    formatearFechaHora,
    escapeHtml
  } = global.CobraValidators;

  const ESTADOS = ['PREVENTIVO', 'CARTA PRE AVISO', 'INFOCORP', 'BAJA'];

  const uiState = {
    search: '',
    estado: '',
    cargaId: '',
    vendedor: '',
    semaforo: '',
    sortBy: 'fechaVencimiento',
    sortDir: 'asc',
    selectedIds: new Set()
  };

  function getSemaforoInfo(factura) {
    if (factura.estado === 'BAJA' || !factura.plazoVenceAt) {
      return {
        code: 'na',
        label: factura.estado === 'INFOCORP' ? 'Reportado' : 'Sin aviso',
        hoursLeft: null
      };
    }
    const diffMs = new Date(factura.plazoVenceAt).getTime() - Date.now();
    const hours = diffMs / (1000 * 60 * 60);
    if (hours <= 0) {
      const overdueH = Math.max(1, Math.round(Math.abs(hours)));
      return {
        code: 'rojo',
        label: `Vencido (${overdueH}h)`,
        hoursLeft: hours
      };
    }
    if (hours < 24) {
      return {
        code: 'ambar',
        label: `Vence en ${Math.max(1, Math.round(hours))}h`,
        hoursLeft: hours
      };
    }
    return {
      code: 'verde',
      label: `Vigente (${Math.round(hours)}h)`,
      hoursLeft: hours
    };
  }

  function estadoBadgeClass(estado) {
    switch (estado) {
      case 'PREVENTIVO':
        return 'badge-preventivo';
      case 'CARTA PRE AVISO':
        return 'badge-preaviso';
      case 'INFOCORP':
        return 'badge-infocorp';
      case 'BAJA':
        return 'badge-baja';
      default:
        return '';
    }
  }

  async function cambiarEstadoFacturas(ids, nuevoEstado) {
    if (!ESTADOS.includes(nuevoEstado) || !ids.length) return;
    const user = global.CobraApp.getUser();
    const config = await global.CobraDB.getConfig();
    const plazoHoras = Number(config.plazoHoras) || 72;
    const now = Date.now();
    const nowIso = new Date(now).toISOString();

    const facturas = await global.CobraDB.getAll('facturas');
    const idSet = new Set(ids);
    const updated = [];

    for (const f of facturas) {
      if (!idSet.has(f.id)) continue;
      if (f.estado === nuevoEstado) continue;

      const patch = {
        ...f,
        estado: nuevoEstado,
        updatedAt: nowIso,
        historial: [
          ...(f.historial || []),
          {
            fecha: nowIso,
            tipo: 'ESTADO',
            detalle: `Cambio de ${f.estado} a ${nuevoEstado}`,
            usuario: user?.username || 'sistema'
          }
        ]
      };

      if (nuevoEstado === 'CARTA PRE AVISO') {
        patch.avisoAt = nowIso;
        patch.plazoHoras = plazoHoras;
        patch.plazoVenceAt = new Date(now + plazoHoras * 3600 * 1000).toISOString();
      } else if (nuevoEstado === 'INFOCORP') {
        patch.montoReportado = f.montoReportado || f.saldo;
      }

      updated.push(patch);
    }

    if (updated.length > 0) {
      await global.CobraDB.putMany('facturas', updated);
      await global.CobraDB.logAudit({
        usuario: user?.username,
        rol: user?.role,
        modulo: 'Cartera',
        accion: `Cambio de estado a ${nuevoEstado}`,
        detalle: `${updated.length} comprobante(s): ${updated.map((u) => u.comprobante).slice(0, 5).join(', ')}`
      });
    }

    return updated.length;
  }

  function openPagoModal(factura, onSaved) {
    global.CobraApp.openModal({
      title: `Registrar pago — ${factura.comprobante}`,
      bodyHtml: `
        <div class="alert alert-info">
          <strong>Cliente:</strong> ${escapeHtml(factura.cliente)} (${escapeHtml(factura.ruc)})<br/>
          <strong>Monto original:</strong> ${formatearMoneda(factura.montoOriginal)} ·
          <strong>Pagado acumulado:</strong> ${formatearMoneda(factura.montoPagado)} ·
          <strong>Saldo pendiente:</strong> ${formatearMoneda(factura.saldo)}
        </div>
        <form id="pago-form">
          <div class="grid-2">
            <div class="form-group">
              <label for="pago-monto">Monto del pago (S/) *</label>
              <input type="number" id="pago-monto" step="0.01" min="0.01" max="${factura.saldo}" value="${factura.saldo}" required />
            </div>
            <div class="form-group">
              <label for="pago-fecha">Fecha de pago *</label>
              <input type="date" id="pago-fecha" value="${new Date().toISOString().slice(0, 10)}" required />
            </div>
          </div>
          <div class="grid-2">
            <div class="form-group">
              <label for="pago-metodo">Medio de pago</label>
              <select id="pago-metodo">
                <option value="Transferencia bancaria">Transferencia bancaria</option>
                <option value="Depósito en cuenta">Depósito en cuenta</option>
                <option value="Yape / Plin">Yape / Plin</option>
                <option value="Efectivo">Efectivo</option>
                <option value="Cheque">Cheque</option>
              </select>
            </div>
            <div class="form-group">
              <label for="pago-ref">N° Operación / Referencia</label>
              <input type="text" id="pago-ref" placeholder="Ej. OP-458921" />
            </div>
          </div>
          <div id="pago-error" class="alert alert-danger hidden"></div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline" data-close-modal>Cancelar</button>
        <button type="button" class="btn btn-primary" id="btn-save-pago">Registrar pago</button>
      `,
      onMount: (root) => {
        const errBox = root.querySelector('#pago-error');
        root.querySelector('#btn-save-pago').addEventListener('click', async () => {
          errBox.classList.add('hidden');
          const monto = Math.round(Number(root.querySelector('#pago-monto').value) * 100) / 100;
          const fecha = root.querySelector('#pago-fecha').value;
          const metodo = root.querySelector('#pago-metodo').value;
          const referencia = root.querySelector('#pago-ref').value.trim();

          if (!Number.isFinite(monto) || monto <= 0) {
            errBox.textContent = 'Ingresa un monto de pago mayor a cero.';
            errBox.classList.remove('hidden');
            return;
          }
          if (monto > factura.saldo + 0.001) {
            errBox.textContent = `El monto no puede superar el saldo pendiente (${formatearMoneda(factura.saldo)}).`;
            errBox.classList.remove('hidden');
            return;
          }
          if (!fecha) {
            errBox.textContent = 'Selecciona la fecha de pago.';
            errBox.classList.remove('hidden');
            return;
          }

          const user = global.CobraApp.getUser();
          const nowIso = new Date().toISOString();
          const nuevoSaldo = Math.max(0, Math.round((factura.saldo - monto) * 100) / 100);
          const nuevoPagado = Math.round(((factura.montoPagado || 0) + monto) * 100) / 100;
          const pagoTotal = nuevoSaldo === 0;

          const pagoRecord = {
            id: global.CobraDB.newId('pag'),
            facturaId: factura.id,
            ruc: factura.ruc,
            comprobante: factura.comprobante,
            fecha,
            createdAt: nowIso,
            monto,
            metodo,
            referencia,
            usuario: user?.username || 'sistema'
          };

          const montoReportado =
            factura.montoReportado ||
            (factura.estado === 'INFOCORP' || factura.exportadoCentralAt
              ? factura.montoOriginal
              : 0);

          const updatedFactura = {
            ...factura,
            montoPagado: nuevoPagado,
            montoReportado,
            saldo: nuevoSaldo,
            estado: pagoTotal ? 'BAJA' : factura.estado,
            updatedAt: nowIso,
            historial: [
              ...(factura.historial || []),
              {
                fecha: nowIso,
                tipo: 'PAGO',
                detalle: `Pago ${pagoTotal ? 'total' : 'parcial'} de ${formatearMoneda(monto)} (${metodo}${referencia ? ' #' + referencia : ''}). Saldo: ${formatearMoneda(nuevoSaldo)}${pagoTotal ? ' → Estado BAJA' : ''}`,
                usuario: user?.username || 'sistema'
              }
            ]
          };

          await global.CobraDB.put('pagos', pagoRecord);
          await global.CobraDB.put('facturas', updatedFactura);
          await global.CobraDB.logAudit({
            usuario: user?.username,
            rol: user?.role,
            modulo: 'Pagos',
            accion: pagoTotal ? 'Pago total (BAJA)' : 'Pago parcial',
            detalle: `${factura.comprobante}: ${formatearMoneda(monto)}, saldo restante ${formatearMoneda(nuevoSaldo)}`
          });

          global.CobraApp.closeModal();
          global.CobraApp.toast(
            pagoTotal ? 'Pago total registrado. Documento pasó a BAJA.' : 'Pago parcial registrado.',
            'success'
          );
          if (typeof onSaved === 'function') onSaved();
        });
      }
    });
  }

  async function openClienteHistorialModal(ruc, clienteNombre) {
    const [allFacturas, allPagos, allEnvios, rucInfo] = await Promise.all([
      global.CobraDB.getAll('facturas'),
      global.CobraDB.getAll('pagos'),
      global.CobraDB.getAll('envios'),
      global.CobraDB.getByKey('clientes_ruc', ruc)
    ]);

    const facs = allFacturas.filter((f) => f.ruc === ruc);
    const facIds = new Set(facs.map((f) => f.id));
    const pagos = allPagos.filter((p) => p.ruc === ruc || facIds.has(p.facturaId));
    const envios = allEnvios.filter((e) => e.ruc === ruc || facIds.has(e.facturaId));

    const events = [];
    facs.forEach((f) => {
      (f.historial || []).forEach((h) => {
        events.push({
          fecha: h.fecha,
          titulo: `${f.comprobante} · ${h.tipo}`,
          detalle: h.detalle,
          usuario: h.usuario
        });
      });
    });
    envios.forEach((e) => {
      events.push({
        fecha: e.fecha,
        titulo: `Envío por ${e.canal}`,
        detalle: `Comprobantes: ${(e.comprobantes || []).join(', ')} · Monto: ${formatearMoneda(e.monto)}`,
        usuario: e.usuario
      });
    });

    events.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));

    const totalSaldo = facs.reduce((acc, f) => acc + (Number(f.saldo) || 0), 0);
    const totalPagado = facs.reduce((acc, f) => acc + (Number(f.montoPagado) || 0), 0);

    global.CobraApp.openModal({
      title: `Historial del Cliente — ${clienteNombre} (${ruc})`,
      bodyHtml: `
        <div class="kpi-grid" style="margin-bottom:12px;">
          <div class="kpi-card">
            <div class="kpi-label">Comprobantes</div>
            <div class="kpi-value">${facs.length}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Saldo Activo</div>
            <div class="kpi-value">${formatearMoneda(totalSaldo)}</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Total Pagado</div>
            <div class="kpi-value" style="color:var(--success);">${formatearMoneda(totalPagado)}</div>
          </div>
        </div>
        ${
          rucInfo
            ? `<div class="alert ${global.CobraRuc.esAlertaRuc(rucInfo) ? 'alert-danger' : 'alert-info'}">
                <strong>SUNAT:</strong> ${escapeHtml(rucInfo.estado)} / ${escapeHtml(rucInfo.condicion)} ·
                ${escapeHtml(rucInfo.direccion || '-')}
              </div>`
            : ''
        }
        <h4 style="margin:10px 0 8px;">Línea de tiempo (${events.length} eventos)</h4>
        ${
          events.length === 0
            ? '<p style="color:var(--text-light);">Sin eventos registrados.</p>'
            : `<div class="timeline">
                ${events
                  .map(
                    (ev) => `
                  <div class="timeline-item">
                    <div style="font-size:12px;color:var(--text-light);">
                      ${escapeHtml(formatearFechaHora(ev.fecha))} · Por ${escapeHtml(ev.usuario || 'sistema')}
                    </div>
                    <div style="font-weight:700;">${escapeHtml(ev.titulo)}</div>
                    <div style="font-size:13px;color:var(--text-muted);">${escapeHtml(ev.detalle)}</div>
                  </div>`
                  )
                  .join('')}
              </div>`
        }
        ${
          pagos.length > 0
            ? `<h4 style="margin:14px 0 6px;">Pagos registrados (${pagos.length})</h4>
               <div class="table-wrap">
                 <table>
                   <thead><tr><th>Fecha</th><th>Comprobante</th><th>Medio</th><th>Ref.</th><th class="num">Monto</th></tr></thead>
                   <tbody>
                     ${pagos
                       .map(
                         (p) => `<tr>
                           <td>${escapeHtml(formatearFechaLatam(p.fecha))}</td>
                           <td>${escapeHtml(p.comprobante)}</td>
                           <td>${escapeHtml(p.metodo)}</td>
                           <td>${escapeHtml(p.referencia || '-')}</td>
                           <td class="num">${formatearMoneda(p.monto)}</td>
                         </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
            : ''
        }
      `,
      footerHtml: '<button type="button" class="btn btn-outline" data-close-modal>Cerrar</button>'
    });
  }

  function exportCarteraExcel(rows) {
    if (!global.XLSX) {
      global.CobraApp.toast('La librería SheetJS aún está cargando.', 'warning');
      return;
    }
    if (!rows.length) {
      global.CobraApp.toast('No hay registros para exportar.', 'warning');
      return;
    }

    const sheetData = rows.map((f) => {
      const sem = getSemaforoInfo(f);
      return {
        RUC: f.ruc,
        Cliente: f.cliente,
        Comprobante: f.comprobante,
        'F. Emisión': formatearFechaLatam(f.fechaEmision),
        'F. Vencimiento': formatearFechaLatam(f.fechaVencimiento),
        'Monto Original': f.montoOriginal,
        'Monto Reportado': f.montoReportado || 0,
        'Monto Pagado': f.montoPagado || 0,
        Saldo: f.saldo,
        Estado: f.estado,
        'Semáforo Plazo': sem.label,
        Vendedor: f.vendedor,
        Zona: f.zona,
        Celular: f.celular || '',
        'Exportado Central': f.exportadoCentralAt ? formatearFechaHora(f.exportadoCentralAt) : 'No'
      };
    });

    const wb = global.XLSX.utils.book_new();
    const ws = global.XLSX.utils.json_to_sheet(sheetData);
    global.XLSX.utils.book_append_sheet(wb, ws, 'Cartera');
    const filename = `CobraControl_Cartera_${new Date().toISOString().slice(0, 10)}.xlsx`;
    global.XLSX.writeFile(wb, filename);
    global.CobraApp.toast('Reporte de cartera exportado a Excel.', 'success');
  }

  function filterAndSort(facturas) {
    const q = uiState.search.trim().toLowerCase();
    const filtered = facturas.filter((f) => {
      if (q) {
        const hay = `${f.ruc} ${f.cliente} ${f.comprobante} ${f.vendedor}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      if (uiState.estado && f.estado !== uiState.estado) return false;
      if (uiState.cargaId && f.cargaId !== uiState.cargaId && f.ultimaCargaId !== uiState.cargaId) {
        return false;
      }
      if (uiState.vendedor && f.vendedor !== uiState.vendedor) return false;
      if (uiState.semaforo) {
        const sem = getSemaforoInfo(f);
        if (sem.code !== uiState.semaforo) return false;
      }
      return true;
    });

    const dir = uiState.sortDir === 'desc' ? -1 : 1;
    filtered.sort((a, b) => {
      const key = uiState.sortBy;
      if (key === 'saldo' || key === 'montoPagado') {
        return ((Number(a[key]) || 0) - (Number(b[key]) || 0)) * dir;
      }
      return String(a[key] || '').localeCompare(String(b[key] || '')) * dir;
    });

    return filtered;
  }

  async function render(container) {
    const [facturas, cargas, rucsCache] = await Promise.all([
      global.CobraDB.getAll('facturas'),
      global.CobraDB.getAll('cargas'),
      global.CobraDB.getAll('clientes_ruc')
    ]);

    const rucMap = new Map(rucsCache.map((r) => [r.ruc, r]));
    const vendedores = [...new Set(facturas.map((f) => f.vendedor).filter(Boolean))].sort();
    const filtered = filterAndSort(facturas);
    const editable = global.CobraApp.canEdit();
    const pendientesCount = [...new Set(facturas.map((f) => f.ruc))].filter((ruc) => {
      const info = rucMap.get(ruc);
      return info && (info.pendiente || info.fuente === 'Pendiente');
    }).length;

    const totalSaldo = filtered.reduce((acc, f) => acc + (Number(f.saldo) || 0), 0);

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Cartera de Comprobantes (${filtered.length} mostrados · Saldo ${formatearMoneda(totalSaldo)})</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              editable && pendientesCount > 0
                ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-retry-pending-cartera">Reintentar pendientes (${pendientesCount})</button>`
                : ''
            }
            ${
              editable
                ? `<button type="button" class="btn btn-outline btn-sm" id="btn-revalidar-todo" ${facturas.length === 0 ? 'disabled' : ''}>Revalidar todo (SUNAT)</button>`
                : ''
            }
            <button type="button" class="btn btn-outline btn-sm" id="btn-export-cartera">Exportar a Excel</button>
          </div>
        </div>
        <div id="cartera-sunat-progress" class="progress-wrap hidden" style="margin-bottom:12px;"></div>

        <div class="toolbar">
          <input type="text" id="flt-search" placeholder="Buscar RUC, cliente, comprobante..." value="${escapeHtml(uiState.search)}" style="min-width:220px;flex:1;" />
          <select id="flt-estado" style="width:auto;min-width:155px;">
            <option value="">Todos los estados</option>
            ${ESTADOS.map((e) => `<option value="${e}" ${uiState.estado === e ? 'selected' : ''}>${e}</option>`).join('')}
          </select>
          <select id="flt-vendedor" style="width:auto;min-width:150px;">
            <option value="">Todos los vendedores</option>
            ${vendedores.map((v) => `<option value="${escapeHtml(v)}" ${uiState.vendedor === v ? 'selected' : ''}>${escapeHtml(v)}</option>`).join('')}
          </select>
          <select id="flt-carga" style="width:auto;min-width:170px;">
            <option value="">Todas las cargas</option>
            ${cargas.map((c) => `<option value="${c.id}" ${uiState.cargaId === c.id ? 'selected' : ''}>${escapeHtml(c.archivo)} (${formatearFechaLatam(c.fecha)})</option>`).join('')}
          </select>
          <select id="flt-semaforo" style="width:auto;min-width:145px;">
            <option value="">Todo plazo</option>
            <option value="verde" ${uiState.semaforo === 'verde' ? 'selected' : ''}>Verde (vigente)</option>
            <option value="ambar" ${uiState.semaforo === 'ambar' ? 'selected' : ''}>Ámbar (&lt;24h)</option>
            <option value="rojo" ${uiState.semaforo === 'rojo' ? 'selected' : ''}>Rojo (vencido)</option>
            <option value="na" ${uiState.semaforo === 'na' ? 'selected' : ''}>Sin plazo</option>
          </select>
        </div>

        <div class="toolbar" id="bulk-bar" style="background:var(--surface-alt);padding:10px;border-radius:8px;border:1px solid var(--border);">
          <span style="font-weight:600;">Seleccionados: <span id="selected-count">${uiState.selectedIds.size}</span></span>
          ${
            editable
              ? `<select id="bulk-estado-select" style="width:auto;">
                   <option value="">Cambiar estado a...</option>
                   ${ESTADOS.map((e) => `<option value="${e}">${e}</option>`).join('')}
                 </select>
                 <button type="button" class="btn btn-primary btn-sm" id="btn-bulk-estado">Aplicar estado</button>
                 <button type="button" class="btn btn-outline btn-sm" id="btn-bulk-ruc">Consultar RUC</button>`
              : ''
          }
          <button type="button" class="btn btn-secondary btn-sm" id="btn-bulk-central">Ir a Central de Riesgo</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-bulk-carta">Generar Carta / Aviso</button>
          <button type="button" class="btn btn-outline btn-sm" id="btn-clear-sel">Limpiar selección</button>
        </div>

        ${
          filtered.length === 0
            ? '<p style="color:var(--text-light);">No se encontraron comprobantes con los filtros actuales. Carga un Excel o ajusta los filtros.</p>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th><input type="checkbox" id="chk-all" /></th>
                      <th class="sortable" data-sort="ruc">RUC</th>
                      <th class="sortable" data-sort="cliente">Cliente</th>
                      <th>SUNAT</th>
                      <th class="sortable" data-sort="comprobante">Comprobante</th>
                      <th class="sortable" data-sort="fechaVencimiento">F. Venc.</th>
                      <th class="sortable num" data-sort="saldo">Saldo</th>
                      <th class="sortable" data-sort="estado">Estado</th>
                      <th>Semáforo Plazo</th>
                      <th class="sortable" data-sort="vendedor">Vendedor</th>
                      <th>Acciones</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${filtered
                      .map((f) => {
                        const sem = getSemaforoInfo(f);
                        const rucData = rucMap.get(f.ruc);
                        const rucAlert = global.CobraRuc.esAlertaRuc(rucData);
                        return `
                        <tr ${rucAlert ? 'style="background:#fef2f2;"' : ''}>
                          <td><input type="checkbox" class="row-chk" value="${f.id}" ${uiState.selectedIds.has(f.id) ? 'checked' : ''} /></td>
                          <td>
                            <strong>${escapeHtml(f.ruc)}</strong>
                          </td>
                          <td>
                            <button type="button" class="btn-icon btn-cliente-hist" data-ruc="${escapeHtml(f.ruc)}" data-cliente="${escapeHtml(f.cliente)}" style="text-align:left;border:none;padding:0;color:var(--accent);font-weight:600;">
                              ${escapeHtml(f.cliente)}
                            </button>
                          </td>
                          <td>${global.CobraRuc.renderSunatBadge(rucData)}</td>
                          <td>${escapeHtml(f.comprobante)}</td>
                          <td>${escapeHtml(formatearFechaLatam(f.fechaVencimiento))}</td>
                          <td class="num">
                            <strong>${formatearMoneda(f.saldo)}</strong>
                            ${
                              f.montoPagado > 0
                                ? `<div style="font-size:11px;color:var(--success);">Pagado: ${formatearMoneda(f.montoPagado)}</div>`
                                : ''
                            }
                            ${
                              f.montoReportado > 0 && f.estado === 'BAJA'
                                ? `<div style="font-size:11px;color:var(--text-light);">Reportado: ${formatearMoneda(f.montoReportado)}</div>`
                                : ''
                            }
                          </td>
                          <td><span class="badge ${estadoBadgeClass(f.estado)}">${escapeHtml(f.estado)}</span></td>
                          <td><span class="badge semaforo-${sem.code}">${escapeHtml(sem.label)}</span></td>
                          <td>${escapeHtml(f.vendedor)}</td>
                          <td style="white-space:nowrap;">
                            ${
                              editable && f.saldo > 0
                                ? `<button type="button" class="btn btn-primary btn-sm btn-pago" data-id="${f.id}">Pago</button>`
                                : ''
                            }
                            <button type="button" class="btn btn-outline btn-sm btn-hist" data-ruc="${escapeHtml(f.ruc)}" data-cliente="${escapeHtml(f.cliente)}">Historial</button>
                          </td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    // Eventos de filtros
    container.querySelector('#flt-search').addEventListener('input', (e) => {
      uiState.search = e.target.value;
      render(container);
    });
    container.querySelector('#flt-estado').addEventListener('change', (e) => {
      uiState.estado = e.target.value;
      render(container);
    });
    container.querySelector('#flt-vendedor').addEventListener('change', (e) => {
      uiState.vendedor = e.target.value;
      render(container);
    });
    container.querySelector('#flt-carga').addEventListener('change', (e) => {
      uiState.cargaId = e.target.value;
      render(container);
    });
    container.querySelector('#flt-semaforo').addEventListener('change', (e) => {
      uiState.semaforo = e.target.value;
      render(container);
    });

    // Orden por columna
    container.querySelectorAll('th.sortable').forEach((th) => {
      th.addEventListener('click', () => {
        const key = th.dataset.sort;
        if (uiState.sortBy === key) {
          uiState.sortDir = uiState.sortDir === 'asc' ? 'desc' : 'asc';
        } else {
          uiState.sortBy = key;
          uiState.sortDir = 'asc';
        }
        render(container);
      });
    });

    // Selección múltiple
    const updateCount = () => {
      const countEl = container.querySelector('#selected-count');
      if (countEl) countEl.textContent = String(uiState.selectedIds.size);
    };

    const chkAll = container.querySelector('#chk-all');
    if (chkAll) {
      chkAll.checked = filtered.length > 0 && filtered.every((f) => uiState.selectedIds.has(f.id));
      chkAll.addEventListener('change', () => {
        filtered.forEach((f) => {
          if (chkAll.checked) uiState.selectedIds.add(f.id);
          else uiState.selectedIds.delete(f.id);
        });
        container.querySelectorAll('.row-chk').forEach((c) => {
          c.checked = chkAll.checked;
        });
        updateCount();
      });
    }

    container.querySelectorAll('.row-chk').forEach((chk) => {
      chk.addEventListener('change', () => {
        if (chk.checked) uiState.selectedIds.add(chk.value);
        else uiState.selectedIds.delete(chk.value);
        updateCount();
      });
    });

    container.querySelector('#btn-clear-sel').addEventListener('click', () => {
      uiState.selectedIds.clear();
      render(container);
    });

    // Acciones en bloque
    const btnBulkEstado = container.querySelector('#btn-bulk-estado');
    if (btnBulkEstado) {
      btnBulkEstado.addEventListener('click', async () => {
        const nuevo = container.querySelector('#bulk-estado-select').value;
        const ids = [...uiState.selectedIds];
        if (!ids.length) return global.CobraApp.toast('Selecciona al menos un comprobante.', 'warning');
        if (!nuevo) return global.CobraApp.toast('Elige el nuevo estado.', 'warning');
        const changed = await cambiarEstadoFacturas(ids, nuevo);
        global.CobraApp.toast(`${changed} comprobante(s) actualizados a ${nuevo}.`, 'success');
        render(container);
      });
    }

    const showSunatProgress = ({ done, total }) => {
      const box = container.querySelector('#cartera-sunat-progress');
      if (!box) return;
      box.classList.remove('hidden');
      const pct = total ? Math.round((done / total) * 100) : 100;
      box.innerHTML = `
        <div class="progress-label"><span>Consultando SUNAT en línea: ${done} de ${total}</span><span>${pct}%</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      `;
    };

    const btnRevalidarTodo = container.querySelector('#btn-revalidar-todo');
    if (btnRevalidarTodo) {
      btnRevalidarTodo.addEventListener('click', async () => {
        btnRevalidarTodo.disabled = true;
        const res = await global.CobraRuc.revalidarTodo(showSunatProgress);
        const user = global.CobraApp.getUser();
        await global.CobraDB.logAudit({
          usuario: user?.username,
          rol: user?.role,
          modulo: 'Cartera',
          accion: 'Revalidar todo SUNAT',
          detalle: `${res.okCount} validado(s), ${res.pendingCount} pendiente(s)`
        });
        global.CobraApp.toast(
          `Revalidación completa: ${res.okCount} validado(s), ${res.pendingCount} pendiente(s).`,
          res.pendingCount ? 'warning' : 'success'
        );
        render(container);
      });
    }

    const btnRetryPending = container.querySelector('#btn-retry-pending-cartera');
    if (btnRetryPending) {
      btnRetryPending.addEventListener('click', async () => {
        btnRetryPending.disabled = true;
        const res = await global.CobraRuc.reintentarPendientes(showSunatProgress);
        global.CobraApp.toast(
          `Reintento completado: ${res.okCount} validado(s), ${res.pendingCount} pendiente(s).`,
          res.pendingCount ? 'warning' : 'success'
        );
        render(container);
      });
    }

    const btnBulkRuc = container.querySelector('#btn-bulk-ruc');
    if (btnBulkRuc) {
      btnBulkRuc.addEventListener('click', async () => {
        const ids = [...uiState.selectedIds];
        if (!ids.length) return global.CobraApp.toast('Selecciona al menos un comprobante.', 'warning');
        const rucs = [...new Set(facturas.filter((f) => ids.includes(f.id)).map((f) => f.ruc))];
        btnBulkRuc.disabled = true;
        const res = await global.CobraRuc.consultarLoteEnLinea(rucs, {
          forceRefresh: true,
          onProgress: showSunatProgress
        });
        const refreshed = await global.CobraDB.getAll('clientes_ruc');
        const refreshedMap = new Map(refreshed.map((r) => [r.ruc, r]));
        const alertas = rucs.filter((r) => global.CobraRuc.esAlertaRuc(refreshedMap.get(r))).length;
        global.CobraApp.toast(
          `RUC verificados: ${res.okCount}/${rucs.length}.${alertas ? ` ⚠ ${alertas} con estado distinto a ACTIVO/HABIDO.` : ''}`,
          alertas || res.pendingCount ? 'warning' : 'success'
        );
        render(container);
      });
    }

    container.querySelector('#btn-bulk-central').addEventListener('click', () => {
      global.CobraApp.navigate('central');
    });

    container.querySelector('#btn-bulk-carta').addEventListener('click', () => {
      global.CobraApp.navigate('cartas');
    });

    container.querySelector('#btn-export-cartera').addEventListener('click', () => {
      exportCarteraExcel(filtered);
    });

    // Acciones por fila
    container.querySelectorAll('.btn-pago').forEach((btn) => {
      btn.addEventListener('click', () => {
        const fac = facturas.find((f) => f.id === btn.dataset.id);
        if (fac) openPagoModal(fac, () => render(container));
      });
    });

    container.querySelectorAll('.btn-hist, .btn-cliente-hist').forEach((btn) => {
      btn.addEventListener('click', () => {
        openClienteHistorialModal(btn.dataset.ruc, btn.dataset.cliente);
      });
    });
  }

  global.CobraCartera = {
    ESTADOS,
    getSemaforoInfo,
    getSelectedIds: () => [...uiState.selectedIds],
    cambiarEstadoFacturas
  };

  global.CobraApp.registerView('cartera', { render });
})(window);
