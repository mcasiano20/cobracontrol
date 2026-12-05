(function (global) {
  const { formatearMoneda, escapeHtml } = global.CobraValidators;

  const chartInstances = {};

  function destroyCharts() {
    Object.keys(chartInstances).forEach((key) => {
      if (chartInstances[key]) {
        chartInstances[key].destroy();
        delete chartInstances[key];
      }
    });
  }

  function getLastMonthsKeys(count = 6) {
    const keys = [];
    const now = new Date();
    for (let i = count - 1; i >= 0; i -= 1) {
      const dt = new Date(now.getFullYear(), now.getMonth() - i, 1);
      const y = dt.getFullYear();
      const m = String(dt.getMonth() + 1).padStart(2, '0');
      keys.push(`${y}-${m}`);
    }
    return keys;
  }

  async function render(container) {
    destroyCharts();

    const [facturas, pagos] = await Promise.all([
      global.CobraDB.getAll('facturas'),
      global.CobraDB.getAll('pagos')
    ]);

    const currentMonth = new Date().toISOString().slice(0, 7);

    // Totales y montos por estado
    const estados = ['PREVENTIVO', 'CARTA PRE AVISO', 'INFOCORP', 'BAJA'];
    const montoPorEstado = {
      PREVENTIVO: 0,
      'CARTA PRE AVISO': 0,
      INFOCORP: 0,
      BAJA: 0
    };
    const conteoPorEstado = {
      PREVENTIVO: 0,
      'CARTA PRE AVISO': 0,
      INFOCORP: 0,
      BAJA: 0
    };

    let totalCarteraActiva = 0;
    let docsActivos = 0;
    let plazoVencidoCount = 0;
    let plazoVencidoMonto = 0;
    let avisosTotales = 0;
    let avisosPagados = 0;

    const deudaPorCliente = new Map();
    const deudaPorVendedor = new Map();

    facturas.forEach((f) => {
      const saldo = Number(f.saldo) || 0;
      const est = f.estado || 'PREVENTIVO';
      conteoPorEstado[est] = (conteoPorEstado[est] || 0) + 1;

      if (est === 'BAJA') {
        montoPorEstado.BAJA += Number(f.montoPagado || f.montoOriginal || 0);
      } else {
        montoPorEstado[est] = (montoPorEstado[est] || 0) + saldo;
        totalCarteraActiva += saldo;
        docsActivos += 1;
      }

      if (est !== 'BAJA' && f.plazoVenceAt) {
        const sem = global.CobraCartera.getSemaforoInfo(f);
        if (sem.code === 'rojo') {
          plazoVencidoCount += 1;
          plazoVencidoMonto += saldo;
        }
      }

      if (f.avisoAt) {
        avisosTotales += 1;
        const pagosPost = pagos.some(
          (p) =>
            p.facturaId === f.id &&
            new Date(p.createdAt || p.fecha).getTime() >= new Date(f.avisoAt).getTime()
        );
        if (pagosPost || (f.estado === 'BAJA' && Number(f.montoPagado) > 0)) {
          avisosPagados += 1;
        }
      }

      if (saldo > 0 && est !== 'BAJA') {
        const cliKey = `${f.ruc} · ${f.cliente}`;
        deudaPorCliente.set(cliKey, (deudaPorCliente.get(cliKey) || 0) + saldo);
        const vend = f.vendedor || 'Sin asignar';
        deudaPorVendedor.set(vend, (deudaPorVendedor.get(vend) || 0) + saldo);
      }
    });

    const recuperadoMes = pagos
      .filter((p) => String(p.fecha || '').startsWith(currentMonth))
      .reduce((acc, p) => acc + (Number(p.monto) || 0), 0);

    const efectividad = avisosTotales > 0 ? Math.round((avisosPagados / avisosTotales) * 100) : null;

    container.innerHTML = `
      <div class="kpi-grid">
        <div class="kpi-card">
          <div class="kpi-label">Total Cartera Activa</div>
          <div class="kpi-value">${formatearMoneda(totalCarteraActiva)}</div>
          <div class="kpi-sub">${docsActivos} comprobante(s) por cobrar</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Plazo Vencido (Listo Reportar)</div>
          <div class="kpi-value" style="color:var(--danger);">${plazoVencidoCount}</div>
          <div class="kpi-sub">${formatearMoneda(plazoVencidoMonto)} en rojo</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Recuperado este mes</div>
          <div class="kpi-value" style="color:var(--success);">${formatearMoneda(recuperadoMes)}</div>
          <div class="kpi-sub">Mes ${currentMonth}</div>
        </div>
        <div class="kpi-card">
          <div class="kpi-label">Efectividad de Avisos</div>
          <div class="kpi-value">${efectividad === null ? 'N/A' : `${efectividad}%`}</div>
          <div class="kpi-sub">${avisosPagados} de ${avisosTotales} avisos con pago</div>
        </div>
      </div>

      <div class="kpi-grid">
        ${estados
          .map(
            (e) => `
          <div class="kpi-card">
            <div class="kpi-label">${escapeHtml(e)}</div>
            <div class="kpi-value" style="font-size:18px;">${formatearMoneda(montoPorEstado[e] || 0)}</div>
            <div class="kpi-sub">${conteoPorEstado[e] || 0} doc(s)${e === 'BAJA' ? ' (recuperado)' : ''}</div>
          </div>`
          )
          .join('')}
      </div>

      ${
        facturas.length === 0
          ? `<div class="alert alert-info">
              Aún no hay comprobantes en la cartera. Ve a <strong>Cargar Excel</strong> para importar tu archivo o agregar una factura manualmente.
            </div>`
          : ''
      }

      <div class="charts-grid">
        <div class="card">
          <div class="card-header"><h3 class="card-title">Monto por Estado</h3></div>
          <div class="chart-box"><canvas id="chart-estados"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Recuperación por Mes (S/)</h3></div>
          <div class="chart-box"><canvas id="chart-recuperacion"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Top 5 Clientes por Deuda</h3></div>
          <div class="chart-box"><canvas id="chart-top-clientes"></canvas></div>
        </div>
        <div class="card">
          <div class="card-header"><h3 class="card-title">Deuda Activa por Vendedor</h3></div>
          <div class="chart-box"><canvas id="chart-vendedores"></canvas></div>
        </div>
      </div>
    `;

    if (!global.Chart) {
      return;
    }

    // 1. Barras por estado
    chartInstances.estados = new global.Chart(container.querySelector('#chart-estados'), {
      type: 'bar',
      data: {
        labels: estados,
        datasets: [
          {
            label: 'Monto (S/)',
            data: estados.map((e) => Math.round((montoPorEstado[e] || 0) * 100) / 100),
            backgroundColor: ['#0284c7', '#d97706', '#dc2626', '#16a34a'],
            borderRadius: 6
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } }
      }
    });

    // 2. Línea recuperación por mes
    const months = getLastMonthsKeys(6);
    const recByMonth = months.map((m) =>
      Math.round(
        pagos
          .filter((p) => String(p.fecha || '').startsWith(m))
          .reduce((acc, p) => acc + (Number(p.monto) || 0), 0) * 100
      ) / 100
    );

    chartInstances.recuperacion = new global.Chart(
      container.querySelector('#chart-recuperacion'),
      {
        type: 'line',
        data: {
          labels: months,
          datasets: [
            {
              label: 'Recuperado (S/)',
              data: recByMonth,
              borderColor: '#0f766e',
              backgroundColor: 'rgba(15, 118, 110, 0.14)',
              fill: true,
              tension: 0.25
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false
        }
      }
    );

    // 3. Top 5 clientes por deuda
    const topClientes = [...deudaPorCliente.entries()]
      .sort((a, b) => b[1] - a[1])
      .slice(0, 5);

    chartInstances.topClientes = new global.Chart(
      container.querySelector('#chart-top-clientes'),
      {
        type: 'bar',
        data: {
          labels: topClientes.map(([name]) => (name.length > 26 ? `${name.slice(0, 26)}…` : name)),
          datasets: [
            {
              label: 'Saldo (S/)',
              data: topClientes.map(([, val]) => Math.round(val * 100) / 100),
              backgroundColor: '#1d4ed8',
              borderRadius: 6
            }
          ]
        },
        options: {
          indexAxis: 'y',
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } }
        }
      }
    );

    // 4. Deuda por vendedor
    const vendedoresEntries = [...deudaPorVendedor.entries()].sort((a, b) => b[1] - a[1]);
    chartInstances.vendedores = new global.Chart(
      container.querySelector('#chart-vendedores'),
      {
        type: 'bar',
        data: {
          labels: vendedoresEntries.map(([v]) => v),
          datasets: [
            {
              label: 'Deuda (S/)',
              data: vendedoresEntries.map(([, val]) => Math.round(val * 100) / 100),
              backgroundColor: '#0f766e',
              borderRadius: 6
            }
          ]
        },
        options: {
          responsive: true,
          maintainAspectRatio: false,
          plugins: { legend: { display: false } }
        }
      }
    );
  }

  global.CobraApp.registerView('dashboard', { render });
})(window);
