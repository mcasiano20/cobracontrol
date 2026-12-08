(function (global) {
  const {
    validarRuc,
    normalizarEncabezado,
    formatearFechaLatam,
    formatearFechaHora,
    escapeHtml
  } = global.CobraValidators;

  const BATCH_SIZE = 10;

  const PADRON_ALIASES = {
    ruc: ['ruc', 'numruc'],
    razonSocial: ['nombreorazonsocial', 'razonsocial', 'nombre'],
    estado: ['estadodelcontribuyente', 'estado'],
    condicion: ['condiciondedomicilio', 'condicion'],
    ubigeo: ['ubigeo'],
    tipoVia: ['tipodevia', 'tipovia'],
    nombreVia: ['nombredevia', 'nombrevia'],
    codigoZona: ['codigodezona', 'codigozona'],
    tipoZona: ['tipodezona', 'tipozona'],
    numero: ['numero'],
    interior: ['interior'],
    lote: ['lote'],
    departamento: ['departamento'],
    manzana: ['manzana'],
    kilometro: ['kilometro']
  };

  function esAlertaRuc(info) {
    if (!info || info.pendiente || info.fuente === 'Pendiente') return false;
    const est = String(info.estado || '').trim().toUpperCase();
    const cond = String(info.condicion || '').trim().toUpperCase();
    if (!est && !cond) return false;
    return est !== 'ACTIVO' || cond !== 'HABIDO';
  }

  function cleanPadronVal(val) {
    const str = String(val || '').trim();
    if (!str || str === '-') return '';
    return str;
  }

  function mapPadronHeaders(headerLine) {
    const cols = headerLine.split('|');
    const map = {};
    cols.forEach((raw, idx) => {
      const norm = normalizarEncabezado(raw);
      if (!norm) return;
      for (const [field, aliases] of Object.entries(PADRON_ALIASES)) {
        if (map[field] !== undefined) continue;
        if (aliases.includes(norm)) {
          map[field] = idx;
        }
      }
    });
    return map;
  }

  function armarDireccionPadron(cols, map) {
    const get = (field) => (map[field] !== undefined ? cleanPadronVal(cols[map[field]]) : '');

    const tipoVia = get('tipoVia');
    const nombreVia = get('nombreVia');
    const numero = get('numero');
    const interior = get('interior');
    const dpto = get('departamento');
    const manzana = get('manzana');
    const lote = get('lote');
    const km = get('kilometro');
    const tipoZona = get('tipoZona');
    const codigoZona = get('codigoZona');

    const parts = [];
    const via = [tipoVia, nombreVia].filter(Boolean).join(' ');
    if (via) parts.push(via);
    if (numero) parts.push(`NRO. ${numero}`);
    if (interior) parts.push(`INT. ${interior}`);
    if (dpto) parts.push(`DPTO. ${dpto}`);
    if (manzana) parts.push(`MZ. ${manzana}`);
    if (lote) parts.push(`LT. ${lote}`);
    if (km) parts.push(`KM. ${km}`);
    const zona = [tipoZona, codigoZona].filter(Boolean).join(' ');
    if (zona) parts.push(zona);

    return parts.join(' ').trim();
  }

  async function procesarPadronStream(file, targetRucsInput, onProgress) {
    const targetSet = new Set(
      [...(targetRucsInput || [])].map((r) => String(r || '').trim()).filter(Boolean)
    );
    if (targetSet.size === 0) {
      throw new Error(
        'No hay RUCs en la cartera o archivo actual para cruzar. Carga primero un Excel o registra facturas.'
      );
    }

    const totalBytes = file.size || 1;
    const reader = file.stream().getReader();
    const decoder = new TextDecoder('latin1');
    const nowIso = new Date().toISOString();

    let headerMap = null;
    let remainder = '';
    let bytesRead = 0;
    let totalLineas = 0;
    let encontrados = 0;
    let batchToSave = [];
    const matchedRucs = new Set();

    const processLine = (line) => {
      const cleanLine = line.endsWith('\r') ? line.slice(0, -1) : line;
      if (!cleanLine) return;

      if (!headerMap) {
        headerMap = mapPadronHeaders(cleanLine);
        if (headerMap.ruc === undefined) {
          throw new Error(
            'La primera línea del archivo no contiene los títulos esperados del padrón SUNAT (separado por "|").'
          );
        }
        return;
      }

      totalLineas += 1;
      let ruc;
      let cols = null;
      if (headerMap.ruc === 0) {
        const firstPipe = cleanLine.indexOf('|');
        ruc = (firstPipe === -1 ? cleanLine : cleanLine.slice(0, firstPipe)).trim();
      } else {
        cols = cleanLine.split('|');
        ruc = String(cols[headerMap.ruc] || '').trim();
      }
      if (!targetSet.has(ruc)) {
        return;
      }

      if (!cols) cols = cleanLine.split('|');
      const getField = (field) =>
        headerMap[field] !== undefined ? cleanPadronVal(cols[headerMap[field]]) : '';

      const ubigeo = getField('ubigeo');
      const loc = global.CobraUbigeos
        ? global.CobraUbigeos.resolver(ubigeo)
        : { departamento: '', provincia: '', distrito: '' };

      const record = {
        ruc,
        razonSocial: getField('razonSocial'),
        estado: getField('estado') || 'DESCONOCIDO',
        condicion: getField('condicion') || 'DESCONOCIDO',
        ubigeo,
        direccion: armarDireccionPadron(cols, headerMap),
        departamento: loc.departamento,
        provincia: loc.provincia,
        distrito: loc.distrito,
        fuente: 'Padrón',
        pendiente: false,
        demo: false,
        error: '',
        fechaDato: nowIso,
        updatedAt: nowIso
      };

      matchedRucs.add(ruc);
      encontrados += 1;
      batchToSave.push(record);
    };

    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        bytesRead += value.byteLength;
        remainder += decoder.decode(value, { stream: true });

        let nlIdx = remainder.indexOf('\n');
        while (nlIdx !== -1) {
          const line = remainder.slice(0, nlIdx);
          remainder = remainder.slice(nlIdx + 1);
          processLine(line);
          if (batchToSave.length >= 250) {
            await global.CobraDB.putMany('clientes_ruc', batchToSave);
            batchToSave = [];
          }
          nlIdx = remainder.indexOf('\n');
        }

        if (typeof onProgress === 'function') {
          onProgress({
            bytesRead,
            totalBytes,
            percent: Math.min(100, Math.round((bytesRead / totalBytes) * 100)),
            totalLineas,
            encontrados
          });
        }
      }

      remainder += decoder.decode();
      if (remainder.trim()) {
        processLine(remainder);
      }
      if (batchToSave.length > 0) {
        await global.CobraDB.putMany('clientes_ruc', batchToSave);
        batchToSave = [];
      }
    } finally {
      reader.releaseLock();
    }

    await global.CobraDB.savePadronMeta({
      fechaCarga: nowIso,
      archivo: file.name || 'padron_reducido_ruc.txt',
      totalLineas,
      encontrados
    });

    if (typeof onProgress === 'function') {
      onProgress({
        bytesRead: totalBytes,
        totalBytes,
        percent: 100,
        totalLineas,
        encontrados
      });
    }

    return {
      totalLineas,
      encontrados,
      faltantes: [...targetSet].filter((r) => !matchedRucs.has(r)),
      matchedRucs: [...matchedRucs],
      fechaCarga: nowIso
    };
  }

  async function consultarRuc(ruc, { forceRefresh = false } = {}) {
    const val = validarRuc(ruc);
    if (!val.valid) {
      throw new Error(val.error);
    }

    if (!forceRefresh) {
      const cached = await global.CobraDB.getByKey('clientes_ruc', val.value);
      if (cached && !cached.pendiente) {
        return cached;
      }
    }

    const res = await fetch(`/api/ruc?ruc=${encodeURIComponent(val.value)}`, {
      credentials: 'same-origin'
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok || !data.ok) {
      throw new Error(data.error || `Error al consultar RUC (HTTP ${res.status}).`);
    }

    const nowIso = new Date().toISOString();
    const record = {
      ruc: val.value,
      razonSocial: data.razonSocial || '',
      estado: data.estado || 'DESCONOCIDO',
      condicion: data.condicion || 'DESCONOCIDO',
      ubigeo: data.ubigeo || '',
      direccion: data.direccion || '',
      departamento: data.departamento || '',
      provincia: data.provincia || '',
      distrito: data.distrito || '',
      fuente: data.demo ? 'Demo' : 'En línea',
      pendiente: false,
      demo: Boolean(data.demo),
      error: '',
      mensaje: data.mensaje || '',
      fechaDato: nowIso,
      updatedAt: nowIso
    };

    await global.CobraDB.put('clientes_ruc', record);
    return record;
  }

  async function consultarLoteEnLinea(rucsInput, { forceRefresh = false, onProgress } = {}) {
    const uniqueRucs = [...new Set((rucsInput || []).map((r) => String(r || '').trim()).filter(Boolean))];
    const total = uniqueRucs.length;
    let done = 0;
    let okCount = 0;
    let pendingCount = 0;
    let demoUsed = false;

    if (typeof onProgress === 'function') {
      onProgress({ done: 0, total });
    }

    for (let i = 0; i < uniqueRucs.length; i += BATCH_SIZE) {
      const slice = uniqueRucs.slice(i, i + BATCH_SIZE);
      await Promise.all(
        slice.map(async (ruc) => {
          try {
            const info = await consultarRuc(ruc, { forceRefresh });
            if (info.demo) demoUsed = true;
            okCount += 1;
          } catch (err) {
            const nowIso = new Date().toISOString();
            await global.CobraDB.put('clientes_ruc', {
              ruc,
              razonSocial: '',
              estado: 'PENDIENTE',
              condicion: 'Pendiente de validar',
              ubigeo: '',
              direccion: '',
              departamento: '',
              provincia: '',
              distrito: '',
              fuente: 'Pendiente',
              pendiente: true,
              demo: false,
              error: err && err.message ? err.message : 'Error de consulta',
              fechaDato: nowIso,
              updatedAt: nowIso
            });
            pendingCount += 1;
          } finally {
            done += 1;
          }
        })
      );

      if (typeof onProgress === 'function') {
        onProgress({ done, total });
      }
    }

    return { total, okCount, pendingCount, demoUsed };
  }

  async function reintentarPendientes(onProgress) {
    const allRucs = await global.CobraDB.getAll('clientes_ruc');
    const pending = allRucs.filter((r) => r.pendiente || r.fuente === 'Pendiente').map((r) => r.ruc);
    if (pending.length === 0) {
      return { total: 0, okCount: 0, pendingCount: 0, demoUsed: false };
    }
    return consultarLoteEnLinea(pending, { forceRefresh: true, onProgress });
  }

  async function revalidarTodo(onProgress) {
    const facturas = await global.CobraDB.getAll('facturas');
    const uniqueRucs = [...new Set(facturas.map((f) => f.ruc).filter(Boolean))];
    if (uniqueRucs.length === 0) {
      return { total: 0, okCount: 0, pendingCount: 0, demoUsed: false };
    }
    return consultarLoteEnLinea(uniqueRucs, { forceRefresh: true, onProgress });
  }

  function renderSunatBadge(info) {
    if (!info) {
      return '<span class="badge semaforo-na">Sin validar</span>';
    }
    const fuente = info.fuente || (info.demo ? 'Demo' : 'En línea');
    const fecha = formatearFechaLatam(info.fechaDato || info.updatedAt);

    if (info.pendiente || fuente === 'Pendiente') {
      return `
        <span class="badge semaforo-ambar" title="${escapeHtml(info.error || 'Pendiente de validar')}">Pendiente de validar</span>
        <div style="font-size:11px;color:var(--text-light);">Pendiente · ${escapeHtml(fecha)}</div>
      `;
    }

    const alert = esAlertaRuc(info);
    return `
      <span class="badge ${alert ? 'semaforo-rojo' : 'semaforo-verde'}">
        ${escapeHtml(info.estado)} / ${escapeHtml(info.condicion)}
      </span>
      <div style="font-size:11px;color:var(--text-light);">${escapeHtml(fuente)} · ${escapeHtml(fecha)}</div>
    `;
  }

  function renderRucCard(info) {
    if (!info) return '';
    const alertRisk = esAlertaRuc(info);
    const fuente = info.fuente || (info.demo ? 'Demo' : 'En línea');
    return `
      <div class="card" style="margin-top:14px;">
        <div class="card-header">
          <h4 class="card-title">Resultado SUNAT — RUC ${escapeHtml(info.ruc)}</h4>
          <span class="badge ${info.demo ? 'semaforo-ambar' : 'semaforo-verde'}">${escapeHtml(fuente)}${info.demo ? ' (MODO DEMO)' : ''}</span>
        </div>
        ${
          alertRisk
            ? `<div class="alert alert-danger">
                <strong>⚠ ALERTA ANTES DE REPORTAR:</strong> El contribuyente figura como
                <strong>${escapeHtml(info.estado)}</strong> / <strong>${escapeHtml(info.condicion)}</strong>.
                Verifica la situación legal antes de enviarlo a la Central de Riesgo / Equifax.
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
              <span class="badge ${String(info.estado).toUpperCase() !== 'ACTIVO' ? 'semaforo-rojo' : 'semaforo-verde'}">
                ${escapeHtml(info.estado)}
              </span>
            </p>
            <p><strong>Condición:</strong>
              <span class="badge ${String(info.condicion).toUpperCase() !== 'HABIDO' ? 'semaforo-rojo' : 'semaforo-verde'}">
                ${escapeHtml(info.condicion)}
              </span>
            </p>
          </div>
          <div>
            <p><strong>Dirección Fiscal:</strong><br/>${escapeHtml(info.direccion || '-')}</p>
            <p><strong>Ubigeo${info.ubigeo ? ` (${escapeHtml(info.ubigeo)})` : ''}:</strong> ${escapeHtml([info.distrito, info.provincia, info.departamento].filter(Boolean).join(' - ') || '-')}</p>
            <p><strong>Fecha del dato:</strong> ${escapeHtml(formatearFechaHora(info.fechaDato || info.updatedAt))}</p>
          </div>
        </div>
      </div>
    `;
  }

  async function render(container) {
    const cachedList = (await global.CobraDB.getAll('clientes_ruc'))
      .sort((a, b) => String(b.updatedAt || b.fechaDato).localeCompare(String(a.updatedAt || a.fechaDato)));

    const pendientesCount = cachedList.filter((r) => r.pendiente || r.fuente === 'Pendiente').length;

    container.innerHTML = `
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">Consultar Contribuyente en SUNAT</h3>
          ${
            pendientesCount > 0
              ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-ruc-retry-pending">Reintentar pendientes (${pendientesCount})</button>`
              : ''
          }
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
        <div id="ruc-batch-progress" class="progress-wrap hidden"></div>
        <div id="ruc-result-box"></div>
      </div>

      <div class="card">
        <div class="card-header">
          <h3 class="card-title">RUCs validados y guardados (${cachedList.length})</h3>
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
                      <th>SUNAT (Estado / Condición / Fuente / Fecha)</th>
                      <th>Dirección</th>
                      <th>Ubigeo</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${cachedList
                      .map(
                        (item) => `
                      <tr>
                        <td><strong>${escapeHtml(item.ruc)}</strong></td>
                        <td>${escapeHtml(item.razonSocial || '-')}</td>
                        <td>${renderSunatBadge(item)}</td>
                        <td>${escapeHtml(item.direccion || '-')}</td>
                        <td>${escapeHtml([item.distrito, item.provincia, item.departamento].filter(Boolean).join(', ') || item.ubigeo || '-')}</td>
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
          detalle: `${info.ruc} - ${info.estado} / ${info.condicion} (${info.fuente})`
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

    const btnRetry = container.querySelector('#btn-ruc-retry-pending');
    if (btnRetry) {
      btnRetry.addEventListener('click', async () => {
        const progBox = container.querySelector('#ruc-batch-progress');
        progBox.classList.remove('hidden');
        btnRetry.disabled = true;
        const result = await reintentarPendientes(({ done, total }) => {
          const pct = total ? Math.round((done / total) * 100) : 100;
          progBox.innerHTML = `
            <div class="progress-label"><span>Consultando SUNAT en línea: ${done} de ${total}</span><span>${pct}%</span></div>
            <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
          `;
        });
        global.CobraApp.toast(
          `Reintento completado: ${result.okCount} validado(s), ${result.pendingCount} pendiente(s).`,
          result.pendingCount ? 'warning' : 'success'
        );
        render(container);
      });
    }
  }

  global.CobraRuc = {
    esAlertaRuc,
    armarDireccionPadron,
    mapPadronHeaders,
    procesarPadronStream,
    consultarRuc,
    consultarLoteEnLinea,
    reintentarPendientes,
    revalidarTodo,
    renderSunatBadge,
    renderRucCard
  };

  global.CobraApp.registerView('ruc', { render });
})(window);
