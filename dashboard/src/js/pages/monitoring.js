(function () {
  "use strict";

  const colors = ["#334155", "#0f766e", "#2563eb", "#c0841a"];
  const counts = new Intl.NumberFormat("en-US");
  const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const element = (id) => document.getElementById(id);
  const formatDate = (iso) => dates.format(new Date(iso));
  const percent = (value) => value === null ? "—" : value.toFixed(2) + "%";
  const total = (rows, key) => rows.reduce((sum, row) => sum + row[key], 0);
  const ratio = (part, whole, scale = 100) => whole ? part / whole * scale : null;
  const signed = (value, unit) => value === null ? "—" : `${value >= 0.005 ? "+" : ""}${(Math.abs(value) < 0.005 ? 0 : value).toFixed(2)}${unit}`;
  const escape = (value) => String(value).replace(/[&<>"']/g, (char) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[char]);
  let experiments;
  let currentReport;
  let request = 0;
  const trendConfigs = new Map();
  let activeChart;
  const trendByPanel = { "bucketing-panel": "allocation-trend", "engagement-panel": "ctr-trend" };

  function modelLabel(model) {
    return `<span class="monitoring-dot" style="background:${model.color}" aria-hidden="true"></span>${escape(model.name)}`;
  }

  function renderAllocation(models, shares, eligible, assigned) {
    element("allocation-bars").innerHTML = [["Configured", models.map((model) => model.weight)], ["Observed", shares]]
      .map(([label, values]) => `<div class="monitoring-allocation-row">
        <span>${label}</span><div class="monitoring-allocation-track">${models.map((model, index) =>
          `<span style="width:${values[index]}%;background:${model.color}"></span>`).join("")}</div></div>`).join("");
    element("allocation-rows").innerHTML = models.map((model, index) => {
      const delta = signed(shares[index] === null ? null : shares[index] - model.weight, " pp");
      return `<tr><th scope="row">${modelLabel(model)}</th><td>${percent(model.weight)}</td>
        <td>${counts.format(Math.round(eligible * model.weight / 100))}</td><td>${percent(shares[index])}</td>
        <td>${counts.format(assigned[index])}</td><td>${delta}</td></tr>`;
    }).join("");
  }

  function destroyTrend() {
    activeChart?.destroy();
    activeChart = undefined;
  }

  function mountVisibleTrend() {
    const panel = tabs.find((tab) => tab.getAttribute("aria-selected") === "true")?.getAttribute("aria-controls");
    const id = trendByPanel[panel];
    const config = trendConfigs.get(id);
    if (!config) return;
    destroyTrend();

    const canvas = element(`${id}-chart`);
    const frame = canvas.parentElement;
    const fallback = element(`${id}-fallback`);
    frame.hidden = typeof window.Chart !== "function";
    fallback.hidden = !frame.hidden;
    if (frame.hidden) return;

    try {
      activeChart = new window.Chart(canvas, config);
    } catch {
      window.Chart.getChart(canvas)?.destroy();
      frame.hidden = true;
      fallback.hidden = false;
    }
  }

  function renderTrend(id, days, variants, series, showTargets = false) {
    const labels = days.map(({ date }) => formatDate(date));
    const datasets = variants.map((model, index) => ({
      label: model.name,
      data: series[index],
      borderColor: model.color,
      backgroundColor: model.color,
      borderWidth: 2,
      pointRadius: 2,
      pointHoverRadius: 4,
      spanGaps: false,
      order: 0
    }));
    if (showTargets) {
      datasets.push(...variants.map((model) => ({
        label: `${model.name} target`,
        data: labels.map(() => model.weight),
        borderColor: model.color,
        backgroundColor: model.color,
        borderWidth: 1,
        borderDash: [5, 4],
        pointRadius: 0,
        pointHoverRadius: 0,
        order: 1
      })));
    }
    trendConfigs.set(id, {
      type: "line",
      data: { labels, datasets },
      options: {
        responsive: true,
        maintainAspectRatio: false,
        animation: false,
        interaction: { mode: "index", intersect: false },
        scales: {
          x: { grid: { display: false }, ticks: { maxTicksLimit: 8, maxRotation: 0 } },
          y: {
            grace: "10%",
            suggestedMin: showTargets ? undefined : 0,
            ticks: { callback: (value) => `${value}%` }
          }
        },
        plugins: {
          legend: { labels: { usePointStyle: true, filter: (item) => item.datasetIndex < variants.length } },
          tooltip: {
            filter: (item) => item.datasetIndex < variants.length,
            callbacks: { label: (item) => `${item.dataset.label}: ${percent(item.parsed.y)}` }
          }
        }
      }
    });

    const table = element(id);
    const wasOpen = table.querySelector("details")?.open;
    table.innerHTML = `<details class="monitoring-chart-data"${wasOpen ? " open" : ""}><summary>View daily values</summary>
        <table><thead><tr><th scope="col">Date</th>${variants.map((model) => `<th scope="col">${escape(model.name)}</th>`).join("")}</tr></thead>
        <tbody>${labels.map((label, index) => `<tr><th scope="row">${label}</th>${series.map((values) =>
          `<td>${percent(values[index])}</td>`).join("")}</tr>`).join("")}</tbody></table>
      </details>`;
  }

  function renderSummary(report, experiment, variants, shares) {
    const clicks = total(report.models, "clicks");
    const impressions = total(report.models, "impressions");
    element("eligible-users").textContent = counts.format(report.eligibleUsers);
    element("unassigned-users").textContent = counts.format(report.unassignedUsers);
    element("unassigned-share").textContent = `${percent(ratio(report.unassignedUsers, report.eligibleUsers))} of eligible users`;
    element("recommendation-ctr").textContent = percent(ratio(clicks, impressions));
    element("recommendation-volume").textContent = `${counts.format(clicks)} clicks / ${counts.format(impressions)} impressions`;
    element("engaged-reads").textContent = counts.format(total(report.models, "engagedReads"));

    const gaps = variants.map((model, index) => ({ name: model.name, value: shares[index] - model.weight }));
    const largest = gaps.reduce((a, b) => Math.abs(a.value) >= Math.abs(b.value) ? a : b);
    element("summary-health").textContent = report.eligibleUsers
      ? `Largest model gap: ${largest.name} (${signed(largest.value, " pp")}). ${counts.format(report.unassignedUsers)} observed unassigned users.`
      : "No eligible users in this period.";

    const metrics = report.models.map((row) => ({
      ...row, ctr: ratio(row.clicks, row.impressions), readRate: ratio(row.engagedReads, row.assignedUsers, 1000)
    }));
    const baseline = metrics.find((row) => row.name === experiment.baselineModel);
    const lift = (value, reference) => value === null || !reference ? null : (value / reference - 1) * 100;
    const best = (key) => metrics.reduce((leader, row) =>
      row[key] !== null && (!leader || row[key] > leader[key]) ? row : leader, null);
    const bestCtr = best("ctr");
    const bestReads = best("readRate");
    const leader = (row, key, label) => {
      if (!row) return `${label} unavailable.`;
      if (metrics.filter((candidate) => candidate[key] === row[key]).length > 1) return `${label} tied.`;
      const change = lift(row[key], baseline?.[key]);
      return `${label}: ${row.name}${change > 0 ? ` (${signed(change, "%")} vs. ${baseline.name})` : ""}.`;
    };
    element("summary-lift").textContent = `${leader(bestCtr, "ctr", "Highest CTR")} ${leader(bestReads, "readRate", "Highest read rate")}`;
    element("overview-rows").innerHTML = metrics.map((row) => {
      const model = variants.find((variant) => variant.name === row.name);
      const isBaseline = row.name === experiment.baselineModel;
      return `<tr><th scope="row">${modelLabel(model)}${isBaseline ? ' <span class="muted">(mock baseline)</span>' : ""}</th>
        <td>${counts.format(row.assignedUsers)}</td><td>${percent(ratio(row.assignedUsers, report.eligibleUsers))}</td>
        <td>${percent(row.ctr)} (${counts.format(row.clicks)} / ${counts.format(row.impressions)})</td>
        <td>${isBaseline ? "Baseline" : signed(lift(row.ctr, baseline?.ctr), "%")}</td>
        <td>${row.readRate?.toFixed(1) ?? "—"} (${counts.format(row.engagedReads)} / ${counts.format(row.assignedUsers)})</td>
        <td>${isBaseline ? "Baseline" : signed(lift(row.readRate, baseline?.readRate), "%")}</td></tr>`;
    }).join("");
  }

  function renderModelRates(id, variants, rows, numerator, denominator, format, scale) {
    element(id).innerHTML = variants.map((model) => {
      const row = rows.find(({ name }) => name === model.name);
      return `<tr><th scope="row">${modelLabel(model)}</th><td>${counts.format(row[numerator])}</td>
        <td>${counts.format(row[denominator])}</td><td>${format(ratio(row[numerator], row[denominator], scale))}</td></tr>`;
    }).join("");
  }

  function renderPlacements(report, variants) {
    const selected = element("monitoring-placement").value;
    const includesPlacement = (row) => !selected || row.eventKey === selected;
    element("comparison-rows").innerHTML = report.placements.filter(includesPlacement).map((row) => {
      const model = variants.find(({ name }) => name === row.model);
      const assigned = report.models.find(({ name }) => name === row.model).assignedUsers;
      return `<tr><th scope="row">${escape(row.eventKey)}</th><td>${modelLabel(model)}</td>
        <td>${counts.format(assigned)}</td><td>${counts.format(row.exposedUsers)}</td>
        <td>${counts.format(row.impressions)}</td><td>${counts.format(row.clicks)}</td>
        <td>${percent(ratio(row.clicks, row.impressions))}</td><td>${counts.format(row.engagedReads)}</td>
        <td>${ratio(row.engagedReads, assigned, 1000)?.toFixed(1) ?? "—"}</td></tr>`;
    }).join("");
    renderTrend("ctr-trend", report.daily, variants, variants.map((model) => report.daily.map((day) => {
      const rows = day.placements.filter((row) => includesPlacement(row) && row.model === model.name);
      return ratio(total(rows, "clicks"), total(rows, "impressions"));
    })));
  }

  function renderReport(report, experiment, variants) {
    const models = [...variants, {
      name: "Unassigned", color: "#d1d5db", weight: Math.max(0, 100 - total(variants, "weight"))
    }];
    const assigned = [...variants.map((model) => report.models.find(({ name }) => name === model.name).assignedUsers),
      report.unassignedUsers];
    const shares = assigned.map((users) => ratio(users, report.eligibleUsers));
    const { startDate, endDate } = report.period;
    element("monitoring-period").textContent = `Sample period · ${formatDate(startDate)}–${formatDate(endDate)} ${endDate.slice(0, 4)}`;
    renderSummary(report, experiment, variants, shares);
    renderAllocation(models, shares, report.eligibleUsers, assigned);
    renderTrend("allocation-trend", report.daily, variants, variants.map((model) => report.daily.map((day) =>
      ratio(day.models.find(({ name }) => name === model.name).assignedUsers, day.eligibleUsers))), true);
    renderModelRates("consistency-rows", variants, report.models, "sameModelUsers", "repeatAssignments", percent, 100);
    renderModelRates("depth-rows", variants, report.models, "articleViews", "sessions", (value) => value?.toFixed(2) ?? "—", 1);
    renderModelRates("returns-rows", variants, report.models, "returnedUsers", "followUpUsers", percent, 100);
    renderPlacements(report, variants);
  }

  function showError() {
    const error = element("monitoring-error");
    error.textContent = "Unable to load monitoring data for this selection.";
    error.classList.remove("hidden");
  }

  async function refresh() {
    const id = ++request;
    destroyTrend();
    trendConfigs.clear();
    currentReport = undefined;
    const experiment = experiments.find(({ id }) => id === element("monitoring-experiment").value);
    try {
      const report = await window.MonitoringService.getMonitoring({
        experimentId: experiment.id, days: Number(element("monitoring-range").value)
      });
      if (id !== request) return;
      const variants = experiment.models.map((model, index) => ({ ...model, color: colors[index % colors.length] }));
      const placement = element("monitoring-placement");
      const selected = placement.value;
      placement.replaceChildren(new Option("All experiment placements", ""),
        ...experiment.eventKeys.map((key) => new Option(key, key)));
      if (experiment.eventKeys.includes(selected)) placement.value = selected;
      element("monitoring-context").textContent = [experiment.status, ...Object.values(experiment.target)].join(" · ");
      renderReport(report, experiment, variants);
      currentReport = { report, variants };
      mountVisibleTrend();
      element("monitoring-error").classList.add("hidden");
    } catch {
      if (id === request) showError();
    }
  }

  const tabs = Array.from(document.querySelectorAll(".monitoring-tabs [role=tab]"));
  function selectTab(selected) {
    if (selected.getAttribute("aria-selected") === "true") return;
    destroyTrend();
    tabs.forEach((tab) => {
      const active = tab === selected;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      element(tab.getAttribute("aria-controls")).hidden = !active;
    });
    mountVisibleTrend();
  }
  tabs.forEach((tab, index) => {
    tab.addEventListener("click", () => selectTab(tab));
    tab.addEventListener("keydown", (event) => {
      const targets = {
        ArrowLeft: (index + tabs.length - 1) % tabs.length,
        ArrowRight: (index + 1) % tabs.length, Home: 0, End: tabs.length - 1
      };
      if (!Object.hasOwn(targets, event.key)) return;
      event.preventDefault();
      const next = tabs[targets[event.key]];
      selectTab(next);
      next.focus();
    });
  });

  async function init() {
    try {
      experiments = await window.MonitoringService.listExperiments();
      element("monitoring-experiment").replaceChildren(...experiments.map((experiment) =>
        new Option(`${experiment.name} · v${experiment.version}`, experiment.id)));
      element("monitoring-experiment").addEventListener("change", refresh);
      element("monitoring-range").addEventListener("change", refresh);
      element("monitoring-placement").addEventListener("change", () => {
        if (!currentReport) return;
        renderPlacements(currentReport.report, currentReport.variants);
        if (!element("engagement-panel").hidden) mountVisibleTrend();
      });
      await refresh();
    } catch {
      showError();
    }
  }

  window.AppComponentsReady.then(() => element("monitoring_nav_link")?.setAttribute("aria-current", "page"));
  init();
})();
