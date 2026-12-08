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

  const REQUIRED_FIELDS = ['ruc', 'cliente', 'comprobante', 'fechaVencimiento', 'saldo'];
  const FIELD_LABELS = {
    ruc: 'RUC / Nro. Documento *',
    cliente: 'Cliente / Razón Social *',
    comprobante: 'Comprobante / Factura *',
    fechaEmision: 'Fecha de Emisión',
    fechaVencimiento: 'Fecha de Vencimiento *',
    saldo: 'Saldo / Monto *',
    importeTotal: 'Importe Total',
    vendedor: 'Vendedor',
    zona: 'Zona',
    celular: 'Celular',
    email: 'Email',
    direccion: 'Dirección',
    distrito: 'Distrito',
    provincia: 'Provincia',
    departamento: 'Departamento'
  };

  // Sinónimos primarios (sin ambigüedad)
  const PRIMARY_ALIASES = {
    ruc: ['ruc', 'nrodocumento', 'nrodoc', 'numruc', 'numeroruc', 'rucdni', 'ruccodigo', 'nrodocumentoidentidad', 'ndoc'],
    cliente: ['cliente', 'razonsocial', 'nombre', 'denominacion', 'nombrecliente', 'nombreorazonsocial', 'deudor', 'nombresyapellidos'],
    comprobante: ['comprobante', 'factura', 'nrocomprobante', 'serienumero', 'numerocomprobante', 'seriecorrelativo', 'numdoc', 'nrodocpago', 'docpago'],
    fechaEmision: ['femision', 'fechaemision', 'fecemis', 'fecemision', 'emision', 'fechadeemision'],
    fechaVencimiento: ['fvencimiento', 'fechavencimiento', 'fecvenc', 'fecvencimiento', 'vencimiento', 'fechavcto', 'fechadevencimiento', 'fvcto', 'vcto'],
    saldo: ['saldoporcobrar', 'saldopendiente', 'saldoactual', 'saldo', 'monto', 'importe', 'deuda', 'importependiente'],
    importeTotal: ['importetotal', 'montototal', 'totalfactura', 'total'],
    vendedor: ['vendedor', 'asesor', 'ejecutivo', 'codvendedor'],
    zona: ['zona', 'ruta', 'sector'],
    celular: ['celular', 'telefono', 'movil', 'whatsapp', 'fono'],
    email: ['email', 'correo', 'correoelectronico', 'mail'],
    direccion: ['direccion', 'domicilio', 'direccionfiscal'],
    distrito: ['distrito'],
    provincia: ['provincia'],
    departamento: ['departamento']
  };

  const AMBIGUOUS_DOC_ALIASES = new Set(['doc', 'documento', 'numerodocumento']);

  let pendingImport = null;
  let pendingFileRef = null;
  let lastCargaId = null;
  let showOnlyPendingClients = false;
  let step3Scope = 'last_load'; // 'last_load' | 'all_unexported'

  function levenshtein(a, b) {
    if (a === b) return 0;
    const al = a.length;
    const bl = b.length;
    if (Math.abs(al - bl) > 2) return 99;
    const dp = Array.from({ length: al + 1 }, () => new Array(bl + 1).fill(0));
    for (let i = 0; i <= al; i += 1) dp[i][0] = i;
    for (let j = 0; j <= bl; j += 1) dp[0][j] = j;
    for (let i = 1; i <= al; i += 1) {
      for (let j = 1; j <= bl; j += 1) {
        const cost = a[i - 1] === b[j - 1] ? 0 : 1;
        dp[i][j] = Math.min(dp[i - 1][j] + 1, dp[i][j - 1] + 1, dp[i - 1][j - 1] + cost);
      }
    }
    return dp[al][bl];
  }

  function matchFieldFuzzy(normHeader) {
    if (!normHeader) return null;
    for (const [field, aliases] of Object.entries(PRIMARY_ALIASES)) {
      if (aliases.includes(normHeader)) return field;
    }
    // Tolerar errores menores de tipeo (distancia <= 1 en palabras >= 5 caracteres, <= 2 en >= 9)
    for (const [field, aliases] of Object.entries(PRIMARY_ALIASES)) {
      for (const alias of aliases) {
        if (alias.length < 5) continue;
        const maxDist = alias.length >= 9 ? 2 : 1;
        if (levenshtein(normHeader, alias) <= maxDist) {
          return field;
        }
      }
    }
    return null;
  }

  function expandMergedHeaderRows(sheet, rows, maxRows = 30) {
    const cloned = rows.slice(0, maxRows).map((r) => [...(r || [])]);
    const merges = (sheet && sheet['!merges']) || [];
    for (const m of merges) {
      if (m.s.r >= maxRows) continue;
      const topLeftVal = cloned[m.s.r] ? cloned[m.s.r][m.s.c] : '';
      if (topLeftVal === undefined || topLeftVal === null || String(topLeftVal).trim() === '') continue;
      for (let r = m.s.r; r <= Math.min(m.e.r, maxRows - 1); r += 1) {
        if (!cloned[r]) cloned[r] = [];
        for (let c = m.s.c; c <= m.e.c; c += 1) {
          if (cloned[r][c] === undefined || cloned[r][c] === null || String(cloned[r][c]).trim() === '') {
            cloned[r][c] = topLeftVal;
          }
        }
      }
    }
    return cloned;
  }

  function mapHeaderColumns(rowCells, sampleRows = [], savedPrefs = {}) {
    const mapping = {};
    const usedIndices = new Set();
    const ambiguousCols = [];

    rowCells.forEach((cell, index) => {
      const rawName = String(cell || '').trim();
      const norm = normalizarEncabezado(rawName);
      if (!norm) return;

      if (AMBIGUOUS_DOC_ALIASES.has(norm)) {
        ambiguousCols.push({ index, rawName, norm });
        return;
      }

      const matched = matchFieldFuzzy(norm);
      if (matched && mapping[matched] === undefined) {
        mapping[matched] = index;
        usedIndices.add(index);
      }
    });

    // Desambiguar columnas genéricas "Documento" / "Doc"
    for (const col of ambiguousCols) {
      if (mapping.ruc !== undefined && mapping.comprobante === undefined) {
        mapping.comprobante = col.index;
        usedIndices.add(col.index);
      } else if (mapping.comprobante !== undefined && mapping.ruc === undefined) {
        mapping.ruc = col.index;
        usedIndices.add(col.index);
      } else {
        // Inspeccionar valores de muestra para decidir si es RUC o Comprobante
        const samples = sampleRows
          .slice(0, 5)
          .map((r) => String((r && r[col.index]) || '').trim())
          .filter(Boolean);
        const looksLikeRuc = samples.some((s) => /^\d{8,11}$/.test(s));
        if (looksLikeRuc && mapping.ruc === undefined) {
          mapping.ruc = col.index;
          usedIndices.add(col.index);
        } else if (mapping.comprobante === undefined) {
          mapping.comprobante = col.index;
          usedIndices.add(col.index);
        }
      }
    }

    // Aplicar preferencias guardadas de mapeo manual si faltan campos
    if (savedPrefs && typeof savedPrefs === 'object') {
      rowCells.forEach((cell, index) => {
        if (usedIndices.has(index)) return;
        const norm = normalizarEncabezado(cell);
        if (!norm) return;
        const prefField = savedPrefs[norm];
        if (prefField && mapping[prefField] === undefined) {
          mapping[prefField] = index;
          usedIndices.add(index);
        }
      });
    }

    return mapping;
  }

  function findHeaderRow(sheet, rows, savedPrefs = {}) {
    const limit = Math.min(rows.length, 30);
    const expanded = expandMergedHeaderRows(sheet, rows, limit);
    let best = null;

    for (let i = 0; i < limit; i += 1) {
      const rowSingle = expanded[i] || [];
      const singleMap = mapHeaderColumns(rowSingle, rows.slice(i + 1, i + 6), savedPrefs);
      const singleReqScore = REQUIRED_FIELDS.filter((k) => singleMap[k] !== undefined).length;
      const singleTotalScore = Object.keys(singleMap).length;

      const candidateSingle = {
        headerIndex: i,
        dataStartIndex: i + 1,
        headerLabels: rowSingle.map((c) => String(c || '').trim()),
        map: singleMap,
        reqScore: singleReqScore,
        totalScore: singleTotalScore
      };

      if (!best || candidateSingle.reqScore > best.reqScore || (candidateSingle.reqScore === best.reqScore && candidateSingle.totalScore > best.totalScore)) {
        best = candidateSingle;
      }

      // Evaluar encabezados de 2 filas (ej. fila i: "Fecha" + fila i+1: "Vencimiento" = "Fecha Vencimiento")
      if (i + 1 < limit) {
        const nextRow = expanded[i + 1] || [];
        const maxCols = Math.max(rowSingle.length, nextRow.length);
        const combinedLabels = [];
        for (let c = 0; c < maxCols; c += 1) {
          const top = String(rowSingle[c] || '').trim();
          const bot = String(nextRow[c] || '').trim();
          if (top && bot && normalizarEncabezado(top) !== normalizarEncabezado(bot)) {
            combinedLabels.push(`${top} ${bot}`);
          } else {
            combinedLabels.push(bot || top);
          }
        }
        const combMap = mapHeaderColumns(combinedLabels, rows.slice(i + 2, i + 7), savedPrefs);
        const combReqScore = REQUIRED_FIELDS.filter((k) => combMap[k] !== undefined).length;
        const combTotalScore = Object.keys(combMap).length;

        if (combReqScore > best.reqScore || (combReqScore === best.reqScore && combTotalScore > best.totalScore)) {
          best = {
            headerIndex: i + 1,
            dataStartIndex: i + 2,
            headerLabels: combinedLabels,
            map: combMap,
            reqScore: combReqScore,
            totalScore: combTotalScore
          };
        }
      }
    }

    if (!best || best.totalScore < 2) return null;
    return best;
  }

  function isRowEmpty(row) {
    return !row || row.every((cell) => cell === null || cell === undefined || String(cell).trim() === '');
  }

  async function validateWorkbook(file, options = {}) {
    if (!global.XLSX) {
      throw new Error('La librería SheetJS aún está cargando. Intenta en unos segundos.');
    }

    const buffer = await file.arrayBuffer();
    const workbook = global.XLSX.read(buffer, { type: 'array', cellDates: false });

    const [existingFacturas, savedPrefs] = await Promise.all([
      global.CobraDB.getAll('facturas'),
      typeof global.CobraDB.getColumnMappingPrefs === 'function'
        ? global.CobraDB.getColumnMappingPrefs()
        : Promise.resolve({})
    ]);

    const existingByComp = new Map(
      existingFacturas.map((f) => [String(f.comprobante).trim().toUpperCase(), f])
    );

    const seenInFile = new Set();
    const validRows = [];
    const errorRows = [];
    const sheetStats = [];
    let mappingPromptInfo = null;

    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      const rows = global.XLSX.utils.sheet_to_json(sheet, { header: 1, defval: '' });
      const nonEmptyCount = rows.filter((r) => !isRowEmpty(r)).length;
      if (nonEmptyCount === 0) {
        sheetStats.push({ sheetName, read: 0, ignored: true });
        continue;
      }

      const manualSheetCfg =
        options.manualMappings && options.manualMappings[sheetName]
          ? options.manualMappings[sheetName]
          : null;

      let headerInfo = findHeaderRow(sheet, rows, savedPrefs);

      if (manualSheetCfg) {
        headerInfo = {
          headerIndex: manualSheetCfg.headerIndex,
          dataStartIndex: manualSheetCfg.dataStartIndex,
          headerLabels: manualSheetCfg.headerLabels,
          map: manualSheetCfg.map
        };
      }

      if (!headerInfo) {
        // Verificar si tiene suficientes filas de datos para ofrecer mapeo manual
        if (rows.length >= 2 && !mappingPromptInfo) {
          const expanded = expandMergedHeaderRows(sheet, rows, Math.min(rows.length, 30));
          let bestIdx = rows.findIndex((r) => !isRowEmpty(r));
          let bestNonEmpty = 0;
          const candidateRows = [];
          for (let idx = 0; idx < Math.min(expanded.length, 30); idx += 1) {
            const row = expanded[idx] || [];
            const nonEmpty = row.filter((c) => String(c || '').trim() !== '').length;
            if (nonEmpty > 0) {
              candidateRows.push({
                index: idx,
                labels: row.map((c, cIdx) => String(c || '').trim() || `Columna ${cIdx + 1}`)
              });
              if (nonEmpty > bestNonEmpty) {
                bestNonEmpty = nonEmpty;
                bestIdx = idx;
              }
            }
          }
          const candidateLabels = (expanded[bestIdx] || rows[bestIdx] || []).map((c, idx) =>
            String(c || '').trim() || `Columna ${idx + 1}`
          );
          mappingPromptInfo = {
            sheetName,
            headerIndex: bestIdx,
            dataStartIndex: bestIdx + 1,
            headerLabels: candidateLabels,
            candidateRows,
            currentMap: {},
            missingFields: [...REQUIRED_FIELDS]
          };
        }
        sheetStats.push({ sheetName, read: 0, ignored: true });
        continue;
      }

      const missingRequired = REQUIRED_FIELDS.filter((k) => headerInfo.map[k] === undefined);
      if (missingRequired.length > 0) {
        if (!mappingPromptInfo) {
          mappingPromptInfo = {
            sheetName,
            headerIndex: headerInfo.headerIndex,
            dataStartIndex: headerInfo.dataStartIndex,
            headerLabels: headerInfo.headerLabels,
            currentMap: headerInfo.map,
            missingFields: missingRequired
          };
        }
        sheetStats.push({ sheetName, read: 0, ignored: true, missingRequired });
        continue;
      }

      const { dataStartIndex, map } = headerInfo;
      let readCount = 0;

      for (let r = dataStartIndex; r < rows.length; r += 1) {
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
        const rawEmail = String(getVal('email')).trim();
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
        if (rawEmision !== '' && rawEmision !== null && rawEmision !== undefined && String(rawEmision).trim() !== '') {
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
          const montoOriginal =
            totalCheck.valid && totalCheck.value >= montoCheck.value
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
            email: rawEmail,
            direccion: rawDireccion,
            distrito: rawDistrito,
            provincia: rawProvincia,
            departamento: rawDepartamento
          });
        }
      }

      sheetStats.push({ sheetName, read: readCount, ignored: false });
    }

    const anyProcessed = sheetStats.some((s) => !s.ignored);

    return {
      fileName: file.name,
      sheetStats,
      validRows,
      errorRows,
      needsManualMapping: !anyProcessed && Boolean(mappingPromptInfo),
      mappingPromptInfo
    };
  }

  async function commitValidImport(report) {
    const user = global.CobraApp.getUser();
    const cargaId = global.CobraDB.newId('carga');
    const nowIso = new Date().toISOString();

    const [existingFacturas, allRucs] = await Promise.all([
      global.CobraDB.getAll('facturas'),
      global.CobraDB.getAll('clientes_ruc')
    ]);
    const byId = new Map(existingFacturas.map((f) => [f.id, f]));
    const rucMap = new Map(allRucs.map((r) => [r.ruc, r]));

    let nuevos = 0;
    let actualizados = 0;
    const toSave = [];

    for (const item of report.validRows) {
      const sunat = rucMap.get(item.ruc);
      const useSunatLoc = sunat && !sunat.demo && sunat.fuente !== 'Demo';
      const dist = item.distrito || (useSunatLoc && sunat.distrito) || '';
      const prov = item.provincia || (useSunatLoc && sunat.provincia) || '';
      const dep = item.departamento || (useSunatLoc && sunat.departamento) || '';
      let ubigeo = (useSunatLoc && sunat.ubigeo) || '';
      if (!ubigeo && dist && global.CobraUbigeos) {
        const match = global.CobraUbigeos.buscarPorNombres(dist, prov, dep);
        if (match) ubigeo = match.ubigeo;
      }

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
          celular: item.celular || prev.celular || '',
          email: item.email || prev.email || '',
          direccion: item.direccion || prev.direccion || (useSunatLoc && sunat.direccion) || '',
          distrito: dist || prev.distrito || '',
          provincia: prov || prev.provincia || '',
          departamento: dep || prev.departamento || '',
          ubigeo: ubigeo || prev.ubigeo || '',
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
          celular: item.celular || '',
          email: item.email || '',
          direccion: item.direccion || (useSunatLoc && sunat.direccion) || '',
          distrito: dist,
          provincia: prov,
          departamento: dep,
          ubigeo,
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

    lastCargaId = cargaId;
    return cargaRecord;
  }

  async function enrichReportWithSunat(report, onProgress, { skipOnline = false } = {}) {
    const allRucs = await global.CobraDB.getAll('clientes_ruc');
    const rucMap = new Map(allRucs.map((r) => [r.ruc, r]));
    const uniqueValidRucs = [...new Set(report.validRows.map((r) => r.ruc))];

    const inCache = [];
    const missing = [];
    for (const ruc of uniqueValidRucs) {
      const existing = rucMap.get(ruc);
      if (existing && !existing.pendiente && existing.fuente !== 'Pendiente') {
        inCache.push(ruc);
      } else {
        missing.push(ruc);
      }
    }

    let onlineRes = { total: 0, okCount: 0, pendingCount: 0, demoUsed: false };
    if (!skipOnline && missing.length > 0 && global.CobraRuc) {
      onlineRes = await global.CobraRuc.consultarLoteEnLinea(missing, {
        forceRefresh: true,
        onProgress
      });
    }

    const refreshedRucs = await global.CobraDB.getAll('clientes_ruc');
    const refreshedMap = new Map(refreshedRucs.map((r) => [r.ruc, r]));
    const demoUsed =
      onlineRes.demoUsed ||
      uniqueValidRucs.some((ruc) => {
        const info = refreshedMap.get(ruc);
        return info && (info.demo || info.fuente === 'Demo');
      });

    report.sunatSummary = {
      totalRucs: uniqueValidRucs.length,
      fromCache: inCache.length,
      queriedOnline: onlineRes.okCount,
      pending: uniqueValidRucs.filter((ruc) => {
        const info = refreshedMap.get(ruc);
        return !info || info.pendiente || info.fuente === 'Pendiente';
      }).length,
      alerts: uniqueValidRucs.filter((ruc) => {
        const info = refreshedMap.get(ruc);
        return global.CobraRuc && global.CobraRuc.esAlertaRuc(info);
      }).length,
      demoUsed
    };
    report.rucMap = refreshedMap;
    return report;
  }

  function renderManualMappingCard(info) {
    const fieldsToMap = [
      'ruc',
      'cliente',
      'comprobante',
      'fechaVencimiento',
      'saldo',
      'fechaEmision',
      'vendedor',
      'zona',
      'celular',
      'email',
      'direccion',
      'distrito',
      'provincia',
      'departamento'
    ];

    const optionsHtml = (selectedIdx) =>
      `<option value="">-- No usar / Omitir --</option>` +
      info.headerLabels
        .map(
          (lbl, idx) =>
            `<option value="${idx}" ${selectedIdx === idx ? 'selected' : ''}>Columna ${idx + 1}: ${escapeHtml(lbl || '(vacía)')}</option>`
        )
        .join('');

    const rowSelectorHtml =
      info.candidateRows && info.candidateRows.length > 1
        ? `<div class="form-group" style="max-width:420px;margin-bottom:12px;">
             <label for="map-header-row-select">Fila de títulos detectada</label>
             <select id="map-header-row-select">
               ${info.candidateRows
                 .map(
                   (r) =>
                     `<option value="${r.index}" ${r.index === info.headerIndex ? 'selected' : ''}>Fila ${r.index + 1}: ${escapeHtml(r.labels.slice(0, 5).join(' | '))}</option>`
                 )
                 .join('')}
             </select>
           </div>`
        : '';

    return `
      <div class="card" id="manual-mapping-card">
        <div class="card-header">
          <h3 class="card-title" style="color:var(--warning);">Asignar columnas manualmente — Hoja "${escapeHtml(info.sheetName)}" (Fila ${info.headerIndex + 1})</h3>
        </div>
        <p style="color:var(--text-muted);margin-top:0;">
          No se detectaron todas las columnas obligatorias (<strong>${info.missingFields.map((f) => FIELD_LABELS[f] || f).join(', ')}</strong>).
          Asigna las columnas de tu archivo; recordaremos esta configuración para próximas cargas.
        </p>
        ${rowSelectorHtml}
        <div class="grid-3">
          ${fieldsToMap
            .map(
              (f) => `
            <div class="form-group" style="margin-bottom:8px;">
              <label for="map-col-${f}">${escapeHtml(FIELD_LABELS[f] || f)}</label>
              <select id="map-col-${f}" data-map-field="${f}">
                ${optionsHtml(info.currentMap[f])}
              </select>
            </div>`
            )
            .join('')}
        </div>
        <div style="display:flex;gap:8px;margin-top:12px;">
          <button type="button" class="btn btn-primary" id="btn-apply-manual-map">Aplicar mapeo y validar</button>
          <button type="button" class="btn btn-outline" id="btn-cancel-manual-map">Cancelar</button>
        </div>
      </div>
    `;
  }

  function renderValidationReport(report) {
    if (report.needsManualMapping && report.mappingPromptInfo) {
      return renderManualMappingCard(report.mappingPromptInfo);
    }

    const newCount = report.validRows.filter((r) => !r.isUpdate).length;
    const updCount = report.validRows.filter((r) => r.isUpdate).length;
    const rucMap = report.rucMap || new Map();
    const sum = report.sunatSummary || {
      totalRucs: 0,
      fromCache: 0,
      queriedOnline: 0,
      pending: 0,
      alerts: 0,
      demoUsed: false
    };

    return `
      <div class="card" id="import-report-card">
        <div class="card-header">
          <h3 class="card-title">Reporte de validación — ${escapeHtml(report.fileName)}</h3>
          <div style="display:flex;gap:8px;flex-wrap:wrap;">
            ${
              sum.pending > 0
                ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-retry-pending-import">Reintentar pendientes (${sum.pending})</button>`
                : ''
            }
            <button type="button" class="btn btn-outline btn-sm" id="btn-cancel-import">Cancelar</button>
            <button type="button" class="btn btn-primary btn-sm" id="btn-confirm-import" ${report.validRows.length === 0 ? 'disabled' : ''}>
              Confirmar y guardar ${report.validRows.length} válida(s)
            </button>
          </div>
        </div>

        ${
          sum.demoUsed
            ? `<div class="alert alert-info">
                <strong>Modo demo en consulta en línea:</strong> no se configuró <code>RUC_API_TOKEN</code> en el servidor.
              </div>`
            : ''
        }
        ${
          sum.alerts > 0
            ? `<div class="alert alert-danger">
                <strong>⚠ Alerta SUNAT:</strong> ${sum.alerts} RUC(s) tienen estado distinto de <strong>ACTIVO</strong> o condición distinta de <strong>HABIDO</strong>.
              </div>`
            : ''
        }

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
            <div class="kpi-label">Cruce SUNAT (${sum.totalRucs} RUCs)</div>
            <div class="kpi-value" style="font-size:18px;">${sum.fromCache} padrón/caché · ${sum.queriedOnline} en línea</div>
            <div class="kpi-sub">${sum.pending} pendiente(s) · ${sum.alerts} alerta(s)</div>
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
               <div class="table-wrap" style="max-height:240px;overflow-y:auto;margin-bottom:14px;">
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
               <div class="table-wrap" style="max-height:240px;overflow-y:auto;">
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
                       <th>SUNAT</th>
                     </tr>
                   </thead>
                   <tbody>
                     ${report.validRows
                       .slice(0, 100)
                       .map((v) => {
                         const sunatInfo = rucMap.get(v.ruc);
                         const isAlert = global.CobraRuc && global.CobraRuc.esAlertaRuc(sunatInfo);
                         return `
                         <tr ${isAlert ? 'style="background:#fef2f2;"' : ''}>
                           <td><span class="badge ${v.isUpdate ? 'badge-preaviso' : 'badge-baja'}">${v.isUpdate ? 'Actualiza' : 'Nuevo'}</span></td>
                           <td>${escapeHtml(v.ruc)}</td>
                           <td>${escapeHtml(v.cliente)}</td>
                           <td>${escapeHtml(v.comprobante)}</td>
                           <td>${escapeHtml(formatearFechaLatam(v.fechaVencimiento))}</td>
                           <td class="num">${escapeHtml(formatearMoneda(v.saldo))}</td>
                           <td>${escapeHtml(v.vendedor)}</td>
                           <td>${global.CobraRuc ? global.CobraRuc.renderSunatBadge(sunatInfo) : '-'}</td>
                         </tr>`;
                       })
                       .join('')}
                   </tbody>
                 </table>
               </div>`
            : ''
        }
      </div>
    `;
  }

  function groupClientsForStep2(facturas, rucMap) {
    const unexported = facturas.filter((f) => !f.exportadoCentralAt && Number(f.saldo) > 0 && f.estado !== 'BAJA');
    const byRuc = new Map();

    for (const f of unexported) {
      if (!byRuc.has(f.ruc)) {
        const sunat = rucMap.get(f.ruc);
        byRuc.set(f.ruc, {
          ruc: f.ruc,
          cliente: f.cliente,
          docCount: 0,
          saldoTotal: 0,
          inLastLoad: false,
          direccion: f.direccion || '',
          distrito: f.distrito || '',
          provincia: f.provincia || '',
          departamento: f.departamento || '',
          ubigeo: f.ubigeo || (sunat && sunat.ubigeo) || '',
          celular: f.celular || '',
          email: f.email || '',
          sunat
        });
      }
      const grp = byRuc.get(f.ruc);
      grp.docCount += 1;
      grp.saldoTotal += Number(f.saldo) || 0;
      if (lastCargaId && (f.cargaId === lastCargaId || f.ultimaCargaId === lastCargaId)) {
        grp.inLastLoad = true;
      }
      if (!grp.direccion && f.direccion) grp.direccion = f.direccion;
      if (!grp.distrito && f.distrito) grp.distrito = f.distrito;
      if (!grp.provincia && f.provincia) grp.provincia = f.provincia;
      if (!grp.departamento && f.departamento) grp.departamento = f.departamento;
      if (!grp.celular && f.celular) grp.celular = f.celular;
      if (!grp.email && f.email) grp.email = f.email;
    }

    const clients = [...byRuc.values()].map((c) => {
      const missing = [];
      if (!c.direccion.trim()) missing.push('Dirección');
      if (!c.distrito.trim()) missing.push('Distrito');
      if (!c.provincia.trim()) missing.push('Provincia');
      if (!c.departamento.trim()) missing.push('Departamento');
      return { ...c, missing, hasPendingData: missing.length > 0 };
    });

    clients.sort((a, b) => Number(b.hasPendingData) - Number(a.hasPendingData) || b.saldoTotal - a.saldoTotal);
    return clients;
  }

  async function applyClientEditsToFacturas(ruc, fields) {
    const user = global.CobraApp.getUser();
    const facturas = await global.CobraDB.getAll('facturas');
    const targets = facturas.filter(
      (f) => f.ruc === ruc && !f.exportadoCentralAt && Number(f.saldo) > 0 && f.estado !== 'BAJA'
    );
    if (!targets.length) return 0;

    let ubigeo = fields.ubigeo || '';
    if (!ubigeo && fields.distrito && global.CobraUbigeos) {
      const match = global.CobraUbigeos.buscarPorNombres(
        fields.distrito,
        fields.provincia,
        fields.departamento
      );
      if (match) ubigeo = match.ubigeo;
    }

    const nowIso = new Date().toISOString();
    const updated = targets.map((f) => ({
      ...f,
      direccion: fields.direccion,
      distrito: fields.distrito,
      provincia: fields.provincia,
      departamento: fields.departamento,
      ubigeo: ubigeo || f.ubigeo || '',
      celular: fields.celular,
      email: fields.email,
      updatedAt: nowIso
    }));

    await global.CobraDB.putMany('facturas', updated);
    await global.CobraDB.logAudit({
      usuario: user?.username,
      rol: user?.role,
      modulo: 'Carga Excel (Paso 2)',
      accion: 'Completar datos cliente',
      detalle: `RUC ${ruc} (${targets[0].cliente}): aplicado a ${updated.length} comprobante(s) [Dir: ${fields.direccion || '-'}, ${fields.distrito}/${fields.provincia}/${fields.departamento}, Cel: ${fields.celular || '-'}]`
    });

    return updated.length;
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
          const sunat = await global.CobraDB.getByKey('clientes_ruc', rucCheck.value);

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
            email: '',
            direccion: (sunat && sunat.direccion) || '',
            distrito: (sunat && sunat.distrito) || '',
            provincia: (sunat && sunat.provincia) || '',
            departamento: (sunat && sunat.departamento) || '',
            ubigeo: (sunat && sunat.ubigeo) || '',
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

          lastCargaId = cargaId;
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

    const [cargas, padronStatus, facturas, rucsList] = await Promise.all([
      global.CobraDB.getAll('cargas'),
      global.CobraDB.getPadronStatus(),
      global.CobraDB.getAll('facturas'),
      global.CobraDB.getAll('clientes_ruc')
    ]);
    cargas.sort((a, b) => String(b.fecha).localeCompare(String(a.fecha)));
    const rucMap = new Map(rucsList.map((r) => [r.ruc, r]));

    if (!lastCargaId && cargas.length > 0) {
      lastCargaId = cargas[0].id;
    }

    const allClients = groupClientsForStep2(facturas, rucMap);
    const pendingClientsCount = allClients.filter((c) => c.hasPendingData).length;
    const visibleClients = showOnlyPendingClients
      ? allClients.filter((c) => c.hasPendingData)
      : allClients;

    const unexportedDocs = facturas.filter(
      (f) => !f.exportadoCentralAt && Number(f.saldo) > 0 && f.estado !== 'BAJA'
    );
    const lastLoadDocs = lastCargaId
      ? unexportedDocs.filter((f) => f.cargaId === lastCargaId || f.ultimaCargaId === lastCargaId)
      : [];
    const effectiveScope = step3Scope === 'last_load' && lastLoadDocs.length > 0 ? 'last_load' : 'all_unexported';
    const exportTargets = effectiveScope === 'last_load' ? lastLoadDocs : unexportedDocs;
    const exportMissingItems = exportTargets.filter(
      (f) => !String(f.direccion || '').trim() || !String(f.distrito || '').trim() || !String(f.provincia || '').trim() || !String(f.departamento || '').trim()
    );
    const exportSunatAlerts = exportTargets.filter((f) => global.CobraRuc && global.CobraRuc.esAlertaRuc(rucMap.get(f.ruc)));

    const padronBadge = padronStatus.loaded
      ? `<span class="badge ${padronStatus.isStale ? 'semaforo-ambar' : 'semaforo-verde'}">Padrón SUNAT del ${escapeHtml(formatearFechaLatam(padronStatus.meta.fechaCarga))}</span>
         ${padronStatus.isStale ? '<span class="badge semaforo-rojo">⚠ Actualiza el padrón (+7 días)</span>' : ''}`
      : '<span class="badge semaforo-na">Sin padrón SUNAT cargado</span>';

    const ubigeoDatalistHtml = global.CobraUbigeos
      ? `<datalist id="ubigeo-autocomplete-list">
           ${global.CobraUbigeos.listarOpciones()
             .map((o) => `<option value="${escapeHtml(o.label)}"></option>`)
             .join('')}
         </datalist>`
      : '';

    container.innerHTML = `
      ${ubigeoDatalistHtml}

      <div class="stepper">
        <div class="step-pill active"><span class="step-num">1</span> PASO 1 · Subir y validar Excel</div>
        <div class="step-pill ${allClients.length ? 'active' : ''}"><span class="step-num">2</span> PASO 2 · Completar datos por cliente</div>
        <div class="step-pill ${exportTargets.length ? 'active' : ''}"><span class="step-num">3</span> PASO 3 · Exportar a Equifax</div>
      </div>

      <!-- PASO 1 -->
      <div class="card">
        <div class="card-header">
          <h3 class="card-title">PASO 1 — Subir Excel (.xlsx / .csv)</h3>
          <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap;">
            ${padronBadge}
            <button type="button" class="btn btn-secondary btn-sm" id="btn-manual-invoice">
              + Agregar factura a mano
            </button>
          </div>
        </div>
        <p style="color:var(--text-muted);margin-top:0;">
          Detecta encabezados hasta la fila 30 (incluyendo 2 filas o celdas combinadas), reconoce múltiples formatos de fechas peruanas/ISO y cruza automáticamente los RUC con los datos SUNAT guardados (y en línea para los que falten).
        </p>
        <div class="toolbar">
          <input type="file" id="excel-file-input" accept=".xlsx,.xls,.csv" style="max-width:420px;" />
          <button type="button" class="btn btn-primary" id="btn-validate-excel">Analizar y validar</button>
        </div>
        <div id="excel-progress-box" class="progress-wrap hidden"></div>
        <div id="excel-error-box" class="alert alert-danger hidden"></div>
      </div>

      <div id="excel-report-slot"></div>

      <!-- PASO 2 -->
      <div class="card" id="step2-clients-card">
        <div class="card-header">
          <div>
            <h3 class="card-title">PASO 2 — Validar SUNAT y completar datos por cliente antes de exportar (${allClients.length} clientes)</h3>
            <span style="font-size:12.5px;font-weight:600;color:${pendingClientsCount > 0 ? '#92400e' : 'var(--success)'};">
              ${pendingClientsCount} cliente(s) con datos pendientes (Dirección, Distrito, Provincia o Departamento)
            </span>
          </div>
          <label style="display:inline-flex;align-items:center;gap:6px;cursor:pointer;font-weight:600;">
            <input type="checkbox" id="chk-only-pending-clients" ${showOnlyPendingClients ? 'checked' : ''} style="width:auto;" />
            Mostrar solo clientes con datos pendientes
          </label>
        </div>

        <div style="background:var(--surface-alt);border:1px solid var(--border);border-radius:8px;padding:12px;margin-bottom:14px;">
          <div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:8px;">
            <strong style="font-size:13px;">Padrón SUNAT gratuito (local, sin límite de consultas)</strong>
            <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap;">${padronBadge}</div>
          </div>
          <div class="toolbar" style="margin-bottom:0;">
            <input type="file" id="padron-file-input" accept=".txt" class="hidden" />
            <button type="button" class="btn btn-outline btn-sm" id="btn-upload-padron">Subir padrón SUNAT</button>
            ${
              allClients.some((c) => !c.sunat || c.sunat.pendiente || c.sunat.fuente === 'Pendiente')
                ? `<button type="button" class="btn btn-secondary btn-sm" id="btn-step2-validate-online">
                     Validar RUC faltantes en línea (${allClients.filter((c) => !c.sunat || c.sunat.pendiente || c.sunat.fuente === 'Pendiente').length})
                   </button>`
                : ''
            }
            <span style="font-size:12px;color:var(--text-light);">
              ${padronStatus.loaded ? `Archivo: ${escapeHtml(padronStatus.meta.archivo)} · ${padronStatus.meta.encontrados} coincidencia(s)` : 'Acepta padron_reducido_ruc.txt (latin1, separado por "|", >1 GB por streaming)'}
            </span>
          </div>
          <div id="padron-progress-box" class="progress-wrap hidden"></div>
          <div id="step2-online-progress" class="progress-wrap hidden"></div>
        </div>

        ${
          visibleClients.length === 0
            ? `<p style="color:var(--text-light);">${allClients.length === 0 ? 'No hay clientes pendientes de exportar.' : '¡Todos los clientes tienen sus datos obligatorios completos!'}</p>`
            : `<div class="table-wrap">
                <table>
                  <thead>
                    <tr>
                      <th>Cliente / RUC</th>
                      <th>Docs / Saldo</th>
                      <th>SUNAT</th>
                      <th style="min-width:230px;">Dirección (*)</th>
                      <th style="min-width:240px;">Distrito / Provincia / Departamento (*)</th>
                      <th style="min-width:130px;">Celular / Email</th>
                      <th>Acción</th>
                    </tr>
                  </thead>
                  <tbody>
                    ${visibleClients
                      .map((c) => {
                        const sunatDir = c.sunat && c.sunat.direccion ? c.sunat.direccion : '';
                        return `
                        <tr data-client-ruc="${escapeHtml(c.ruc)}">
                          <td>
                            <strong>${escapeHtml(c.cliente)}</strong>
                            <div style="font-size:12px;color:var(--text-light);">RUC: ${escapeHtml(c.ruc)}</div>
                          </td>
                          <td>
                            <strong>${c.docCount} doc(s)</strong>
                            <div style="font-size:12px;">${formatearMoneda(c.saldoTotal)}</div>
                          </td>
                          <td>${global.CobraRuc ? global.CobraRuc.renderSunatBadge(c.sunat) : '-'}</td>
                          <td>
                            <input type="text" class="cli-dir ${!c.direccion.trim() ? 'missing-field' : ''}" value="${escapeHtml(c.direccion)}" placeholder="Dirección fiscal" />
                            ${
                              sunatDir && sunatDir !== c.direccion
                                ? `<button type="button" class="btn btn-outline btn-sm btn-use-sunat-dir" style="margin-top:4px;font-size:11px;padding:3px 7px;" data-sunat-dir="${escapeHtml(sunatDir)}" data-sunat-dist="${escapeHtml(c.sunat.distrito || '')}" data-sunat-prov="${escapeHtml(c.sunat.provincia || '')}" data-sunat-dep="${escapeHtml(c.sunat.departamento || '')}" data-sunat-ubigeo="${escapeHtml(c.sunat.ubigeo || '')}">
                                     Usar dirección SUNAT
                                   </button>`
                                : ''
                            }
                          </td>
                          <td>
                            <input type="text" list="ubigeo-autocomplete-list" class="cli-ubigeo-search" placeholder="Buscar ubigeo (ej. ATE, LOS OLIVOS)..." style="margin-bottom:4px;font-size:12px;padding:5px 8px;" />
                            <div style="display:grid;grid-template-columns:1fr 1fr 1fr;gap:4px;">
                              <input type="text" class="cli-dist ${!c.distrito.trim() ? 'missing-field' : ''}" value="${escapeHtml(c.distrito)}" placeholder="Distrito" title="Distrito" style="padding:5px 6px;font-size:12px;" />
                              <input type="text" class="cli-prov ${!c.provincia.trim() ? 'missing-field' : ''}" value="${escapeHtml(c.provincia)}" placeholder="Provincia" title="Provincia" style="padding:5px 6px;font-size:12px;" />
                              <input type="text" class="cli-dep ${!c.departamento.trim() ? 'missing-field' : ''}" value="${escapeHtml(c.departamento)}" placeholder="Depto." title="Departamento" style="padding:5px 6px;font-size:12px;" />
                            </div>
                          </td>
                          <td>
                            <input type="text" class="cli-cel" value="${escapeHtml(c.celular)}" placeholder="Celular" style="margin-bottom:4px;padding:6px 8px;font-size:12px;" />
                            <input type="email" class="cli-email" value="${escapeHtml(c.email)}" placeholder="Email" style="padding:6px 8px;font-size:12px;" />
                          </td>
                          <td>
                            <button type="button" class="btn btn-primary btn-sm btn-save-client-row">Guardar</button>
                          </td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </div>

      <!-- PASO 3 -->
      <div class="card" id="step3-export-card">
        <div class="card-header">
          <h3 class="card-title">PASO 3 — Exportar a Equifax (Hoja "Datos", 31 columnas)</h3>
        </div>
        <div class="toolbar">
          <label style="font-weight:600;">Alcance:</label>
          <select id="step3-scope" style="width:auto;min-width:260px;">
            <option value="last_load" ${effectiveScope === 'last_load' ? 'selected' : ''} ${lastLoadDocs.length === 0 ? 'disabled' : ''}>
              Solo documentos de esta carga (${lastLoadDocs.length})
            </option>
            <option value="all_unexported" ${effectiveScope === 'all_unexported' ? 'selected' : ''}>
              Todos los nunca exportados (${unexportedDocs.length})
            </option>
          </select>
        </div>

        ${
          exportMissingItems.length > 0
            ? `<div class="alert alert-warning">
                 <strong>Datos obligatorios faltantes en ${exportMissingItems.length} documento(s):</strong>
                 ${escapeHtml([...new Set(exportMissingItems.map((f) => `${f.cliente} (${f.ruc})`))].slice(0, 8).join(', '))}${exportMissingItems.length > 8 ? '...' : ''}.
                 Puedes completarlos arriba en el Paso 2 o continuar con la descarga.
               </div>`
            : ''
        }
        ${
          exportSunatAlerts.length > 0
            ? `<div class="alert alert-danger">
                 <strong>⚠ Alerta SUNAT:</strong> ${exportSunatAlerts.length} documento(s) corresponden a RUC que no está ACTIVO y HABIDO.
               </div>`
            : ''
        }

        <div style="display:flex;gap:10px;align-items:center;flex-wrap:wrap;">
          <button type="button" class="btn btn-primary" style="padding:12px 22px;font-size:15px;" id="btn-step3-equifax" ${exportTargets.length === 0 ? 'disabled' : ''}>
            Descargar Excel para Equifax (${exportTargets.length} doc.)
          </button>
          <span style="font-size:13px;color:var(--text-muted);">
            Total a exportar: <strong>${formatearMoneda(exportTargets.reduce((s, f) => s + (Number(f.saldo) || 0), 0))}</strong>
          </span>
        </div>
      </div>

      <!-- HISTORIAL DE CARGAS -->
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
    const excelProgBox = container.querySelector('#excel-progress-box');
    const padronProgBox = container.querySelector('#padron-progress-box');

    const renderOnlineProgress = (box, { done, total }) => {
      box.classList.remove('hidden');
      const pct = total ? Math.round((done / total) * 100) : 100;
      box.innerHTML = `
        <div class="progress-label"><span>Consultando SUNAT en línea: ${done} de ${total}</span><span>${pct}%</span></div>
        <div class="progress-track"><div class="progress-fill" style="width:${pct}%"></div></div>
      `;
    };

    const attachReportHandlers = () => {
      const btnCancel = reportSlot.querySelector('#btn-cancel-import');
      const btnConfirm = reportSlot.querySelector('#btn-confirm-import');
      const btnRetry = reportSlot.querySelector('#btn-retry-pending-import');
      const btnApplyMap = reportSlot.querySelector('#btn-apply-manual-map');
      const btnCancelMap = reportSlot.querySelector('#btn-cancel-manual-map');
      const rowSelectMap = reportSlot.querySelector('#map-header-row-select');

      if (rowSelectMap && pendingImport && pendingImport.mappingPromptInfo) {
        rowSelectMap.addEventListener('change', () => {
          const info = pendingImport.mappingPromptInfo;
          const idx = Number(rowSelectMap.value);
          const cand = (info.candidateRows || []).find((r) => r.index === idx);
          if (cand) {
            info.headerIndex = cand.index;
            info.dataStartIndex = cand.index + 1;
            info.headerLabels = cand.labels;
            info.currentMap = {};
            reportSlot.innerHTML = renderValidationReport(pendingImport);
            attachReportHandlers();
          }
        });
      }

      if (btnCancelMap) {
        btnCancelMap.addEventListener('click', () => {
          pendingImport = null;
          reportSlot.innerHTML = '';
        });
      }

      if (btnApplyMap && pendingImport && pendingImport.mappingPromptInfo) {
        btnApplyMap.addEventListener('click', async () => {
          if (!pendingFileRef) {
            return global.CobraApp.toast('Vuelve a seleccionar el archivo Excel.', 'warning');
          }
          const info = pendingImport.mappingPromptInfo;
          const customMap = {};
          const prefsToSave = {};
          reportSlot.querySelectorAll('[data-map-field]').forEach((sel) => {
            if (sel.value !== '') {
              const colIdx = Number(sel.value);
              const field = sel.dataset.mapField;
              customMap[field] = colIdx;
              const normCol = normalizarEncabezado(info.headerLabels[colIdx]);
              if (normCol) prefsToSave[normCol] = field;
            }
          });

          const stillMissing = REQUIRED_FIELDS.filter((f) => customMap[f] === undefined);
          if (stillMissing.length > 0) {
            return global.CobraApp.toast(
              `Faltan asignar: ${stillMissing.map((f) => FIELD_LABELS[f] || f).join(', ')}`,
              'error'
            );
          }

          await global.CobraDB.saveColumnMappingPrefs(prefsToSave);
          const revalidated = await validateWorkbook(pendingFileRef, {
            manualMappings: {
              [info.sheetName]: {
                headerIndex: info.headerIndex,
                dataStartIndex: info.dataStartIndex,
                headerLabels: info.headerLabels,
                map: customMap
              }
            }
          });
          await enrichReportWithSunat(revalidated, (p) => renderOnlineProgress(excelProgBox, p));
          excelProgBox.classList.add('hidden');
          pendingImport = revalidated;
          reportSlot.innerHTML = renderValidationReport(pendingImport);
          attachReportHandlers();
        });
      }

      if (btnCancel) {
        btnCancel.addEventListener('click', () => {
          pendingImport = null;
          reportSlot.innerHTML = '';
        });
      }

      if (btnRetry) {
        btnRetry.addEventListener('click', async () => {
          if (!pendingImport) return;
          btnRetry.disabled = true;
          await global.CobraRuc.reintentarPendientes((p) => renderOnlineProgress(excelProgBox, p));
          await enrichReportWithSunat(pendingImport, (p) => renderOnlineProgress(excelProgBox, p), {
            skipOnline: true
          });
          excelProgBox.classList.add('hidden');
          reportSlot.innerHTML = renderValidationReport(pendingImport);
          attachReportHandlers();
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
            step3Scope = 'last_load';
            global.CobraApp.toast(
              `Carga guardada: ${saved.nuevos} nuevos, ${saved.actualizados} actualizados. Completa los datos en el Paso 2.`,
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

    // Padrón SUNAT
    const padronInput = container.querySelector('#padron-file-input');
    container.querySelector('#btn-upload-padron').addEventListener('click', () => {
      padronInput.value = '';
      padronInput.click();
    });

    padronInput.addEventListener('change', async () => {
      const file = padronInput.files && padronInput.files[0];
      if (!file) return;

      const btnPadron = container.querySelector('#btn-upload-padron');
      btnPadron.disabled = true;
      padronProgBox.classList.remove('hidden');

      try {
        const existingFacturas = await global.CobraDB.getAll('facturas');
        const targetRucs = new Set(existingFacturas.map((f) => f.ruc).filter(Boolean));
        if (pendingImport && pendingImport.validRows) {
          pendingImport.validRows.forEach((r) => targetRucs.add(r.ruc));
        }

        const res = await global.CobraRuc.procesarPadronStream(file, targetRucs, (p) => {
          const mbRead = (p.bytesRead / (1024 * 1024)).toFixed(1);
          const mbTotal = (p.totalBytes / (1024 * 1024)).toFixed(1);
          padronProgBox.innerHTML = `
            <div class="progress-label">
              <span>Leyendo padrón SUNAT: ${p.percent}% (${mbRead} / ${mbTotal} MB) · Encontrados: ${p.encontrados}</span>
              <span>${p.totalLineas.toLocaleString('es-PE')} líneas</span>
            </div>
            <div class="progress-track"><div class="progress-fill" style="width:${p.percent}%"></div></div>
          `;
        });

        const user = global.CobraApp.getUser();
        await global.CobraDB.logAudit({
          usuario: user?.username,
          rol: user?.role,
          modulo: 'Padrón SUNAT',
          accion: 'Cargar padrón SUNAT',
          detalle: `${file.name}: ${res.encontrados} RUC(s) encontrados de ${targetRucs.size} en cartera`
        });

        if (pendingImport && !pendingImport.needsManualMapping) {
          await enrichReportWithSunat(pendingImport, (p) => renderOnlineProgress(excelProgBox, p));
          excelProgBox.classList.add('hidden');
        }

        global.CobraApp.toast(
          `Padrón procesado: ${res.encontrados} RUC(s) actualizados, ${res.faltantes.length} sin coincidencia.`,
          'success'
        );
        await render(container);
      } catch (err) {
        padronProgBox.classList.add('hidden');
        global.CobraApp.toast(err.message || 'No se pudo procesar el padrón SUNAT.', 'error');
      } finally {
        btnPadron.disabled = false;
      }
    });

    // Validar Excel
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
        pendingFileRef = file;
        const report = await validateWorkbook(file);
        if (!report.needsManualMapping && report.validRows.length > 0) {
          await enrichReportWithSunat(report, (p) => renderOnlineProgress(excelProgBox, p));
        }
        excelProgBox.classList.add('hidden');
        pendingImport = report;
        reportSlot.innerHTML = renderValidationReport(pendingImport);
        attachReportHandlers();
      } catch (err) {
        excelProgBox.classList.add('hidden');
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

    // Paso 2 handlers
    const btnStep2Online = container.querySelector('#btn-step2-validate-online');
    if (btnStep2Online) {
      btnStep2Online.addEventListener('click', async () => {
        const missingRucs = allClients
          .filter((c) => !c.sunat || c.sunat.pendiente || c.sunat.fuente === 'Pendiente')
          .map((c) => c.ruc);
        if (!missingRucs.length) return;
        btnStep2Online.disabled = true;
        const step2Prog = container.querySelector('#step2-online-progress');
        const res = await global.CobraRuc.consultarLoteEnLinea(missingRucs, {
          forceRefresh: true,
          onProgress: (p) => renderOnlineProgress(step2Prog, p)
        });
        global.CobraApp.toast(
          `SUNAT consultado: ${res.okCount} validado(s), ${res.pendingCount} pendiente(s).`,
          res.pendingCount ? 'warning' : 'success'
        );
        await render(container);
      });
    }

    container.querySelector('#chk-only-pending-clients').addEventListener('change', (e) => {
      showOnlyPendingClients = e.target.checked;
      render(container);
    });

    container.querySelectorAll('tr[data-client-ruc]').forEach((row) => {
      const ruc = row.dataset.clientRuc;
      const dirInput = row.querySelector('.cli-dir');
      const distInput = row.querySelector('.cli-dist');
      const provInput = row.querySelector('.cli-prov');
      const depInput = row.querySelector('.cli-dep');
      const celInput = row.querySelector('.cli-cel');
      const emailInput = row.querySelector('.cli-email');
      const ubigeoSearch = row.querySelector('.cli-ubigeo-search');
      let selectedUbigeo = '';

      const syncMissingHighlight = () => {
        [dirInput, distInput, provInput, depInput].forEach((inp) => {
          inp.classList.toggle('missing-field', !inp.value.trim());
        });
      };

      [dirInput, distInput, provInput, depInput].forEach((inp) => {
        inp.addEventListener('input', syncMissingHighlight);
      });

      if (ubigeoSearch && global.CobraUbigeos) {
        const applyUbigeoSelection = () => {
          const val = ubigeoSearch.value.trim();
          const m = val.match(/\((\d{6})\)$/);
          if (m) {
            const loc = global.CobraUbigeos.resolver(m[1]);
            distInput.value = loc.distrito;
            provInput.value = loc.provincia;
            depInput.value = loc.departamento;
            selectedUbigeo = m[1];
            syncMissingHighlight();
          }
        };
        ubigeoSearch.addEventListener('input', applyUbigeoSelection);
        ubigeoSearch.addEventListener('change', applyUbigeoSelection);
      }

      const btnUseSunat = row.querySelector('.btn-use-sunat-dir');
      if (btnUseSunat) {
        btnUseSunat.addEventListener('click', () => {
          dirInput.value = btnUseSunat.dataset.sunatDir || '';
          if (!distInput.value && btnUseSunat.dataset.sunatDist) distInput.value = btnUseSunat.dataset.sunatDist;
          if (!provInput.value && btnUseSunat.dataset.sunatProv) provInput.value = btnUseSunat.dataset.sunatProv;
          if (!depInput.value && btnUseSunat.dataset.sunatDep) depInput.value = btnUseSunat.dataset.sunatDep;
          if (btnUseSunat.dataset.sunatUbigeo) selectedUbigeo = btnUseSunat.dataset.sunatUbigeo;
          syncMissingHighlight();
          global.CobraApp.toast('Dirección SUNAT aplicada. Pulsa Guardar para confirmar.', 'info');
        });
      }

      row.querySelector('.btn-save-client-row').addEventListener('click', async () => {
        const count = await applyClientEditsToFacturas(ruc, {
          direccion: dirInput.value.trim(),
          distrito: distInput.value.trim().toUpperCase(),
          provincia: provInput.value.trim().toUpperCase(),
          departamento: depInput.value.trim().toUpperCase(),
          ubigeo: selectedUbigeo,
          celular: celInput.value.trim(),
          email: emailInput.value.trim()
        });
        global.CobraApp.toast(`Datos guardados en ${count} comprobante(s) del RUC ${ruc}.`, 'success');
        render(container);
      });
    });

    // Paso 3 handlers
    container.querySelector('#step3-scope').addEventListener('change', (e) => {
      step3Scope = e.target.value;
      render(container);
    });

    const btnStep3 = container.querySelector('#btn-step3-equifax');
    if (btnStep3) {
      btnStep3.addEventListener('click', async () => {
        if (!exportTargets.length) return;
        const cfg = await global.CobraDB.getConfig();
        const prepared = exportTargets.map((f) => global.CobraCentral.buildRowData(f, rucMap, cfg));

        global.CobraCentral.openEquifaxWarningsModal({
          prepared,
          onGoComplete: () => {
            const step2 = container.querySelector('#step2-clients-card');
            if (step2) step2.scrollIntoView({ behavior: 'smooth', block: 'start' });
          },
          onConfirm: async () => {
            try {
              const out = await global.CobraCentral.exportarFacturasEquifax(exportTargets);
              global.CobraApp.toast(
                `Excel Equifax descargado (${out.count} doc(s) marcados como exportados).`,
                'success'
              );
              render(container);
            } catch (err) {
              global.CobraApp.toast(err.message || 'No se pudo exportar a Equifax.', 'error');
            }
          }
        });
      });
    }
  }

  global.CobraImport = {
    validateWorkbook,
    enrichReportWithSunat,
    commitValidImport,
    groupClientsForStep2,
    applyClientEditsToFacturas,
    findHeaderRow,
    mapHeaderColumns
  };

  global.CobraApp.registerView('importar', { render });
})(window);
