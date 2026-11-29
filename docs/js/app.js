(function () {
  const DATA = window.MAP_DASHBOARD_DATA;
  if (!DATA) return;

  const EMERALD = '#059669';
  const EMERALD_DARK = '#047857';
  const SLATE = '#0f172a';
  const AMBER = '#d97706';
  const CRIMSON = '#b42828';
  const BLUE = '#2563eb';

  const charts = {};

  function formatINR(val) {
    if (val >= 1e6) return '₹' + (val / 1e6).toFixed(2) + 'M';
    if (val >= 1e3) return '₹' + (val / 1e3).toFixed(1) + 'K';
    return '₹' + val.toFixed(0);
  }

  function formatNum(val) {
    return Number(val).toLocaleString('en-IN');
  }

  function formatStatusLabel(status) {
    if (status === 'CRITICAL_SUSPENSION') return 'Critical Freeze';
    if (status === 'FORMAL_SUSPENSION') return 'Formal Suspension';
    if (status === 'CONDITIONAL_PROBATION') return 'Conditional Probation';
    return status;
  }

  // 1. Initialize Global Filters (Date Selects + Multi-Select Chips)
  const startSel = document.getElementById('filter-start-date');
  const endSel = document.getElementById('filter-end-date');
  const mktChipsEl = document.getElementById('filter-marketplace-chips');
  const catChipsEl = document.getElementById('filter-category-chips');

  const selectedMkts = new Set(DATA.meta.marketplaces);
  const selectedCats = new Set(DATA.meta.categories);

  DATA.meta.dates.forEach(function (d, idx) {
    startSel.add(new Option(d, d, idx === 0, idx === 0));
    endSel.add(new Option(d, d, idx === DATA.meta.dates.length - 1, idx === DATA.meta.dates.length - 1));
  });

  function buildChipGroup(container, items, selectedSet) {
    container.innerHTML = '';
    items.forEach(function (item) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'filter-chip active';
      btn.textContent = item;
      btn.setAttribute('aria-pressed', 'true');
      btn.addEventListener('click', function () {
        if (selectedSet.has(item)) {
          if (selectedSet.size === 1) {
            // Clicking the last active chip resets to all selected
            items.forEach(function (i) { selectedSet.add(i); });
          } else {
            selectedSet.delete(item);
          }
        } else {
          selectedSet.add(item);
        }
        syncChipStates(container, selectedSet);
        refreshAllTabs();
      });
      container.appendChild(btn);
    });
  }

  function syncChipStates(container, selectedSet) {
    container.querySelectorAll('.filter-chip').forEach(function (btn) {
      const active = selectedSet.has(btn.textContent);
      btn.classList.toggle('active', active);
      btn.setAttribute('aria-pressed', active ? 'true' : 'false');
    });
  }

  buildChipGroup(mktChipsEl, DATA.meta.marketplaces, selectedMkts);
  buildChipGroup(catChipsEl, DATA.meta.categories, selectedCats);

  function getDateRange() {
    let s = startSel.value;
    let e = endSel.value;
    if (s > e) {
      const tmp = s;
      s = e;
      e = tmp;
    }
    return { start: s, end: e };
  }

  function getFilteredStats() {
    const range = getDateRange();
    return DATA.dailyStats.filter(function (row) {
      return (
        row.date >= range.start &&
        row.date <= range.end &&
        selectedMkts.has(row.marketplace) &&
        selectedCats.has(row.category)
      );
    });
  }

  function getFilteredResellers() {
    const range = getDateRange();
    const sIdx = DATA.meta.dates.indexOf(range.start);
    const eIdx = DATA.meta.dates.indexOf(range.end);

    const mktIdxSet = new Set();
    selectedMkts.forEach(function (m) {
      const idx = DATA.meta.marketplaces.indexOf(m);
      if (idx !== -1) mktIdxSet.add(idx);
    });

    const catIdxSet = new Set();
    selectedCats.forEach(function (c) {
      const idx = DATA.meta.categories.indexOf(c);
      if (idx !== -1) catIdxSet.add(idx);
    });

    const agg = {};
    let totalDef = 0;

    DATA.resellerFacts.forEach(function (f) {
      const dIdx = f[0];
      const mIdx = f[1];
      const cIdx = f[2];
      const rIdx = f[3];
      if (dIdx >= sIdx && dIdx <= eIdx && mktIdxSet.has(mIdx) && catIdxSet.has(cIdx)) {
        if (!agg[rIdx]) {
          const base = DATA.resellers[rIdx];
          agg[rIdx] = {
            name: base.name,
            skus: base.skus,
            marketplaces: new Set(),
            violations: 0,
            deficit: 0
          };
        }
        agg[rIdx].violations += f[4];
        agg[rIdx].deficit += f[5];
        agg[rIdx].marketplaces.add(DATA.meta.marketplaces[mIdx]);
        totalDef += f[5];
      }
    });

    const list = Object.values(agg)
      .map(function (item) {
        item.marketplaces = Array.from(item.marketplaces).sort().join(', ');
        return item;
      })
      .sort(function (a, b) { return b.deficit - a.deficit; });

    return { list: list, totalDeficit: totalDef };
  }

  function getFilteredSuspensions() {
    return DATA.suspensions.filter(function (s) {
      if (!selectedCats.has(s.category)) return false;
      const mkts = s.marketplaces.split(',').map(function (m) { return m.trim(); });
      return mkts.some(function (m) { return selectedMkts.has(m); });
    });
  }

  function destroyChart(id) {
    if (charts[id]) {
      charts[id].destroy();
      delete charts[id];
    }
  }

  // 2. Render Overview + Marketplace Tab
  function updateAnalyticsViews() {
    const rows = getFilteredStats();
    let totalObs = 0;
    let totalViol = 0;
    let totalDef = 0;

    const byDate = {};
    const byCat = {};
    const byMkt = {};

    rows.forEach(function (r) {
      totalObs += r.observations;
      totalViol += r.violations;
      totalDef += r.deficit;

      if (!byDate[r.date]) byDate[r.date] = { violations: 0, deficit: 0 };
      byDate[r.date].violations += r.violations;
      byDate[r.date].deficit += r.deficit;

      if (!byCat[r.category]) byCat[r.category] = 0;
      byCat[r.category] += r.violations;

      if (!byMkt[r.marketplace]) byMkt[r.marketplace] = 0;
      byMkt[r.marketplace] += r.deficit;
    });

    const compliance = totalObs > 0 ? ((totalObs - totalViol) / totalObs) * 100 : 100;
    const avgDef = totalViol > 0 ? totalDef / totalViol : 0;

    document.getElementById('kpi-compliance').textContent = compliance.toFixed(2) + '%';
    document.getElementById('kpi-observations-sub').textContent = formatNum(totalObs) + ' observations audited';
    document.getElementById('kpi-violations').textContent = formatNum(totalViol);
    document.getElementById('kpi-deficit').textContent = formatINR(totalDef);
    document.getElementById('kpi-avg-deficit').textContent = formatINR(avgDef);

    // Chart 1: Daily Trend
    const dates = Object.keys(byDate).sort();
    destroyChart('daily');
    charts.daily = new Chart(document.getElementById('chart-daily-trend'), {
      type: 'bar',
      data: {
        labels: dates,
        datasets: [
          {
            label: 'Violations',
            data: dates.map(function (d) { return byDate[d].violations; }),
            backgroundColor: 'rgba(5, 150, 105, 0.78)',
            borderRadius: 4,
            yAxisID: 'y'
          },
          {
            label: 'Deficit (₹M)',
            data: dates.map(function (d) { return +(byDate[d].deficit / 1e6).toFixed(2); }),
            type: 'line',
            borderColor: SLATE,
            backgroundColor: SLATE,
            tension: 0.3,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { beginAtZero: true, title: { display: true, text: 'Violations' } },
          y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Deficit (₹M)' } }
        }
      }
    });

    // Chart 2: Category Split
    const cats = Object.keys(byCat).filter(function (c) { return byCat[c] > 0; });
    destroyChart('category');
    charts.category = new Chart(document.getElementById('chart-category-split'), {
      type: 'doughnut',
      data: {
        labels: cats,
        datasets: [{
          data: cats.map(function (c) { return byCat[c]; }),
          backgroundColor: [EMERALD, EMERALD_DARK, SLATE, AMBER]
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } }
      }
    });

    // Chart 3: Marketplace Deficit
    const mkts = Object.keys(byMkt).sort(function (a, b) { return byMkt[b] - byMkt[a]; });
    destroyChart('marketplace');
    charts.marketplace = new Chart(document.getElementById('chart-marketplace-deficit'), {
      type: 'bar',
      data: {
        labels: mkts,
        datasets: [{
          label: 'Margin Deficit (₹M)',
          data: mkts.map(function (m) { return +(byMkt[m] / 1e6).toFixed(2); }),
          backgroundColor: [CRIMSON, EMERALD_DARK, EMERALD, SLATE],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, title: { display: true, text: 'Deficit (₹M)' } } }
      }
    });
  }

  // 3. Render Filtered Pareto Curve & Top 15 Table
  function renderPareto() {
    const resData = getFilteredResellers();
    const totalDef = resData.totalDeficit || 1;
    let running = 0;
    const labels = [];
    const cumPct = [];
    const tbody = document.getElementById('pareto-table-body');
    tbody.innerHTML = '';

    resData.list.forEach(function (r, i) {
      running += r.deficit;
      if (i < 80) {
        labels.push('#' + (i + 1));
        cumPct.push(+((running / totalDef) * 100).toFixed(2));
      }
      if (i < 15) {
        const tr = document.createElement('tr');
        tr.innerHTML =
          '<td>' + (i + 1) + '</td>' +
          '<td><strong>' + r.name + '</strong></td>' +
          '<td>' + formatNum(r.violations) + '</td>' +
          '<td>' + formatNum(r.skus) + '</td>' +
          '<td>' + r.marketplaces + '</td>' +
          '<td>' + formatINR(r.deficit) + '</td>';
        tbody.appendChild(tr);
      }
    });

    destroyChart('pareto');
    charts.pareto = new Chart(document.getElementById('chart-pareto-curve'), {
      type: 'line',
      data: {
        labels: labels,
        datasets: [{
          label: 'Cumulative % of Filtered Deficit',
          data: cumPct,
          borderColor: EMERALD_DARK,
          backgroundColor: 'rgba(5, 150, 105, 0.12)',
          fill: true,
          tension: 0.25,
          pointRadius: 0
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          x: { title: { display: true, text: 'Corporate Resellers (Ranked)' }, ticks: { maxTicksLimit: 10 } },
          y: { min: 0, max: 100, title: { display: true, text: 'Cumulative Deficit (%)' } }
        }
      }
    });
  }

  // 4. Suspensions Explorer (Respects Global Marketplace/Category + Search + Status)
  const searchInput = document.getElementById('search-reseller');
  const statusSelect = document.getElementById('filter-status');

  function renderSuspensions() {
    const q = (searchInput.value || '').trim().toLowerCase();
    const st = statusSelect.value;
    const tbody = document.getElementById('suspensions-table-body');
    tbody.innerHTML = '';

    const baseList = getFilteredSuspensions();
    const filtered = baseList.filter(function (s) {
      const matchName = !q || s.name.toLowerCase().includes(q);
      const matchStatus = st === 'ALL' || s.status === st;
      return matchName && matchStatus;
    });

    document.getElementById('suspensions-count-label').textContent =
      'Showing ' + filtered.length + ' of ' + baseList.length + ' matching enforcement records';

    filtered.forEach(function (s) {
      let pillCls = 'pill-probation';
      if (s.status === 'CRITICAL_SUSPENSION') pillCls = 'pill-critical';
      else if (s.status === 'FORMAL_SUSPENSION') pillCls = 'pill-formal';

      const tr = document.createElement('tr');
      tr.innerHTML =
        '<td><strong>' + s.name + '</strong></td>' +
        '<td>' + s.category + '</td>' +
        '<td>' + s.days + '</td>' +
        '<td>' + formatNum(s.infractions) + '</td>' +
        '<td>' + s.marketplaces + '</td>' +
        '<td>' + formatINR(s.totalDeficit) + '</td>' +
        '<td><span class="pill ' + pillCls + '">' + formatStatusLabel(s.status) + '</span></td>';
      tbody.appendChild(tr);
    });
  }

  // 5. What-If Policy Simulator
  const simDiscount = document.getElementById('sim-discount');
  const simCritical = document.getElementById('sim-critical-days');
  const simFormal = document.getElementById('sim-formal-days');
  const simParetoN = document.getElementById('sim-pareto-n');

  function updateSimulator() {
    const discPct = parseFloat(simDiscount.value);
    const critDays = parseInt(simCritical.value, 10);
    let formalDays = parseInt(simFormal.value, 10);
    if (formalDays >= critDays) {
      formalDays = Math.max(2, critDays - 1);
      simFormal.value = formalDays;
    }
    const topN = parseInt(simParetoN.value, 10);

    document.getElementById('sim-discount-val').textContent = '+' + discPct.toFixed(1) + '%';
    document.getElementById('sim-critical-val').textContent = critDays + ' days';
    document.getElementById('sim-formal-val').textContent = formalDays + ' days';
    document.getElementById('sim-pareto-val').textContent = 'Top ' + topN;

    const pt = DATA.elasticity.find(function (e) { return Math.abs(e.extraPct - discPct) < 0.01; }) || DATA.elasticity[0];
    document.getElementById('sim-kpi-remaining').textContent = formatNum(pt.remainingViolations);
    document.getElementById('sim-kpi-absorbed').textContent =
      formatNum(pt.absorbedViolations) + ' absorbed (' + pt.absorptionRate.toFixed(1) + '%)';
    document.getElementById('sim-kpi-recovered').textContent = formatINR(pt.recoveredDeficit);

    const suspList = getFilteredSuspensions();
    let critCount = 0;
    let formCount = 0;
    let probCount = 0;
    suspList.forEach(function (s) {
      if (s.days >= critDays) critCount++;
      else if (s.days >= formalDays) formCount++;
      else probCount++;
    });

    document.getElementById('sim-kpi-frozen').textContent = formatNum(critCount);
    document.getElementById('sim-kpi-formal').textContent =
      formCount + ' formal (≥' + formalDays + 'd) | ' + probCount + ' probation';

    const resData = getFilteredResellers();
    let paretoRec = 0;
    for (let i = 0; i < Math.min(topN, resData.list.length); i++) {
      paretoRec += resData.list[i].deficit;
    }
    const paretoPct = resData.totalDeficit > 0 ? (paretoRec / resData.totalDeficit) * 100 : 0;
    document.getElementById('sim-kpi-pareto-rec').textContent = formatINR(paretoRec);
    document.getElementById('sim-kpi-pareto-pct').textContent = paretoPct.toFixed(1) + '% of filtered deficit cured';

    destroyChart('simComparison');
    charts.simComparison = new Chart(document.getElementById('chart-sim-comparison'), {
      type: 'bar',
      data: {
        labels: ['Baseline Policy', 'Simulated Policy', 'Absorbed / Cured'],
        datasets: [{
          label: 'Violation Count',
          data: [DATA.meta.totalViolations, pt.remainingViolations, pt.absorbedViolations],
          backgroundColor: [CRIMSON, BLUE, EMERALD],
          borderRadius: 6
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { display: false } },
        scales: { y: { beginAtZero: true, title: { display: true, text: 'Violations' } } }
      }
    });

    destroyChart('simEscalation');
    charts.simEscalation = new Chart(document.getElementById('chart-sim-escalation'), {
      type: 'doughnut',
      data: {
        labels: ['Critical Freeze', 'Formal Suspension', 'Conditional Probation'],
        datasets: [{
          data: [critCount, formCount, probCount],
          backgroundColor: [CRIMSON, AMBER, EMERALD]
        }]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        plugins: { legend: { position: 'bottom' } }
      }
    });
  }

  function renderElasticityChart() {
    destroyChart('elasticity');
    charts.elasticity = new Chart(document.getElementById('chart-elasticity'), {
      type: 'line',
      data: {
        labels: DATA.elasticity.map(function (e) { return '+' + e.extraPct.toFixed(1) + '%'; }),
        datasets: [
          {
            label: 'Remaining Violations',
            data: DATA.elasticity.map(function (e) { return e.remainingViolations; }),
            borderColor: EMERALD_DARK,
            backgroundColor: 'rgba(5, 150, 105, 0.1)',
            fill: true,
            tension: 0.25,
            yAxisID: 'y'
          },
          {
            label: 'Remaining Deficit (₹M)',
            data: DATA.elasticity.map(function (e) { return +(e.remainingDeficit / 1e6).toFixed(2); }),
            borderColor: CRIMSON,
            tension: 0.25,
            yAxisID: 'y1'
          }
        ]
      },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        scales: {
          y: { beginAtZero: true, title: { display: true, text: 'Violations' } },
          y1: { beginAtZero: true, position: 'right', grid: { drawOnChartArea: false }, title: { display: true, text: 'Deficit (₹M)' } }
        }
      }
    });
  }

  function refreshAllTabs() {
    updateAnalyticsViews();
    renderPareto();
    renderSuspensions();
    updateSimulator();
  }

  // Event Listeners
  [startSel, endSel].forEach(function (el) {
    el.addEventListener('change', refreshAllTabs);
  });

  document.getElementById('btn-reset-filters').addEventListener('click', function () {
    startSel.selectedIndex = 0;
    endSel.selectedIndex = DATA.meta.dates.length - 1;
    DATA.meta.marketplaces.forEach(function (m) { selectedMkts.add(m); });
    DATA.meta.categories.forEach(function (c) { selectedCats.add(c); });
    syncChipStates(mktChipsEl, selectedMkts);
    syncChipStates(catChipsEl, selectedCats);
    refreshAllTabs();
  });

  searchInput.addEventListener('input', renderSuspensions);
  statusSelect.addEventListener('change', renderSuspensions);

  [simDiscount, simCritical, simFormal, simParetoN].forEach(function (el) {
    el.addEventListener('input', updateSimulator);
  });

  // Tab Switching + Chart Resize Fix
  document.querySelectorAll('.tab-btn').forEach(function (btn) {
    btn.addEventListener('click', function () {
      document.querySelectorAll('.tab-btn').forEach(function (b) {
        b.classList.remove('active');
        b.setAttribute('aria-selected', 'false');
      });
      document.querySelectorAll('.tab-panel').forEach(function (p) {
        p.classList.remove('active');
      });
      btn.classList.add('active');
      btn.setAttribute('aria-selected', 'true');
      document.getElementById(btn.getAttribute('data-tab')).classList.add('active');

      Object.values(charts).forEach(function (c) {
        if (c && typeof c.resize === 'function') c.resize();
      });
    });
  });

  // Initial Render
  refreshAllTabs();
  renderElasticityChart();
})();
