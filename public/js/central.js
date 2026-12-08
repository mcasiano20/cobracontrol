(function (global) {
  const {
    separarNombreRuc10,
    formatearMoneda,
    formatearFechaAAAAMMDD,
    escapeHtml
  } = global.CobraValidators;

  const EQUIFAX_HEADERS = [
    'CODIGO ENTIDAD (*)',
    'TIPO DOCUMENTO DE IDENTIDAD (*)',
    'NUMERO DOCUMENTO DE IDENTIDAD (*)',
    'TIPO DE PERSONA (*)',
    'TIPO DE DEUDOR (*)',
    'APELLIDO PATERNO / RAZON SOCIAL (*)',
    'APELLIDO MATERNO',
    'NOMBRES (*)',
    'DIRECCION (*)',
    'CELULAR',
    'EMAIL',
    'CODIGO DE UBIGEO (INEI)',
    'DISTRITO (*)',
    'PROVINCIA (*)',
    'DEPARTAMENTO (*)',
    'DOCUMENTO MOROSO',
    'FECHA VENCIMIENTO (*)',
    'TIPO DOCUMENTO DE CREDITO (*)',
    'TIPO DE MONEDA (*)',
    'MONTO (*)',
    'CONDICION DE LA DEUDA (*)',
    'TIPO DOCUMENTO DE IDENTIDAD DEUDOR DIRECTO',
    'NUMERO DOCUMENTO DE IDENTIDAD DEUDOR DIRECTO',
    'TIPO DE PERSONA DEUDOR DIRECTO',
    'NOMBRE DEL DEUDOR DIRECTO',
    ' TIPO DE MOVIMIENTO (*)  \n1 = Adición 3 = Eliminar ',
    ' PUBLICAR \nS = SI  N = NO ',
    'MOTIVO DE ELIMINACION',
    'SEGMENTO UNO',
    'SEGMENTO DOS',
    'RESULTADO CARGA MASIVA'
  ];

  const NUMERIC_COL_INDICES = new Set([1, 3, 4, 18, 19, 25]);

  const uiState = {
    mode: 'never' // 'never' | 'last_load' | 'selected'
  };

  function selectTargetFacturas(facturas, cargas) {
    const activas = facturas.filter((f) => Number(f.saldo) > 0 && f.estado !== 'BAJA');

    if (uiState.mode === 'selected') {
      const selected = new Set(global.CobraCartera.getSelectedIds());
      return facturas.filter(
        (f) =>
          selected.has(f.id) &&
          ((Number(f.saldo) > 0 && f.estado !== 'BAJA') ||
            (f.estado === 'BAJA' && (f.exportadoCentralAt || Number(f.montoReportado) > 0)))
      );
    }

    if (uiState.mode === 'last_load') {
      const sortedCargas = [...cargas].sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
      const last = sortedCargas[0];
      if (!last) return [];
      return activas.filter((f) => f.cargaId === last.id || f.ultimaCargaId === last.id);
    }

    return activas.filter((f) => !f.exportadoCentralAt);
  }

  function resolveUbigeoCode(f, rucInfo, distrito, provincia, departamento) {
    const direct = String(f.ubigeo || (rucInfo && rucInfo.ubigeo) || '').trim();
    if (/^\d{5,6}$/.test(direct)) {
      return direct.padStart(6, '0');
    }
    if (global.CobraUbigeos && typeof global.CobraUbigeos.buscarPorNombres === 'function') {
      const match = global.CobraUbigeos.buscarPorNombres(distrito, provincia, departamento);
      if (match && match.ubigeo) return match.ubigeo;
    }
    return '';
  }

  function buildRowData(f, rucMap, config) {
    const rucInfo = rucMap.get(f.ruc);
    const docNum = String(f.ruc || '').trim();
    const isDni = /^\d{8}$/.test(docNum);
    const isNatural = isDni || !docNum.startsWith('20');
    const tipoDoc = isDni ? 1 : 6;
    const tipoPersona = isNatural ? 1 : 2;

    const rawNombre = String(f.cliente || (rucInfo && rucInfo.razonSocial) || '').trim();
    const split = isNatural ? separarNombreRuc10(rawNombre) : null;

    const apPaternoORazon = isNatural ? split.apellidoPaterno : rawNombre;
    const apMaterno = isNatural ? split.apellidoMaterno : '';
    const nombres = isNatural ? split.nombres : '';

    const direccion = String(f.direccion || (rucInfo && rucInfo.direccion) || '').trim();
    const distrito = String(f.distrito || (rucInfo && rucInfo.distrito) || '').trim();
    const provincia = String(f.provincia || (rucInfo && rucInfo.provincia) || '').trim();
    const departamento = String(f.departamento || (rucInfo && rucInfo.departamento) || '').trim();
    const celular = String(f.celular || '').trim();
    const email = String(f.email || '').trim();
    const ubigeo = resolveUbigeoCode(f, rucInfo, distrito, provincia, departamento);

    const isEliminacion = f.estado === 'BAJA';
    const montoVal = isEliminacion
      ? Math.round((Number(f.montoReportado || f.montoOriginal || f.saldo) || 0) * 100) / 100
      : Math.round((Number(f.saldo) || 0) * 100) / 100;

    const codigoEntidad = String(config.codigoEntidad || '002396').trim();
    const fechaVenc = formatearFechaAAAAMMDD(f.fechaVencimiento);

    const observaciones = [];
    let hasSunatAlert = false;
    if (rucInfo && global.CobraRuc && global.CobraRuc.esAlertaRuc(rucInfo)) {
      hasSunatAlert = true;
      observaciones.push(`SUNAT ALERTA: ${rucInfo.estado} / ${rucInfo.condicion}`);
    } else if (rucInfo && (rucInfo.pendiente || rucInfo.fuente === 'Pendiente')) {
      observaciones.push('SUNAT pendiente de validar');
    }

    const faltantes = [];
    if (!direccion) faltantes.push('Dirección');
    if (!distrito) faltantes.push('Distrito');
    if (!provincia) faltantes.push('Provincia');
    if (!departamento) faltantes.push('Departamento');
    if (faltantes.length > 0) {
      observaciones.push(`Falta: ${faltantes.join(', ')}`);
    }
    if (!fechaVenc) {
      observaciones.push('Sin fecha de vencimiento');
    }

    const rowValues = [
      codigoEntidad, // A: CODIGO ENTIDAD (*)
      tipoDoc, // B: TIPO DOCUMENTO DE IDENTIDAD (*)
      docNum, // C: NUMERO DOCUMENTO DE IDENTIDAD (*)
      tipoPersona, // D: TIPO DE PERSONA (*)
      1, // E: TIPO DE DEUDOR (*)
      apPaternoORazon, // F: APELLIDO PATERNO / RAZON SOCIAL (*)
      apMaterno, // G: APELLIDO MATERNO
      nombres, // H: NOMBRES (*)
      direccion, // I: DIRECCION (*)
      celular, // J: CELULAR
      email, // K: EMAIL
      ubigeo, // L: CODIGO DE UBIGEO (INEI)
      distrito, // M: DISTRITO (*)
      provincia, // N: PROVINCIA (*)
      departamento, // O: DEPARTAMENTO (*)
      String(f.comprobante || '').trim(), // P: DOCUMENTO MOROSO
      fechaVenc, // Q: FECHA VENCIMIENTO (*) AAAAMMDD texto
      'FA', // R: TIPO DOCUMENTO DE CREDITO (*)
      1, // S: TIPO DE MONEDA (*)
      montoVal, // T: MONTO (*)
      'M', // U: CONDICION DE LA DEUDA (*)
      '', // V
      '', // W
      '', // X
      '', // Y
      isEliminacion ? 3 : 1, // Z: TIPO DE MOVIMIENTO
      'N', // AA: PUBLICAR
      isEliminacion ? 'PAGO' : '', // AB: MOTIVO DE ELIMINACION
      '', // AC: SEGMENTO UNO
      '', // AD: SEGMENTO DOS
      '' // AE: RESULTADO CARGA MASIVA
    ];

    return {
      factura: f,
      rucInfo,
      hasSunatAlert,
      missingMandatory: faltantes,
      observaciones,
      rowValues,
      preview: {
        codigoEntidad,
        tipoDoc,
        ruc: docNum,
        tipoPersona,
        apPaternoORazon,
        apMaterno,
        nombres,
        direccion,
        celular,
        ubigeo,
        distrito,
        provincia,
        departamento,
        comprobante: String(f.comprobante || '').trim(),
        fechaVenc,
        monto: montoVal,
        movimiento: isEliminacion ? 3 : 1
      }
    };
  }

  function buildEquifaxWorkbook(preparedItems) {
    if (!global.XLSX) {
      throw new Error('La librería SheetJS aún está cargando.');
    }

    const aoa = [EQUIFAX_HEADERS, ...preparedItems.map((p) => p.rowValues)];
    const ws = global.XLSX.utils.aoa_to_sheet(aoa);

    // Forzar tipos exactos por celda (texto t:"s" con z:"@" en todas las columnas de texto)
    for (let r = 1; r <= preparedItems.length; r += 1) {
      const row = preparedItems[r - 1].rowValues;
      for (let c = 0; c < EQUIFAX_HEADERS.length; c += 1) {
        const addr = global.XLSX.utils.encode_cell({ r, c });
        const val = row[c];
        if (NUMERIC_COL_INDICES.has(c)) {
          ws[addr] = {
            t: 'n',
            v: Number(val) || 0,
            ...(c === 19 ? { z: '#,##0.00' } : {})
          };
        } else {
          ws[addr] = {
            t: 's',
            v: String(val ?? ''),
            z: '@'
          };
        }
      }
    }

    ws['!cols'] = EQUIFAX_HEADERS.map((h, idx) => ({
      wch: idx === 5 || idx === 8 ? 34 : idx === 25 || idx === 26 ? 26 : Math.max(14, Math.min(26, h.length + 2))
    }));

    const wb = global.XLSX.utils.book_new();
    global.XLSX.utils.book_append_sheet(wb, ws, 'Datos');
    return { wb, ws };
  }

  function openEquifaxWarningsModal({ prepared, onConfirm, onGoComplete }) {
    const missingRows = prepared.filter((p) => p.missingMandatory.length > 0);
    const alertRows = prepared.filter((p) => p.hasSunatAlert);
    if (missingRows.length === 0 && alertRows.length === 0) {
      onConfirm();
      return;
    }

    const missingHtml =
      missingRows.length > 0
        ? `<div class="alert alert-warning" style="margin-bottom:12px;">
             <strong>Datos obligatorios faltantes (${missingRows.length} doc.):</strong>
             <ul style="margin:6px 0 0 18px;padding:0;max-height:140px;overflow-y:auto;">
               ${missingRows
                 .slice(0, 30)
                 .map(
                   (m) =>
                     `<li><strong>${escapeHtml(m.factura.cliente)}</strong> (${escapeHtml(m.factura.ruc)} · ${escapeHtml(m.factura.comprobante)}): falta ${escapeHtml(m.missingMandatory.join(', '))}</li>`
                 )
                 .join('')}
               ${missingRows.length > 30 ? `<li>...y ${missingRows.length - 30} más.</li>` : ''}
             </ul>
           </div>`
        : '';

    const alertHtml =
      alertRows.length > 0
        ? `<div class="alert alert-danger" style="margin-bottom:12px;">
             <strong>⚠ Alertas SUNAT (${alertRows.length} doc.):</strong>
             <ul style="margin:6px 0 0 18px;padding:0;max-height:140px;overflow-y:auto;">
               ${alertRows
                 .slice(0, 30)
                 .map(
                   (a) =>
                     `<li><strong>${escapeHtml(a.factura.cliente)}</strong> (${escapeHtml(a.factura.ruc)} · ${escapeHtml(a.factura.comprobante)}): ${escapeHtml(a.rucInfo.estado)} / ${escapeHtml(a.rucInfo.condicion)}</li>`
                 )
                 .join('')}
               ${alertRows.length > 30 ? `<li>...y ${alertRows.length - 30} más.</li>` : ''}
             </ul>
           </div>`
        : '';

    global.CobraApp.openModal({
      title: 'Revisar observaciones antes de descargar Equifax',
      bodyHtml: `
        <p style="margin-top:0;color:var(--text-muted);">
          Se detectaron observaciones en los documentos a exportar. Puedes volver para completarlos o continuar con la descarga.
        </p>
        ${missingHtml}
        ${alertHtml}
      `,
      footerHtml: `
        <button type="button" class="btn btn-outline" id="btn-eq-back">Volver a completar</button>
        <button type="button" class="btn btn-primary" id="btn-eq-proceed">Descargar de todas formas</button>
      `,
      onMount: (root) => {
        root.querySelector('#btn-eq-back').addEventListener('click', () => {
          global.CobraApp.closeModal();
          if (typeof onGoComplete === 'function') onGoComplete();
        });
        root.querySelector('#btn-eq-proceed').addEventListener('click', async () => {
          global.CobraApp.closeModal();
          await onConfirm();
        });
      }
    });
  }

  async function exportarFacturasEquifax(facturasInput, { fileNamePrefix = 'Equifax_Carga' } = {}) {
    const [rucs, config] = await Promise.all([
      global.CobraDB.getAll('clientes_ruc'),
      global.CobraDB.getConfig()
    ]);
    const rucMap = new Map(rucs.map((r) => [r.ruc, r]));
    const prepared = facturasInput.map((f) => buildRowData(f, rucMap, config));

    const { wb } = buildEquifaxWorkbook(prepared);
    const fileName = `${fileNamePrefix}_${new Date().toISOString().slice(0, 10)}.xlsx`;
    global.XLSX.writeFile(wb, fileName);

    const user = global.CobraApp.getUser();
    const nowIso = new Date().toISOString();
    const totalMonto = prepared.reduce((acc, p) => acc + p.preview.monto, 0);

    const updatedFacturas = prepared.map(({ factura }) => ({
      ...factura,
      montoReportado: factura.montoReportado || factura.saldo,
      exportadoCentralAt: nowIso,
      updatedAt: nowIso,
      historial: [
        ...(factura.historial || []),
        {
          fecha: nowIso,
          tipo: 'CENTRAL_RIESGO',
          detalle: `Exportado a Equifax (${fileName}) por ${formatearMoneda(factura.saldo)}`,
          usuario: user?.username || 'sistema'
        }
      ]
    }));

    await global.CobraDB.putMany('facturas', updatedFacturas);
    await global.CobraDB.logAudit({
      usuario: user?.username,
      rol: user?.role,
      modulo: 'Central de Riesgo / Equifax',
      accion: 'Exportar Excel Equifax',
      detalle: `${fileName}: ${updatedFacturas.length} documento(s), total ${formatearMoneda(totalMonto)}`
    });

    return { fileName, count: updatedFacturas.length, totalMonto };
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
    const sunatAlerts = prepared.filter((p) => p.hasSunatAlert);
    const totalMonto = prepared.reduce((acc, p) => acc + p.preview.monto, 0);
    const editable = global.CobraApp.canEdit();

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Exportar a Equifax / Central de Riesgo (Formato Oficial 31 columnas · Hoja "Datos")</h3>
          ${
            editable
              ? `<div style="display:flex;gap:8px;flex-wrap:wrap;">
                   <button type="button" class="btn btn-outline btn-sm" id="btn-central-check-rucs" ${prepared.length === 0 ? 'disabled' : ''}>
                     Verificar RUCs en SUNAT
                   </button>
                   <button type="button" class="btn btn-primary btn-sm" id="btn-central-export" ${prepared.length === 0 ? 'disabled' : ''}>
                     Descargar Excel Equifax (${prepared.length})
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
        <div id="central-sunat-progress" class="progress-wrap hidden"></div>
      </div>

      ${
        sunatAlerts.length > 0
          ? `<div class="alert alert-danger">
               <strong>⚠ ALERTA ANTES DE EXPORTAR A EQUIFAX:</strong>
               Hay <strong>${sunatAlerts.length}</strong> comprobante(s) cuyo RUC en SUNAT no figura como <strong>ACTIVO</strong> y <strong>HABIDO</strong>.
             </div>`
          : ''
      }

      ${
        withObs.length > 0
          ? `<div class="card">
               <div class="card-header">
                 <h3 class="card-title" style="color:var(--warning);">Observaciones previas (${withObs.length})</h3>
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
                       <tr ${item.hasSunatAlert ? 'style="background:#fef2f2;"' : ''}>
                         <td>${escapeHtml(item.factura.ruc)}</td>
                         <td>${escapeHtml(item.factura.cliente)}</td>
                         <td>${escapeHtml(item.factura.comprobante)}</td>
                         <td style="color:${item.hasSunatAlert ? 'var(--danger)' : '#92400e'};font-weight:600;">${escapeHtml(item.observaciones.join(' · '))}</td>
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
          <h3 class="card-title">Vista previa Equifax (Hoja "Datos", 31 columnas)</h3>
        </div>
        ${
          prepared.length === 0
            ? '<p style="color:var(--text-light);">No hay documentos pendientes según el filtro elegido.</p>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>A Entidad</th>
                      <th>B TipDoc</th>
                      <th>C NroDoc</th>
                      <th>D Pers.</th>
                      <th>F Ap.Paterno / Razón Social</th>
                      <th>G Ap.Materno</th>
                      <th>H Nombres</th>
                      <th>I Dirección</th>
                      <th>J Celular</th>
                      <th>L Ubigeo</th>
                      <th>M Distrito</th>
                      <th>N Provincia</th>
                      <th>O Departamento</th>
                      <th>P Comprobante</th>
                      <th>Q F. Venc.</th>
                      <th class="num">T Monto</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${prepared
                      .map(({ preview: p, hasSunatAlert }) => `
                        <tr ${hasSunatAlert ? 'style="background:#fef2f2;"' : ''}>
                          <td>${escapeHtml(p.codigoEntidad)}</td>
                          <td>${p.tipoDoc}</td>
                          <td>${escapeHtml(p.ruc)}</td>
                          <td>${p.tipoPersona}</td>
                          <td>${escapeHtml(p.apPaternoORazon)}</td>
                          <td>${escapeHtml(p.apMaterno || '-')}</td>
                          <td>${escapeHtml(p.nombres || '-')}</td>
                          <td>${escapeHtml(p.direccion || '-')}</td>
                          <td>${escapeHtml(p.celular || '-')}</td>
                          <td>${escapeHtml(p.ubigeo || '-')}</td>
                          <td>${escapeHtml(p.distrito || '-')}</td>
                          <td>${escapeHtml(p.provincia || '-')}</td>
                          <td>${escapeHtml(p.departamento || '-')}</td>
                          <td>${escapeHtml(p.comprobante)}</td>
                          <td>${escapeHtml(p.fechaVenc)}</td>
                          <td class="num">${formatearMoneda(p.monto)}</td>
                        </tr>`)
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

    const btnCheckRucs = container.querySelector('#btn-central-check-rucs');
    if (btnCheckRucs) {
      btnCheckRucs.addEventListener('click', async () => {
        const missingRucs = [
          ...new Set(
            prepared
              .filter((p) => !p.rucInfo || p.rucInfo.pendiente || p.rucInfo.fuente === 'Pendiente')
              .map((p) => p.factura.ruc)
          )
        ];
        if (!missingRucs.length) {
          global.CobraApp.toast('Todos los RUCs de esta lista ya fueron consultados.', 'info');
          return;
        }
        btnCheckRucs.disabled = true;
        const prog = container.querySelector('#central-sunat-progress');
        const res = await global.CobraRuc.consultarLoteEnLinea(missingRucs, {
          forceRefresh: true,
          onProgress: ({ done, total }) => {
            prog.classList.remove('hidden');
            const pct = total ? Math.round((done / total) * 100) : 100;
            prog.innerHTML = `
              <div class="progress-label"><span>Consultando SUNAT en línea: ${done} de ${total}</span><span>${pct}%</span></div>
              <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
            `;
          }
        });
        global.CobraApp.toast(
          `SUNAT verificado: ${res.okCount} validado(s), ${res.pendingCount} pendiente(s).`,
          res.pendingCount ? 'warning' : 'success'
        );
        render(container);
      });
    }

    const btnExport = container.querySelector('#btn-central-export');
    if (btnExport) {
      btnExport.addEventListener('click', () => {
        if (!prepared.length) return;
        openEquifaxWarningsModal({
          prepared,
          onGoComplete: () => global.CobraApp.navigate('importar'),
          onConfirm: async () => {
            try {
              const out = await exportarFacturasEquifax(targets);
              global.CobraApp.toast(
                `Excel Equifax descargado (${out.count} doc(s) marcados como exportados).`,
                'success'
              );
              render(container);
            } catch (err) {
              global.CobraApp.toast(err.message || 'No se pudo exportar el Excel.', 'error');
            }
          }
        });
      });
    }
  }

  global.CobraCentral = {
    EQUIFAX_HEADERS,
    buildRowData,
    buildEquifaxWorkbook,
    openEquifaxWarningsModal,
    exportarFacturasEquifax
  };

  global.CobraApp.registerView('central', { render });
})(window);
