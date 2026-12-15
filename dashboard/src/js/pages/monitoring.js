(function () {
  "use strict";

  const colors = ["#334155", "#0f766e", "#2563eb", "#c0841a"];
  const counts = new Intl.NumberFormat("en-US");
  const dates = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "UTC" });
  const element = (id) => document.getElementById(id);
  const ctrDate = new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", timeZone: "Asia/Jakarta" });
  const ctrHour = new Intl.DateTimeFormat("en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Asia/Jakarta"
  });
  const percent = (value) => value === null ? "—" : value.toFixed(2) + "%";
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

  function renderAllocation(rows, label) {
    element("allocation-bars").innerHTML = [["Configured", "configuredWeight"], ["Observed", "observedShare"]]
      .map(([name, key]) => `<div class="monitoring-allocation-row">
        <span>${name}</span><div class="monitoring-allocation-track">${rows.map((row) =>
          `<span style="width:${key === "configuredWeight" ? row[key] : row[key].value ?? 0}%;background:${label(row.model).color}"></span>`).join("")}</div></div>`).join("");
    element("allocation-rows").innerHTML = rows.map((row) => {
      const model = label(row.model);
      return `<tr><th scope="row">${modelLabel(model)}</th><td>${percent(row.configuredWeight)}</td>
        <td>${counts.format(row.expectedUsers)}</td><td>${percent(row.observedShare.value)}</td>
        <td>${counts.format(row.observedShare.numerator)}</td><td>${signed(row.gap, " pp")}</td></tr>`;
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

  function renderTrend(id, labels, variants, series, { showTargets = false, hourly = false } = {}) {
    const datasets = variants.map((model, index) => ({
      label: model.name,
      data: series[index],
      borderColor: model.color,
      backgroundColor: model.color,
      borderWidth: 2,
      pointRadius: hourly ? 0 : 2,
      pointHitRadius: hourly ? 4 : 1,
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
    table.innerHTML = `<details class="monitoring-chart-data"${wasOpen ? " open" : ""}><summary>View ${hourly ? "hourly" : "daily"} values</summary>
        <table><thead><tr><th scope="col">${hourly ? "Date and time (WIB)" : "Date"}</th>${variants.map((model) => `<th scope="col">${escape(model.name)}</th>`).join("")}</tr></thead>
        <tbody>${labels.map((label, index) => `<tr><th scope="row">${label}</th>${series.map((values) =>
          `<td>${percent(values[index])}</td>`).join("")}</tr>`).join("")}</tbody></table>
      </details>`;
  }

  function renderSummary(summary, baseline, label) {
    element("exposed-users").textContent = counts.format(summary.exposedUsers);
    element("total-impressions").textContent = counts.format(summary.ctr.denominator);
    element("total-clicks").textContent = counts.format(summary.ctr.numerator);
    element("recommendation-ctr").textContent = percent(summary.ctr.value);

    const gap = summary.largestGap;
    element("summary-health").textContent = gap
      ? `Largest exposure gap: ${gap.model} (${signed(gap.gap, " pp")}).`
      : "Exposure share unavailable.";
    const leaders = summary.ctrLeaders;
    const leader = summary.models.find((row) => row.model === leaders[0]);
    const lift = leader?.ctrLift;
    element("summary-lift").textContent = !leader ? "CTR unavailable."
      : leaders.length > 1 ? `Highest CTR tied: ${leaders.join(", ")}.`
      : `Highest CTR: ${leader.model}${lift > 0 ? ` (${signed(lift, "%")} vs. ${baseline.model})` : ""}.`;
    element("overview-caption").textContent = baseline
      ? `All experiment placements. Lift is relative to ${baseline.model} (${baseline.label}).`
      : "All experiment placements.";
    element("overview-rows").innerHTML = summary.models.map((row) => {
      const isBaseline = row.model === baseline?.model;
      return `<tr><th scope="row">${modelLabel(label(row.model))}${isBaseline ? ` <span class="muted">(${escape(baseline.label)})</span>` : ""}</th>
        <td>${counts.format(row.exposedUsers)}</td><td>${counts.format(row.ctr.denominator)}</td>
        <td>${counts.format(row.ctr.numerator)}</td><td>${percent(row.ctr.value)}</td>
        <td>${isBaseline ? "Baseline" : signed(row.ctrLift, "%")}</td></tr>`;
    }).join("");
  }

  function trendSeries(days, variants) {
    return variants.map(({ name }) => days.map((day) =>
      day.models.find(({ model }) => model === name)?.rate.value ?? null));
  }

  function renderPlacements(engagement, label) {
    const selected = element("monitoring-placement").value || null;
    const rows = engagement.placements.filter(({ eventKey }) => selected === null || eventKey === selected);
    element("comparison-rows").innerHTML = rows.map((row) =>
      `<tr><th scope="row">${escape(row.eventKey)}</th><td>${modelLabel(label(row.model))}</td>
        <td>${counts.format(row.exposedUsers)}</td>
        <td>${counts.format(row.impressions)}</td><td>${counts.format(row.clicks)}</td>
        <td>${percent(row.ctr.value)}</td></tr>`).join("");
  }

  function renderCtrTrend(engagement, variants) {
    const selected = element("monitoring-placement").value || null;
    const granularity = element("ctr-granularity").value;
    const hourly = granularity === "hourly";
    const points = engagement.ctrTrends.find(({ eventKey }) => eventKey === selected)[granularity];
    const formatter = hourly ? ctrHour : ctrDate;
    const labels = points.map(({ bucketStart }) => formatter.format(new Date(bucketStart)));
    renderTrend("ctr-trend", labels, variants, trendSeries(points, variants), { hourly });
  }

  function renderReport(report, variants, label) {
    const { experiment, period, provenance, summary, bucketing, engagement } = report;
    element("monitoring-provenance").textContent = provenance;
    element("monitoring-context").textContent = [experiment.status, ...Object.values(experiment.target)].join(" · ");
    const periodDate = new Intl.DateTimeFormat("en-GB", { dateStyle: "medium", timeZone: "UTC" });
    element("monitoring-period").textContent = periodDate.formatRange(new Date(period.startDate), new Date(period.endDate));
    renderSummary(summary, experiment.baseline, label);
    renderAllocation(bucketing.allocation, label);
    const allocationPoints = bucketing.dailyShare;
    const labels = allocationPoints.map(({ date }) => dates.format(new Date(date)));
    renderTrend("allocation-trend", labels, variants, trendSeries(allocationPoints, variants), { showTargets: true });
    renderPlacements(engagement, label);
    renderCtrTrend(engagement, variants);
  }

  function setState(state, message = "") {
    const ready = state === "ready";
    element("monitoring-results").hidden = !ready;
    element("monitoring-results").setAttribute("aria-busy", String(state === "loading"));
    element("monitoring-provenance").hidden = !ready;
    element("monitoring-context").hidden = !ready;
    element("monitoring-period").hidden = !ready;
    element("monitoring-status").textContent = state === "error" ? "" : message;
    element("monitoring-error").textContent = state === "error" ? message : "";
  }

  async function refresh() {
    const id = ++request;
    destroyTrend();
    trendConfigs.clear();
    currentReport = undefined;
    setState("loading", "Loading monitoring data…");
    const experiment = experiments[Number(element("monitoring-experiment").value)];
    try {
      const report = await window.MonitoringService.getMonitoring({
        experimentId: experiment.id, version: experiment.version, days: Number(element("monitoring-range").value)
      });
      if (id !== request) return;
      if (!report) {
        setState("empty", "No monitoring data for this selection.");
        return;
      }
      const variants = report.experiment.models.map((model, index) => ({ ...model, color: colors[index % colors.length] }));
      const label = (name) => variants.find((model) => model.name === name);
      const placement = element("monitoring-placement");
      const selected = placement.value;
      placement.replaceChildren(new Option("All experiment placements", ""),
        ...report.experiment.eventKeys.map((key) => new Option(key, key)));
      if (report.experiment.eventKeys.includes(selected)) placement.value = selected;
      renderReport(report, variants, label);
      currentReport = { engagement: report.engagement, variants, label };
      setState("ready");
      mountVisibleTrend();
    } catch {
      if (id === request) setState("error", "Unable to load monitoring data for this selection.");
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

  function updateRanges() {
    const range = element("monitoring-range");
    const previous = range.value;
    const experiment = experiments[Number(element("monitoring-experiment").value)];
    const days = experiment.availableDays ?? [7, 14];
    range.replaceChildren(...days.map((length) =>
      new Option(length === 1 ? "1 day" : `Last ${length} days`, String(length))));
    if (days.includes(Number(previous))) range.value = previous;
  }

  async function init() {
    setState("loading", "Loading monitoring experiments…");
    try {
      experiments = await window.MonitoringService.listExperiments();
      if (!experiments.length) {
        setState("empty", "No experiments are available for monitoring.");
        return;
      }
      element("monitoring-experiment").replaceChildren(...experiments.map((experiment, index) =>
        new Option(`${experiment.name} · v${experiment.version}`, String(index))));
      element("monitoring-experiment").disabled = false;
      updateRanges();
      element("monitoring-range").disabled = false;
      element("monitoring-experiment").addEventListener("change", () => {
        updateRanges();
        refresh();
      });
      element("monitoring-range").addEventListener("change", refresh);
      element("monitoring-placement").addEventListener("change", () => {
        if (!currentReport) return;
        renderPlacements(currentReport.engagement, currentReport.label);
        refreshCtrTrend();
      });
      element("ctr-granularity").addEventListener("change", refreshCtrTrend);
      await refresh();
    } catch {
      setState("error", "Unable to load monitoring experiments.");
    }
  }

  function refreshCtrTrend() {
    if (!currentReport) return;
    renderCtrTrend(currentReport.engagement, currentReport.variants);
    if (!element("engagement-panel").hidden) mountVisibleTrend();
  }

  window.AppComponentsReady.then(() => element("monitoring_nav_link")?.setAttribute("aria-current", "page"));
  init();
})();
