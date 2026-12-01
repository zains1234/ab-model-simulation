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

  function renderTrend(id, days, variants, series, showTargets = false) {
    const values = series.flat().filter((value) => value !== null);
    if (showTargets) values.push(...variants.map((model) => model.weight));
    const step = showTargets ? 10 : 1;
    const bottom = Math.max(0, Math.floor((Math.min(...values, 100) - step / 2) / step) * step);
    const top = Math.max(bottom + step, Math.min(100, Math.ceil((Math.max(...values, 0) + step / 2) / step) * step));
    const ticks = Array.from({ length: 5 }, (_, index) => bottom + index * (top - bottom) / 4);
    const x = (index) => 48 + index * 428 / Math.max(1, days.length - 1);
    const y = (value) => 139 - (value - bottom) * 123 / (top - bottom);
    const grid = ticks.map((tick) => `<line class="monitoring-chart-grid" x1="48" x2="476" y1="${y(tick)}" y2="${y(tick)}"/>
      <text x="0" y="${y(tick) + 4}">${tick}%</text>`).join("");
    const lines = variants.map((model, index) => {
      const target = showTargets
        ? `<line x1="48" x2="476" y1="${y(model.weight)}" y2="${y(model.weight)}" stroke="${model.color}" stroke-opacity=".55" stroke-dasharray="5 4"/>`
        : "";
      const path = series[index].map((value, day, values) => {
        if (value === null) return "";
        const command = day === 0 || values[day - 1] === null ? "M" : "L";
        return `${command}${x(day)} ${y(value)}`;
      }).join(" ");
      const dots = series[index].map((value, day) => value === null ? "" :
        `<circle cx="${x(day)}" cy="${y(value)}" r="2" fill="${model.color}"/>`).join("");
      return `${target}<path d="${path}" fill="none" stroke="${model.color}" stroke-width="2"/>${dots}`;
    }).join("");
    const labels = Array.from(new Set([0, Math.floor(days.length / 2), days.length - 1])).map((day) =>
      `<text text-anchor="middle" x="${x(day)}" y="161">${formatDate(days[day].date)}</text>`).join("");
    element(id).innerHTML = `<svg class="monitoring-chart" viewBox="0 0 500 174" aria-hidden="true">${grid}${lines}${labels}</svg>
      <div class="monitoring-chart-legend">${variants.map((model) => `<span>${modelLabel(model)}</span>`).join("")}</div>
      <details class="monitoring-chart-data"><summary>View daily values</summary>
        <table><thead><tr><th scope="col">Date</th>${variants.map((model) => `<th scope="col">${escape(model.name)}</th>`).join("")}</tr></thead>
        <tbody>${days.map((day, index) => `<tr><th scope="row">${formatDate(day.date)}</th>${series.map((values) =>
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
      element("monitoring-error").classList.add("hidden");
    } catch {
      if (id === request) showError();
    }
  }

  const tabs = Array.from(document.querySelectorAll(".monitoring-tabs [role=tab]"));
  function selectTab(selected) {
    tabs.forEach((tab) => {
      const active = tab === selected;
      tab.classList.toggle("active", active);
      tab.setAttribute("aria-selected", String(active));
      tab.tabIndex = active ? 0 : -1;
      element(tab.getAttribute("aria-controls")).hidden = !active;
    });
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
        if (currentReport) renderPlacements(currentReport.report, currentReport.variants);
      });
      await refresh();
    } catch {
      showError();
    }
  }

  window.AppComponentsReady.then(() => element("monitoring_nav_link")?.setAttribute("aria-current", "page"));
  init();
})();
