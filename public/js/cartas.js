(function (global) {
  const {
    formatearMoneda,
    formatearFechaLatam,
    formatearFechaHora,
    escapeHtml
  } = global.CobraValidators;

  const uiState = {
    selectedRuc: '',
    fechaLimite: ''
  };

  function defaultDeadlineIso(plazoHoras = 72) {
    const dt = new Date(Date.now() + plazoHoras * 3600 * 1000);
    return dt.toISOString().slice(0, 10);
  }

  function interpolateTemplate(tpl, vars) {
    return String(tpl || '')
      .replace(/\{\{CLIENTE\}\}/g, vars.cliente)
      .replace(/\{\{RUC\}\}/g, vars.ruc)
      .replace(/\{\{MONTO_TOTAL\}\}/g, vars.montoTotal)
      .replace(/\{\{FECHA_LIMITE\}\}/g, vars.fechaLimite)
      .replace(/\{\{COMPROBANTES\}\}/g, vars.comprobantes)
      .replace(/\{\{EMPRESA\}\}/g, vars.empresa)
      .replace(/\{\{CUENTAS\}\}/g, vars.cuentas);
  }

  function buildLetterPageElements(config, clienteInfo, facturas, fechaLimiteIso) {
    const total = facturas.reduce((acc, f) => acc + (Number(f.saldo) || 0), 0);
    const vars = {
      cliente: clienteInfo.cliente,
      ruc: clienteInfo.ruc,
      montoTotal: formatearMoneda(total),
      fechaLimite: formatearFechaLatam(fechaLimiteIso),
      comprobantes: facturas.map((f) => f.comprobante).join(', '),
      empresa: config.nombre,
      cuentas: config.cuentasBancarias
    };

    const introText = interpolateTemplate(config.plantillaCarta, vars);

    const headerHtml = `
      <div style="display:flex;justify-content:space-between;align-items:flex-start;border-bottom:2px solid #0f766e;padding-bottom:14px;margin-bottom:18px;">
        <div style="display:flex;gap:14px;align-items:center;">
          ${
            config.logoDataUrl
              ? `<img src="${config.logoDataUrl}" alt="Logo" style="max-height:60px;max-width:140px;object-fit:contain;" />`
              : ''
          }
          <div>
            <div style="font-size:16px;font-weight:800;color:#0f172a;">${escapeHtml(config.nombre)}</div>
            <div style="font-size:11.5px;color:#475569;">RUC: ${escapeHtml(config.ruc)}</div>
            <div style="font-size:11.5px;color:#475569;">${escapeHtml(config.direccion)}</div>
            <div style="font-size:11.5px;color:#475569;">Tel: ${escapeHtml(config.telefono)} · ${escapeHtml(config.correo)}</div>
          </div>
        </div>
        <div style="text-align:right;font-size:12px;">
          <div style="font-weight:700;color:#0f766e;">CARTA DE AVISO PREVIO</div>
          <div>Fecha: ${escapeHtml(formatearFechaLatam(new Date().toISOString().slice(0, 10)))}</div>
        </div>
      </div>

      <div style="margin-bottom:14px;">
        <div><strong>Señores:</strong> ${escapeHtml(clienteInfo.cliente)}</div>
        <div><strong>RUC:</strong> ${escapeHtml(clienteInfo.ruc)}</div>
        ${clienteInfo.direccion ? `<div><strong>Dirección:</strong> ${escapeHtml(clienteInfo.direccion)}</div>` : ''}
      </div>

      <p style="margin:0 0 14px;text-align:justify;">${escapeHtml(introText)}</p>
    `;

    const footerHtml = `
      <div class="no-break" style="margin-top:16px;border:1px solid #0f766e;background:#f0fdfa;padding:12px;border-radius:6px;">
        <div style="font-weight:700;color:#0f766e;margin-bottom:4px;">FORMAS Y CUENTAS DE PAGO</div>
        <div style="white-space:pre-line;font-size:11.5px;">${escapeHtml(config.cuentasBancarias)}</div>
        <div style="margin-top:6px;font-size:11.5px;"><strong>Fecha límite de regularización:</strong> ${escapeHtml(formatearFechaLatam(fechaLimiteIso))}</div>
      </div>

      <div class="no-break" style="margin-top:26px;font-size:11.5px;">
        Atentamente,<br/><br/>
        <strong>Área de Créditos y Cobranzas</strong><br/>
        ${escapeHtml(config.nombre)}
      </div>

      <div class="no-break" style="margin-top:22px;padding-top:10px;border-top:1px solid #cbd5e1;font-size:9.5px;color:#475569;text-align:justify;">
        <strong>NOTA LEGAL:</strong> ${escapeHtml(config.notaLegal)}
      </div>
    `;

    // Paginar filas de tabla por página para evitar cortes de texto entre páginas
    const FIRST_PAGE_ROWS = 12;
    const NEXT_PAGE_ROWS = 20;
    const chunks = [];
    if (facturas.length <= FIRST_PAGE_ROWS) {
      chunks.push(facturas);
    } else {
      chunks.push(facturas.slice(0, FIRST_PAGE_ROWS));
      for (let i = FIRST_PAGE_ROWS; i < facturas.length; i += NEXT_PAGE_ROWS) {
        chunks.push(facturas.slice(i, i + NEXT_PAGE_ROWS));
      }
    }

    return chunks.map((rowsChunk, idx) => {
      const isFirst = idx === 0;
      const isLast = idx === chunks.length - 1;
      const tableHtml = `
        <table style="width:100%;border-collapse:collapse;font-size:11.5px;margin-top:8px;">
          <thead>
            <tr style="background:#0f172a;color:#fff;">
              <th style="padding:7px;border:1px solid #cbd5e1;color:#fff;background:#0f172a;">Comprobante</th>
              <th style="padding:7px;border:1px solid #cbd5e1;color:#fff;background:#0f172a;">F. Emisión</th>
              <th style="padding:7px;border:1px solid #cbd5e1;color:#fff;background:#0f172a;">F. Vencimiento</th>
              <th style="padding:7px;border:1px solid #cbd5e1;color:#fff;background:#0f172a;text-align:right;">Saldo Pendiente</th>
            </tr>
          </thead>
          <tbody>
            ${rowsChunk
              .map(
                (f) => `
              <tr>
                <td style="padding:6px 7px;border:1px solid #cbd5e1;">${escapeHtml(f.comprobante)}</td>
                <td style="padding:6px 7px;border:1px solid #cbd5e1;">${escapeHtml(formatearFechaLatam(f.fechaEmision))}</td>
                <td style="padding:6px 7px;border:1px solid #cbd5e1;">${escapeHtml(formatearFechaLatam(f.fechaVencimiento))}</td>
                <td style="padding:6px 7px;border:1px solid #cbd5e1;text-align:right;">${formatearMoneda(f.saldo)}</td>
              </tr>`
              )
              .join('')}
            ${
              isLast
                ? `<tr style="background:#f8fafc;font-weight:700;">
                     <td colspan="3" style="padding:7px;border:1px solid #cbd5e1;text-align:right;">TOTAL A REGULARIZAR</td>
                     <td style="padding:7px;border:1px solid #cbd5e1;text-align:right;">${formatearMoneda(total)}</td>
                   </tr>`
                : ''
            }
          </tbody>
        </table>
      `;

      return `
        <div class="a4-sheet" style="margin-bottom:16px;">
          ${isFirst ? headerHtml : `<div style="font-size:11px;color:#64748b;margin-bottom:8px;">Continuación Carta de Aviso Previo — ${escapeHtml(clienteInfo.cliente)} (RUC ${escapeHtml(clienteInfo.ruc)}) — Pág. ${idx + 1}/${chunks.length}</div>`}
          ${tableHtml}
          ${isLast ? footerHtml : ''}
        </div>
      `;
    });
  }

  async function downloadPdfFromSheets(previewContainer, filename) {
    if (!global.jspdf || !global.html2canvas) {
      throw new Error('Las librerías jsPDF / html2canvas aún están cargando.');
    }
    const { jsPDF } = global.jspdf;
    const sheets = [...previewContainer.querySelectorAll('.a4-sheet')];
    if (!sheets.length) return;

    const pdf = new jsPDF({ orientation: 'portrait', unit: 'mm', format: 'a4' });
    const pageWidth = pdf.internal.pageSize.getWidth();
    const pageHeight = pdf.internal.pageSize.getHeight();

    for (let i = 0; i < sheets.length; i += 1) {
      const canvas = await global.html2canvas(sheets[i], {
        scale: 2,
        useCORS: true,
        backgroundColor: '#ffffff'
      });
      const imgData = canvas.toDataURL('image/png');
      const imgHeight = (canvas.height * pageWidth) / canvas.width;
      if (i > 0) pdf.addPage();
      pdf.addImage(imgData, 'PNG', 0, 0, pageWidth, Math.min(pageHeight, imgHeight));
    }

    pdf.save(filename);
  }

  async function render(container) {
    const [facturas, config, envios, rucs] = await Promise.all([
      global.CobraDB.getAll('facturas'),
      global.CobraDB.getConfig(),
      global.CobraDB.getAll('envios'),
      global.CobraDB.getAll('clientes_ruc')
    ]);

    const activas = facturas.filter((f) => Number(f.saldo) > 0 && f.estado !== 'BAJA');
    const clientesMap = new Map();
    activas.forEach((f) => {
      if (!clientesMap.has(f.ruc)) {
        clientesMap.set(f.ruc, {
          ruc: f.ruc,
          cliente: f.cliente,
          celular: f.celular || '',
          direccion: f.direccion || '',
          facturas: []
        });
      }
      clientesMap.get(f.ruc).facturas.push(f);
    });

    // Precargar cliente según selección de Cartera si no hay selección previa
    const selectedIds = global.CobraCartera.getSelectedIds();
    if (!uiState.selectedRuc && selectedIds.length > 0) {
      const firstMatch = activas.find((f) => selectedIds.includes(f.id));
      if (firstMatch) uiState.selectedRuc = firstMatch.ruc;
    }

    const clientes = [...clientesMap.values()].sort((a, b) => a.cliente.localeCompare(b.cliente));
    if (!uiState.selectedRuc && clientes.length > 0) {
      uiState.selectedRuc = clientes[0].ruc;
    }
    if (!uiState.fechaLimite) {
      uiState.fechaLimite = defaultDeadlineIso(Number(config.plazoHoras) || 72);
    }

    const activeCliente = clientesMap.get(uiState.selectedRuc) || null;
    const rucCache = activeCliente ? rucs.find((r) => r.ruc === activeCliente.ruc) : null;
    if (activeCliente && !activeCliente.direccion && rucCache) {
      activeCliente.direccion = [rucCache.direccion, rucCache.distrito, rucCache.provincia].filter(Boolean).join(', ');
    }

    const activeFacturas = activeCliente ? activeCliente.facturas : [];
    const totalCliente = activeFacturas.reduce((acc, f) => acc + (Number(f.saldo) || 0), 0);
    const vars = activeCliente
      ? {
          cliente: activeCliente.cliente,
          ruc: activeCliente.ruc,
          montoTotal: formatearMoneda(totalCliente),
          fechaLimite: formatearFechaLatam(uiState.fechaLimite),
          comprobantes: activeFacturas.map((f) => f.comprobante).join(', '),
          empresa: config.nombre,
          cuentas: config.cuentasBancarias
        }
      : null;

    const whatsappMsg = vars ? interpolateTemplate(config.plantillaWhatsapp, vars) : '';
    const emailSubject = vars ? interpolateTemplate(config.plantillaCorreoAsunto, vars) : '';
    const emailBody = vars ? interpolateTemplate(config.plantillaCorreoCuerpo, vars) : '';

    const pagesHtml = activeCliente
      ? buildLetterPageElements(config, activeCliente, activeFacturas, uiState.fechaLimite).join('')
      : '';

    const recentEnvios = [...envios]
      .sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)))
      .slice(0, 20);

    const editable = global.CobraApp.canEdit();

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Generador de Cartas de Aviso y Mensajes</h3>
          ${
            activeCliente
              ? `<button type="button" class="btn btn-primary btn-sm" id="btn-download-pdf">Descargar Carta PDF (A4)</button>`
              : ''
          }
        </div>

        ${
          clientes.length === 0
            ? '<p style="color:var(--text-light);">No hay clientes con saldo pendiente para generar cartas.</p>'
            : `<div class="grid-2">
                 <div class="form-group" style="margin:0;">
                   <label for="carta-cliente-select">Cliente con deuda activa</label>
                   <select id="carta-cliente-select">
                     ${clientes
                       .map(
                         (c) =>
                           `<option value="${escapeHtml(c.ruc)}" ${c.ruc === uiState.selectedRuc ? 'selected' : ''}>${escapeHtml(c.cliente)} (${escapeHtml(c.ruc)}) — ${c.facturas.length} doc(s)</option>`
                       )
                       .join('')}
                   </select>
                 </div>
                 <div class="form-group" style="margin:0;max-width:240px;">
                   <label for="carta-fecha-limite">Fecha límite editable</label>
                   <input type="date" id="carta-fecha-limite" value="${escapeHtml(uiState.fechaLimite)}" />
                 </div>
               </div>`
        }
      </div>

      ${
        activeCliente
          ? `
        <div class="grid-2">
          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Mensaje WhatsApp listo para copiar</h3>
              <div style="display:flex;gap:6px;">
                <button type="button" class="btn btn-primary btn-sm" id="btn-copy-wa">Copiar WhatsApp</button>
                ${
                  activeCliente.celular
                    ? `<a class="btn btn-outline btn-sm" target="_blank" rel="noopener" href="https://wa.me/51${encodeURIComponent(activeCliente.celular.replace(/\D/g, ''))}?text=${encodeURIComponent(whatsappMsg)}">Abrir WA</a>`
                    : ''
                }
              </div>
            </div>
            <textarea id="txt-wa" rows="5">${escapeHtml(whatsappMsg)}</textarea>
          </div>

          <div class="card">
            <div class="card-header">
              <h3 class="card-title">Mensaje Correo listo para copiar</h3>
              <button type="button" class="btn btn-secondary btn-sm" id="btn-copy-email">Copiar Correo</button>
            </div>
            <div class="form-group" style="margin-bottom:8px;">
              <label for="txt-email-subj">Asunto</label>
              <input type="text" id="txt-email-subj" value="${escapeHtml(emailSubject)}" />
            </div>
            <textarea id="txt-email-body" rows="4">${escapeHtml(emailBody)}</textarea>
          </div>
        </div>

        ${
          editable
            ? `<div class="card">
                 <div class="card-header">
                   <h3 class="card-title">Registrar envío de aviso</h3>
                 </div>
                 <div class="toolbar">
                   <select id="envio-canal" style="width:auto;min-width:190px;">
                     <option value="WhatsApp">WhatsApp</option>
                     <option value="Correo electrónico">Correo electrónico</option>
                     <option value="Carta PDF">Carta PDF</option>
                     <option value="Carta Física / Notarial">Carta Física / Notarial</option>
                   </select>
                   <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;">
                     <input type="checkbox" id="chk-activar-plazo" checked style="width:auto;" />
                     Pasar facturas a CARTA PRE AVISO (iniciar reloj de ${Number(config.plazoHoras) || 72}h)
                   </label>
                   <button type="button" class="btn btn-primary btn-sm" id="btn-register-envio">Guardar registro de envío</button>
                 </div>
               </div>`
            : ''
        }

        <div class="card">
          <div class="card-header">
            <h3 class="card-title">Vista previa Carta A4</h3>
          </div>
          <div class="a4-preview-wrap" id="a4-preview-container">
            ${pagesHtml}
          </div>
        </div>
      `
          : ''
      }

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Historial de envíos recientes (${recentEnvios.length})</h3>
        </div>
        ${
          recentEnvios.length === 0
            ? '<p style="color:var(--text-light);">Aún no se han registrado envíos de avisos.</p>'
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Fecha</th>
                      <th>Canal</th>
                      <th>RUC</th>
                      <th>Cliente</th>
                      <th>Comprobantes</th>
                      <th class="num">Monto</th>
                      <th>Usuario</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${recentEnvios
                      .map(
                        (e) => `
                      <tr>
                        <td>${escapeHtml(formatearFechaHora(e.fecha))}</td>
                        <td><span class="badge badge-preaviso">${escapeHtml(e.canal)}</span></td>
                        <td>${escapeHtml(e.ruc)}</td>
                        <td>${escapeHtml(e.cliente)}</td>
                        <td>${escapeHtml((e.comprobantes || []).join(', '))}</td>
                        <td class="num">${formatearMoneda(e.monto)}</td>
                        <td>${escapeHtml(e.usuario)}</td>
                      </tr>`
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>
    `;

    const selCliente = container.querySelector('#carta-cliente-select');
    if (selCliente) {
      selCliente.addEventListener('change', (e) => {
        uiState.selectedRuc = e.target.value;
        render(container);
      });
    }

    const inpFecha = container.querySelector('#carta-fecha-limite');
    if (inpFecha) {
      inpFecha.addEventListener('change', (e) => {
        uiState.fechaLimite = e.target.value;
        render(container);
      });
    }

    const btnCopyWa = container.querySelector('#btn-copy-wa');
    if (btnCopyWa) {
      btnCopyWa.addEventListener('click', async () => {
        const text = container.querySelector('#txt-wa').value;
        await navigator.clipboard.writeText(text);
        global.CobraApp.toast('Mensaje de WhatsApp copiado.', 'success');
      });
    }

    const btnCopyEmail = container.querySelector('#btn-copy-email');
    if (btnCopyEmail) {
      btnCopyEmail.addEventListener('click', async () => {
        const subj = container.querySelector('#txt-email-subj').value;
        const body = container.querySelector('#txt-email-body').value;
        await navigator.clipboard.writeText(`Asunto: ${subj}\n\n${body}`);
        global.CobraApp.toast('Asunto y cuerpo de correo copiados.', 'success');
      });
    }

    const btnPdf = container.querySelector('#btn-download-pdf');
    if (btnPdf && activeCliente) {
      btnPdf.addEventListener('click', async () => {
        btnPdf.disabled = true;
        btnPdf.textContent = 'Generando PDF...';
        try {
          const preview = container.querySelector('#a4-preview-container');
          await downloadPdfFromSheets(preview, `Carta_Aviso_${activeCliente.ruc}.pdf`);
          global.CobraApp.toast('Carta descargada en PDF A4.', 'success');
        } catch (err) {
          global.CobraApp.toast(err.message || 'No se pudo generar el PDF.', 'error');
        } finally {
          btnPdf.disabled = false;
          btnPdf.textContent = 'Descargar Carta PDF (A4)';
        }
      });
    }

    const btnReg = container.querySelector('#btn-register-envio');
    if (btnReg && activeCliente) {
      btnReg.addEventListener('click', async () => {
        const canal = container.querySelector('#envio-canal').value;
        const activarPlazo = container.querySelector('#chk-activar-plazo').checked;
        const user = global.CobraApp.getUser();
        const nowIso = new Date().toISOString();

        const envioRecord = {
          id: global.CobraDB.newId('env'),
          fecha: nowIso,
          canal,
          ruc: activeCliente.ruc,
          cliente: activeCliente.cliente,
          facturaId: activeFacturas[0]?.id || '',
          comprobantes: activeFacturas.map((f) => f.comprobante),
          monto: totalCliente,
          fechaLimite: uiState.fechaLimite,
          usuario: user?.username || 'sistema'
        };

        await global.CobraDB.put('envios', envioRecord);

        if (activarPlazo) {
          const idsToUpdate = activeFacturas
            .filter((f) => f.estado === 'PREVENTIVO')
            .map((f) => f.id);
          if (idsToUpdate.length > 0) {
            await global.CobraCartera.cambiarEstadoFacturas(idsToUpdate, 'CARTA PRE AVISO');
          }
        }

        await global.CobraDB.logAudit({
          usuario: user?.username,
          rol: user?.role,
          modulo: 'Cartas y Mensajes',
          accion: `Envío por ${canal}`,
          detalle: `${activeCliente.cliente} (${activeCliente.ruc}) · ${formatearMoneda(totalCliente)}`
        });

        global.CobraApp.toast(`Envío por ${canal} registrado correctamente.`, 'success');
        render(container);
      });
    }
  }

  global.CobraApp.registerView('cartas', { render });
})(window);
