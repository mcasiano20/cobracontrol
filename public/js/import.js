(function (global) {
  const {
    validarRuc,
    parseFechaFlexible,
    parseMonto,
    normalizarEncabezado,
    formatearMoneda,
    formatearFechaLatam,
    formatearFechaHora,
    escapeHtml
  } = global.CobraValidators;

  const HEADER_ALIASES = {
    ruc: ['ruc', 'numruc', 'numeroruc', 'rucdni', 'nrodocumento', 'ruccodigo'],
    cliente: ['cliente', 'razonsocial', 'nombre', 'nombrecliente', 'deudor', 'nombresyapellidos'],
    comprobante: ['comprobante', 'nrocomprobante', 'numerocomprobante', 'factura', 'doc', 'numdoc', 'seriecorrelativo', 'documento'],
    fechaEmision: ['femision', 'fechaemision', 'emision', 'fecemision', 'fechadeemision'],
    fechaVencimiento: ['fvencimiento', 'fechavencimiento', 'vencimiento', 'fecvencimiento', 'fechadevencimiento', 'fvcto'],
    saldo: ['saldoporcobrar', 'saldopendiente', 'saldoactual', 'saldo', 'monto', 'importe', 'deuda'],
    importeTotal: ['importetotal', 'montototal', 'totalfactura', 'total'],
    vendedor: ['vendedor', 'asesor', 'ejecutivo', 'codvendedor'],
    zona: ['zona', 'ruta', 'sector'],
    celular: ['celular', 'telefono', 'movil', 'whatsapp', 'fono'],
    direccion: ['direccion', 'domicilio', 'direccionfiscal'],
    distrito: ['distrito'],
    provincia: ['provincia'],
    departamento: ['departamento']
  };

  let pendingImport = null;

  function mapHeaderColumns(rowCells) {
    const mapping = {};
    rowCells.forEach((cell, index) => {
      const norm = normalizarEncabezado(cell);
      if (!norm) return;
      for (const [field, aliases] of Object.entries(HEADER_ALIASES)) {
        if (mapping[field] !== undefined) continue;
        if (aliases.includes(norm)) {
          mapping[field] = index;
        }
      }
    });
    return mapping;
  }

  function findHeaderRow(rows) {
    const limit = Math.min(rows.length, 6);
    for (let i = 0; i < limit; i += 1) {
      const map = mapHeaderColumns(rows[i] || []);
      const score = ['ruc', 'cliente', 'comprobante', 'saldo', 'fechaVencimiento'].filter(
        (k) => map[k] !== undefined
      ).length;
      if (score >= 3) {
        return { headerIndex: i, map };
      }
    }
    return null;
  }

  function isRowEmpty(row) {
    return !row || row.every((cell) => cell === null || cell === undefined || String(cell).trim() === '');
  }

  async function validateWorkbook(file) {
    if (!global.XLSX) {
      throw new Error('La librería SheetJS aún está cargando. Intenta en unos segundos.');
    }

    const buffer = await file.arrayBuffer();
    const workbook = global.XLSX.read(buffer, { type: 'array', cellDates: false });

    const existingFacturas = await global.CobraDB.getAll('facturas');
    const existingByComp = new Map(
      existingFacturas.map((f) => [String(f.comprobante).trim().toUpperCase(), f])
    );

    const seenInFile = new Set();
    const validRows = [];
    const errorRows = [];
    const sheetStats = [];

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = global.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      const headerInfo = findHeaderRow(rows);

      if (!headerInfo) {
        sheetStats.push({ sheetName, read: 0, ignored: true });
        continue;
      }

      const { headerIndex, map } = headerInfo;
      let readCount = 0;

      for (let r = headerIndex + 1; r < rows.length; r += 1) {
        const row = rows[r];
        if (isRowEmpty(row)) continue;
        readCount += 1;

        const getVal = (field) =>
          map[field] !== undefined && row[map[field]] !== undefined
            ? row[map[field]]
            : '';

        const rawRuc = String(getVal('ruc')).trim();
        const rawCliente = String(getVal('cliente')).trim();
        const rawComp = String(getVal('comprobante')).trim();
        const rawEmision = getVal('fechaEmision');
        const rawVenc = getVal('fechaVencimiento');
        const rawSaldo = getVal('saldo');
        const rawImporteTotal = getVal('importeTotal');
        const rawVendedor = String(getVal('vendedor')).trim();
        const rawZona = String(getVal('zona')).trim();
        const rawCelular = String(getVal('celular')).trim();
        const rawDireccion = String(getVal('direccion')).trim();
        const rawDistrito = String(getVal('distrito')).trim();
        const rawProvincia = String(getVal('provincia')).trim();
        const rawDepartamento = String(getVal('departamento')).trim();

        const reasons = [];

        const rucCheck = validarRuc(rawRuc);
        if (!rucCheck.valid) {
          reasons.push(rucCheck.error);
        }

        if (!rawCliente) {
          reasons.push('Sin nombre/razón social de cliente');
        }

        const compKey = rawComp.toUpperCase();
        if (!rawComp) {
          reasons.push('Sin número de comprobante');
        } else if (seenInFile.has(compKey)) {
          reasons.push(`Comprobante duplicado en el archivo (${rawComp})`);
        }

        const montoCheck = parseMonto(rawSaldo);
        if (!montoCheck.valid) {
          reasons.push(montoCheck.error);
        }

        const vencCheck = parseFechaFlexible(rawVenc);
        if (!vencCheck.valid) {
          reasons.push(`F. Vencimiento inválida (${vencCheck.error})`);
        }

        let emisionIso = '';
        if (rawEmision !== '' && rawEmision !== null && rawEmision !== undefined) {
          const emisionCheck = parseFechaFlexible(rawEmision);
          if (!emisionCheck.valid) {
            reasons.push(`F. Emisión inválida (${emisionCheck.error})`);
          } else {
            emisionIso = emisionCheck.iso;
          }
        }

        if (rawComp) {
          seenInFile.add(compKey);
        }

        if (reasons.length > 0) {
          errorRows.push({
            hoja: sheetName,
            fila: r + 1,
            ruc: rawRuc,
            cliente: rawCliente,
            comprobante: rawComp,
            saldo: rawSaldo,
            motivos: reasons.join('; ')
          });
        } else {
          const existing = existingByComp.get(compKey);
          const totalCheck = parseMonto(rawImporteTotal);
          const montoOriginal = totalCheck.valid && totalCheck.value >= montoCheck.value
            ? totalCheck.value
            : montoCheck.value;
          validRows.push({
            hoja: sheetName,
            fila: r + 1,
            isUpdate: Boolean(existing),
            existingId: existing ? existing.id : null,
            ruc: rucCheck.value,
            cliente: rawCliente,
            comprobante: rawComp,
            fechaEmision: emisionIso,
            fechaVencimiento: vencCheck.iso,
            montoOriginal,
            saldo: montoCheck.value,
            vendedor: rawVendedor || 'Sin asignar',
            zona: rawZona || '-',
            celular: rawCelular,
            direccion: rawDireccion,
            distrito: rawDistrito,
            provincia: rawProvincia,
            departamento: rawDepartamento
          });
        }
      }

      sheetStats.push({ sheetName, read: readCount, ignored: false });
    }

    return {
      fileName: file.name,
      sheetStats,
      validRows,
      errorRows
    };
  }

  async function commitValidImport(report) {
    const user = global.CobraApp.getUser();
    const cargaId = global.CobraDB.newId('carga');
    const nowIso = new Date().toISOString();

    const existingFacturas = await global.CobraDB.getAll('facturas');
    const byId = new Map(existingFacturas.map((f) => [f.id, f]));

    let nuevos = 0;
    let actualizados = 0;
    const toSave = [];

    for (const item of report.validRows) {
      if (item.isUpdate && item.existingId && byId.has(item.existingId)) {
        const prev = byId.get(item.existingId);
        const updated = {
          ...prev,
          cliente: item.cliente,
          fechaEmision: item.fechaEmision || prev.fechaEmision,
          fechaVencimiento: item.fechaVencimiento,
          saldo: prev.estado === 'BAJA' ? prev.saldo : item.saldo,
          vendedor: item.vendedor,
          zona: item.zona,
          celular: item.celular || prev.celular,
          direccion: item.direccion || prev.direccion || '',
          distrito: item.distrito || prev.distrito || '',
          provincia: item.provincia || prev.provincia || '',
          departamento: item.departamento || prev.departamento || '',
          ultimaCargaId: cargaId,
          updatedAt: nowIso,
          historial: [
            ...(prev.historial || []),
            {
              fecha: nowIso,
              tipo: 'CARGA',
              detalle: `Actualizado desde "${report.fileName}" (Saldo archivo: ${formatearMoneda(item.saldo)})`,
              usuario: user?.username || 'sistema'
            }
          ]
        };
        toSave.push(updated);
        actualizados += 1;
      } else {
        const nuevaFactura = {
          id: global.CobraDB.newId('fac'),
          cargaId,
          ruc: item.ruc,
          cliente: item.cliente,
          comprobante: item.comprobante,
          fechaEmision: item.fechaEmision,
          fechaVencimiento: item.fechaVencimiento,
          montoOriginal: item.montoOriginal || item.saldo,
          montoPagado: Math.max(0, Math.round(((item.montoOriginal || item.saldo) - item.saldo) * 100) / 100),
          montoReportado: 0,
          saldo: item.saldo,
          vendedor: item.vendedor,
          zona: item.zona,
          celular: item.celular,
          direccion: item.direccion || '',
          distrito: item.distrito || '',
          provincia: item.provincia || '',
          departamento: item.departamento || '',
          estado: 'PREVENTIVO',
          avisoAt: null,
          plazoHoras: null,
          plazoVenceAt: null,
          exportadoCentralAt: null,
          createdAt: nowIso,
          updatedAt: nowIso,
          historial: [
            {
              fecha: nowIso,
              tipo: 'INGRESO',
              detalle: `Ingresado por carga "${report.fileName}" con estado PREVENTIVO`,
              usuario: user?.username || 'sistema'
            }
          ]
        };
        toSave.push(nuevaFactura);
        nuevos += 1;
      }
    }

    await global.CobraDB.putMany('facturas', toSave);

    const cargaRecord = {
      id: cargaId,
      fecha: nowIso,
      archivo: report.fileName,
      usuario: user?.username || 'sistema',
      nuevos,
      actualizados,
      errores: report.errorRows.length
    };
    await global.CobraDB.put('cargas', cargaRecord);

    await global.CobraDB.logAudit({
      usuario: user?.username,
      rol: user?.role,
      modulo: 'Carga Excel',
      accion: 'Importar archivo',
      detalle: `${report.fileName}: ${nuevos} nuevos, ${actualizados} actualizados, ${report.errorRows.length} errores omitidos`
    });

    return cargaRecord;
  }

  function renderValidationReport(report) {
    const newCount = report.validRows.filter((r) => !r.isUpdate).length;
    const updCount = report.validRows.filter((r) => r.isUpdate).length;

    return `
      <div class="card" id="import-report-card">
        <div class="card-header">
          <h3 class="card-title">Reporte de validación — ${escapeHtml(report.fileName)}</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            <button type="button" class="btn btn-outline btn-sm" id="btn-cancel-import">Cancelar</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-import" ${report.validRows.length === 0 ? 'disabled' : ''}>
              Confirmar y guardar ${report.validRows.length} válida(s)
            </button>
          </div>
        </div>

        <div class="kpi-grid">
          <div class="kpi-card">
            <div class="kpi-label">Filas Válidas</div>
            <div class="kpi-value" style="color:var(--success);">${report.validRows.length}</div>
            <div class="kpi-sub">${newCount} nuevas · ${updCount} por actualizar</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Filas con Error</div>
            <div class="kpi-value" style="color:var(--danger);">${report.errorRows.length}</div>
            <div class="kpi-sub">No se guardarán</div>
          </div>
          <div class="kpi-card">
            <div class="kpi-label">Hojas Procesadas</div>
            <div class="kpi-value">${report.sheetStats.filter((s) => !s.ignored).length}</div>
            <div class="kpi-sub">${report.sheetStats.map((s) => `${s.sheetName} (${s.ignored ? 'sin columnas' : s.read})`).join(', ')}</div>
          </div>
        </div>

        ${
          report.errorRows.length > 0
            ? `<h4 style="margin:12px 0 8px;color:var(--danger);">Detalle de filas con error (${report.errorRows.length})</h4>
               <div class="table-wrap" style="max-height:260px;overflow-y:auto;margin-bottom:14px;">
                 <table>
                   <thead>
                     <tr>
                       <th>Hoja / Fila</th>
                       <th>RUC</th>
                       <th>Cliente</th>
                       <th>Comprobante</th>
                       <th>Saldo</th>
                       <th>Motivo del error</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${report.errorRows
                       .map(
                         (e) => `
                       <tr>
                         <td>${escapeHtml(e.hoja)} #${e.fila}</td>
                         <td>${escapeHtml(e.ruc || '-')}</td>
                         <td>${escapeHtml(e.cliente || '-')}</td>
                         <td>${escapeHtml(e.comprobante || '-')}</td>
                         <td>${escapeHtml(String(e.saldo ?? '-'))}</td>
                         <td style="color:var(--danger);font-weight:600;">${escapeHtml(e.motivos)}</td>
                       </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
            : '<div class="alert alert-success">No se detectaron errores en el archivo.</div>'
        }

        ${
          report.validRows.length > 0
            ? `<h4 style="margin:12px 0 8px;">Vista previa de filas válidas (${report.validRows.length})</h4>
               <div class="table-wrap" style="max-height:260px;overflow-y:auto;">
                 <table>
                   <thead>
                     <tr>
                       <th>Acción</th>
                       <th>RUC</th>
                       <th>Cliente</th>
                       <th>Comprobante</th>
                       <th>F. Vencimiento</th>
                       <th class="num">Saldo</th>
                       <th>Vendedor</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${report.validRows
                       .slice(0, 100)
                       .map(
                         (v) => `
                       <tr>
                         <td><span class="badge ${v.isUpdate ? 'badge-preaviso' : 'badge-baja'}">${v.isUpdate ? 'Actualiza' : 'Nuevo'}</span></td>
                         <td>${escapeHtml(v.ruc)}</td>
                         <td>${escapeHtml(v.cliente)}</td>
                         <td>${escapeHtml(v.comprobante)}</td>
                         <td>${escapeHtml(formatearFechaLatam(v.fechaVencimiento))}</td>
                         <td class="num">${escapeHtml(formatearMoneda(v.saldo))}</td>
                         <td>${escapeHtml(v.vendedor)}</td>
                       </tr>`
                       )
                       .join('')}
                   </tbody>
                 </table>
               </div>`
            : ''
        }
      </div>
    `;
  }

  function openManualInvoiceModal(onSaved) {
    global.CobraApp.openModal({
      title: 'Agregar factura a mano',
      bodyHtml: `
        <form id="manual-invoice-form">
          <div class="grid-2">
            <div class="form-group">
              <label for="man-ruc">RUC (11 dígitos) *</label>
              <div class="password-wrap">
                <input type="text" id="man-ruc" maxlength="11" placeholder="20100070970" required />
                <button type="button" class="btn-icon" id="man-lookup-ruc">SUNAT</button>
              </div>
            </div>
            <div class="form-group">
              <label for="man-comp">Comprobante *</label>
              <input type="text" id="man-comp" placeholder="F001-0001234" required />
            </div>
          </div>
          <div class="form-group">
            <label for="man-cliente">Cliente / Razón Social *</label>
            <input type="text" id="man-cliente" placeholder="Nombre o razón social" required />
          </div>
          <div class="grid-3">
            <div class="form-group">
              <label for="man-emision">F. Emisión</label>
              <input type="date" id="man-emision" />
            </div>
            <div class="form-group">
              <label for="man-venc">F. Vencimiento *</label>
              <input type="date" id="man-venc" required />
            </div>
            <div class="form-group">
              <label for="man-saldo">Saldo (S/) *</label>
              <input type="number" id="man-saldo" step="0.01" min="0.01" placeholder="0.00" required />
            </div>
          </div>
          <div class="grid-3">
            <div class="form-group">
              <label for="man-vendedor">Vendedor</label>
              <input type="text" id="man-vendedor" placeholder="Ej. Juan Pérez" />
            </div>
            <div class="form-group">
              <label for="man-zona">Zona</label>
              <input type="text" id="man-zona" placeholder="Ej. Lima Norte" />
            </div>
            <div class="form-group">
              <label for="man-celular">Celular</label>
              <input type="text" id="man-celular" placeholder="987654321" />
            </div>
          </div>
          <div id="man-error" class="alert alert-danger hidden"></div>
        </form>
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline" data-close-modal>Cancelar</button>
        <button type="button" class="btn btn-primary" id="man-save-btn">Guardar factura</button>
      `,
      onMount: (modalRoot) => {
        const errBox = modalRoot.querySelector('#man-error');
        const showError = (msg) => {
          errBox.textContent = msg;
          errBox.classList.remove('hidden');
        };

        modalRoot.querySelector('#man-lookup-ruc').addEventListener('click', async () => {
          const ruc = modalRoot.querySelector('#man-ruc').value.trim();
          const btn = modalRoot.querySelector('#man-lookup-ruc');
          btn.disabled = true;
          btn.textContent = '...';
          try {
            const info = await global.CobraRuc.consultarRuc(ruc);
            if (info.razonSocial) {
              modalRoot.querySelector('#man-cliente').value = info.razonSocial;
            }
            if (global.CobraRuc.esAlertaRuc(info)) {
              global.CobraApp.toast(`Alerta SUNAT: ${info.estado} / ${info.condicion}`, 'warning');
            } else {
              global.CobraApp.toast('Datos RUC completados', 'success');
            }
          } catch (err) {
            showError(err.message);
          } finally {
            btn.disabled = false;
            btn.textContent = 'SUNAT';
          }
        });

        modalRoot.querySelector('#man-save-btn').addEventListener('click', async () => {
          errBox.classList.add('hidden');
          const rucCheck = validarRuc(modalRoot.querySelector('#man-ruc').value);
          if (!rucCheck.valid) return showError(rucCheck.error);

          const comprobante = modalRoot.querySelector('#man-comp').value.trim();
          if (!comprobante) return showError('Ingresa el número de comprobante.');

          const cliente = modalRoot.querySelector('#man-cliente').value.trim();
          if (!cliente) return showError('Ingresa el nombre o razón social del cliente.');

          const fechaVencimiento = modalRoot.querySelector('#man-venc').value;
          if (!fechaVencimiento) return showError('Ingresa la fecha de vencimiento.');

          const montoCheck = parseMonto(modalRoot.querySelector('#man-saldo').value);
          if (!montoCheck.valid) return showError(montoCheck.error);

          const existing = await global.CobraDB.getAll('facturas');
          if (
            existing.some(
              (f) => String(f.comprobante).trim().toUpperCase() === comprobante.toUpperCase()
            )
          ) {
            return showError(`Ya existe el comprobante ${comprobante} en la cartera.`);
          }

          const user = global.CobraApp.getUser();
          const nowIso = new Date().toISOString();
          const cargaId = global.CobraDB.newId('carga');

          const factura = {
            id: global.CobraDB.newId('fac'),
            cargaId,
            ruc: rucCheck.value,
            cliente,
            comprobante,
            fechaEmision: modalRoot.querySelector('#man-emision').value || '',
            fechaVencimiento,
            montoOriginal: montoCheck.value,
            montoPagado: 0,
            montoReportado: 0,
            saldo: montoCheck.value,
            vendedor: modalRoot.querySelector('#man-vendedor').value.trim() || 'Sin asignar',
            zona: modalRoot.querySelector('#man-zona').value.trim() || '-',
            celular: modalRoot.querySelector('#man-celular').value.trim(),
            estado: 'PREVENTIVO',
            avisoAt: null,
            plazoHoras: null,
            plazoVenceAt: null,
            exportadoCentralAt: null,
            createdAt: nowIso,
            updatedAt: nowIso,
            historial: [
              {
                fecha: nowIso,
                tipo: 'INGRESO',
                detalle: 'Registro manual con estado PREVENTIVO',
                usuario: user?.username || 'sistema'
              }
            ]
          };

          await global.CobraDB.put('facturas', factura);
          await global.CobraDB.put('cargas', {
            id: cargaId,
            fecha: nowIso,
            archivo: `Registro manual (${comprobante})`,
            usuario: user?.username || 'sistema',
            nuevos: 1,
            actualizados: 0,
            errores: 0
          });
          await global.CobraDB.logAudit({
            usuario: user?.username,
            rol: user?.role,
            modulo: 'Carga Excel',
            accion: 'Agregar factura manual',
            detalle: `${comprobante} (${rucCheck.value}) por ${formatearMoneda(montoCheck.value)}`
          });

          global.CobraApp.closeModal();
          global.CobraApp.toast('Factura agregada correctamente.', 'success');
          if (typeof onSaved === 'function') onSaved();
        });
      }
    });
  }

  async function render(container) {
    if (!global.CobraApp.canEdit()) {
      container.innerHTML = `
        <div class="alert alert-warning">
          Tu rol (<strong>consulta</strong>) no tiene permisos para cargar archivos o registrar facturas.
        </div>
      `;
      return;
    }

    const cargas = (await global.CobraDB.getAll('cargas')).sort((a, b) =>
      String(b.fecha).localeCompare(String(a.fecha))
    );

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Importar archivo Excel (.xlsx / .csv)</h3>
          <button type="button" class="btn btn-secondary btn-sm" id="btn-manual-invoice">
            + Agregar factura a mano
          </button>
        </div>
        <p style="color:var(--text-muted);margin-top:0;">
          Se leen todas las hojas y se detectan automáticamente columnas por nombre:
          <strong>RUC, Cliente, Comprobante, F. Emisión, F. Vencimiento, Saldo, Vendedor, Zona, Celular</strong>.
        </p>
        <div class="toolbar">
          <input type="file" id="excel-file-input" accept=".xlsx,.xls,.csv" style="max-width:420px;" />
          <button type="button" class="btn btn-primary" id="btn-validate-excel">Analizar y validar</button>
        </div>
        <div id="excel-error-box" class="alert alert-danger hidden"></div>
      </div>

      <div id="excel-report-slot"></div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Historial de cargas (${cargas.length})</h3>
        </div>
        ${
          cargas.length === 0
            ? '<p style="color:var(--text-light);">Todavía no se han registrado cargas.</p>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Archivo / Origen</th>
                      <th>Usuario</th>
                      <th class="num">Nuevos</th>
                      <th class="num">Actualizados</th>
                      <th class="num">Errores</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${cargas
                      .map(
                        (c) => `
                      <tr>
                        <td>${escapeHtml(formatearFechaHora(c.fecha))}</td>
                        <td><strong>${escapeHtml(c.archivo)}</strong></td>
                        <td>${escapeHtml(c.usuario)}</td>
                        <td class="num">${c.nuevos}</td>
                        <td class="num">${c.actualizados}</td>
                        <td class="num">${c.errores || 0}</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    const reportSlot = container.querySelector('#excel-report-slot');
    const errBox = container.querySelector('#excel-error-box');

    const attachReportHandlers = () => {
      const btnCancel = reportSlot.querySelector('#btn-cancel-import');
      const btnConfirm = reportSlot.querySelector('#btn-confirm-import');
      if (btnCancel) {
        btnCancel.addEventListener('click', () => {
          pendingImport = null;
          reportSlot.innerHTML = '';
        });
      }
      if (btnConfirm) {
        btnConfirm.addEventListener('click', async () => {
          if (!pendingImport) return;
          btnConfirm.disabled = true;
          btnConfirm.textContent = 'Guardando...';
          try {
            const saved = await commitValidImport(pendingImport);
            pendingImport = null;
            global.CobraApp.toast(
              `Carga guardada: ${saved.nuevos} nuevos, ${saved.actualizados} actualizados.`,
              'success'
            );
            await global.CobraApp.refreshBackupBadge();
            await render(container);
          } catch (err) {
            errBox.textContent = err.message || 'No se pudo guardar la importación.';
            errBox.classList.remove('hidden');
            btnConfirm.disabled = false;
            btnConfirm.textContent = 'Confirmar y guardar';
          }
        });
      }
    };

    if (pendingImport) {
      reportSlot.innerHTML = renderValidationReport(pendingImport);
      attachReportHandlers();
    }

    container.querySelector('#btn-validate-excel').addEventListener('click', async () => {
      errBox.classList.add('hidden');
      const fileInput = container.querySelector('#excel-file-input');
      const file = fileInput.files && fileInput.files[0];
      if (!file) {
        errBox.textContent = 'Selecciona un archivo .xlsx, .xls o .csv antes de analizar.';
        errBox.classList.remove('hidden');
        return;
      }

      const btn = container.querySelector('#btn-validate-excel');
      btn.disabled = true;
      btn.textContent = 'Validando...';
      try {
        pendingImport = await validateWorkbook(file);
        reportSlot.innerHTML = renderValidationReport(pendingImport);
        attachReportHandlers();
      } catch (err) {
        errBox.textContent = err.message || 'No se pudo leer el archivo.';
        errBox.classList.remove('hidden');
      } finally {
        btn.disabled = false;
        btn.textContent = 'Analizar y validar';
      }
    });

    container.querySelector('#btn-manual-invoice').addEventListener('click', () => {
      openManualInvoiceModal(() => render(container));
    });
  }

  global.CobraImport = {
    validateWorkbook
  };

  global.CobraApp.registerView('importar', { render });
})(window);
