<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import { onMount } from "svelte";
  import { _, locale } from "svelte-i18n";
  import { getMyUsage, type OwnUsage } from "$lib/api/usage.js";
  import { ApiError } from "$lib/api/client.js";
  import { getLocalizedError } from "$lib/utils/errorLocalization.js";
  import AnalyticsTrendChart from "$lib/admin/components/analytics/AnalyticsTrendChart.svelte";
  import LoadingSpinner from "$lib/admin/components/LoadingSpinner.svelte";

  const MS_PER_DAY = 86_400_000;
  const MAX_RANGE_DAYS = 365;

  // --- date helpers, all in UTC to match the server ---
  function todayUtc(): string {
    return new Date().toISOString().slice(0, 10);
  }
  function addDays(iso: string, days: number): string {
    const d = new Date(`${iso}T00:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    return d.toISOString().slice(0, 10);
  }
  function isValidIso(iso: string): boolean {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return false;
    const d = new Date(`${iso}T00:00:00Z`);
    return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
  }
  function daysBetween(a: string, b: string): number {
    return Math.round(
      (new Date(`${b}T00:00:00Z`).getTime() -
        new Date(`${a}T00:00:00Z`).getTime()) /
        MS_PER_DAY,
    );
  }

  const today = todayUtc();
  // Default window matches the server: the last 30 days (today minus 29).
  let startDate = $state(addDays(today, -29));
  let endDate = $state(today);

  let usage = $state<OwnUsage | null>(null);
  let loading = $state(false);
  let errorMsg = $state<string | null>(null);
  // The range last sent to the server, so re-emitted change events don't refetch.
  let fetchedKey = "";

  // Client-side guard so the picker never sends a window the server would reject
  // (the spec: malformed date → plain-text 400; bad range → 400 / code 6307).
  const rangeError = $derived.by(() => {
    if (!isValidIso(startDate) || !isValidIso(endDate))
      return $_("userSettings.usage.errors.invalidDate");
    if (endDate > today) return $_("userSettings.usage.errors.endInFuture");
    if (startDate > endDate)
      return $_("userSettings.usage.errors.startAfterEnd");
    if (daysBetween(startDate, endDate) > MAX_RANGE_DAYS)
      return $_("userSettings.usage.errors.rangeTooLong");
    return null;
  });

  async function loadUsage() {
    if (rangeError) return;
    const key = `${startDate}_${endDate}`;
    loading = true;
    errorMsg = null;
    try {
      const res = await getMyUsage(startDate, endDate);
      usage = res;
      fetchedKey = key;
    } catch (error) {
      if (error instanceof ApiError) {
        errorMsg =
          getLocalizedError(error, "description", $_) ||
          $_("userSettings.usage.errors.loadFailed");
      } else {
        errorMsg = $_("userSettings.usage.errors.loadFailed");
      }
    } finally {
      loading = false;
    }
  }

  function handleDateChange() {
    if (rangeError) return;
    if (`${startDate}_${endDate}` === fetchedKey) return;
    loadUsage();
  }

  onMount(loadUsage);

  // --- derived view data ---

  // Zero-fill every day in the range: the server omits days without charges, so
  // the chart would otherwise skip them and distort the trend.
  interface DayRow {
    date: string;
    total_requests: number;
    total_tokens: number;
    total_cost: number;
  }
  const dayRows = $derived.by<DayRow[]>(() => {
    if (!usage) return [];
    const charged = new Map(usage.by_day.map((d) => [d.date, d]));
    const rows: DayRow[] = [];
    let cur = usage.start_date;
    for (let i = 0; i <= MAX_RANGE_DAYS + 1 && cur <= usage.end_date; i++) {
      rows.push(
        charged.get(cur) ?? {
          date: cur,
          total_requests: 0,
          total_tokens: 0,
          total_cost: 0,
        },
      );
      cur = addDays(cur, 1);
    }
    return rows;
  });

  const numberFmt = $derived(new Intl.NumberFormat($locale ?? "en"));
  const currencyFmt = $derived(
    new Intl.NumberFormat($locale ?? "en", {
      style: "currency",
      currency: "USD",
    }),
  );
  function fmtNumber(n: number): string {
    return numberFmt.format(n);
  }
  function fmtCurrency(n: number): string {
    return currencyFmt.format(n);
  }
  function fmtDayShort(iso: string): string {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString($locale ?? "en", {
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  }
  function fmtDayLong(iso: string): string {
    return new Date(`${iso}T00:00:00Z`).toLocaleDateString($locale ?? "en", {
      year: "numeric",
      month: "short",
      day: "numeric",
      timeZone: "UTC",
    });
  }

  const hasCharges = $derived(!!usage && usage.by_day.length > 0);

  const chartSeries = $derived([
    {
      key: "cost",
      label: $_("userSettings.usage.cost"),
      color: "var(--gx-an-area, var(--us-accent))",
      values: dayRows.map((d) => d.total_cost),
      kind: "area" as const,
      format: fmtCurrency,
    },
    {
      key: "requests",
      label: $_("userSettings.usage.requests"),
      color: "var(--us-ok)",
      values: dayRows.map((d) => d.total_requests),
      tooltipOnly: true,
      format: fmtNumber,
    },
    {
      key: "tokens",
      label: $_("userSettings.usage.tokens"),
      color: "var(--us-muted)",
      values: dayRows.map((d) => d.total_tokens),
      tooltipOnly: true,
      format: fmtNumber,
    },
  ]);
  const chartLabels = $derived(dayRows.map((d) => fmtDayShort(d.date)));
  const chartTooltipLabels = $derived(dayRows.map((d) => fmtDayLong(d.date)));

  // Most expensive first (the server already sorts, but keep it defensive).
  const models = $derived(
    usage ? [...usage.by_model].sort((a, b) => b.total_cost - a.total_cost) : [],
  );
</script>

<section class="uu" aria-label={$_("userSettings.usage.title")}>
  <header class="uu-head">
    <div class="uu-head__text">
      <h2 class="uu-title">{$_("userSettings.usage.title")}</h2>
      <p class="uu-sub">{$_("userSettings.usage.subtitle")}</p>
    </div>

    <div class="uu-range" role="group" aria-label={$_("userSettings.usage.rangeLabel")}>
      <label class="uu-field">
        <span class="uu-field__label">{$_("userSettings.usage.startDate")}</span>
        <input
          type="date"
          class="uu-input"
          bind:value={startDate}
          max={endDate || today}
          onchange={handleDateChange}
        />
      </label>
      <span class="uu-range__dash" aria-hidden="true">–</span>
      <label class="uu-field">
        <span class="uu-field__label">{$_("userSettings.usage.endDate")}</span>
        <input
          type="date"
          class="uu-input"
          bind:value={endDate}
          min={startDate}
          max={today}
          onchange={handleDateChange}
        />
      </label>
    </div>
  </header>

  {#if rangeError}
    <p class="uu-inline-error" role="alert">{rangeError}</p>
  {/if}

  {#if loading}
    <div class="uu-state">
      <LoadingSpinner />
      <p>{$_("userSettings.usage.loading")}</p>
    </div>
  {:else if errorMsg}
    <div class="uu-state uu-state--error">
      <p>{errorMsg}</p>
      <button type="button" class="uu-retry" onclick={loadUsage}>
        {$_("userSettings.usage.retry")}
      </button>
    </div>
  {:else if usage}
    <!-- Summary KPIs -->
    <div class="uu-kpis">
      <div class="uu-kpi">
        <span class="uu-kpi__label">{$_("userSettings.usage.totalRequests")}</span>
        <span class="uu-kpi__value">{fmtNumber(usage.total_requests)}</span>
      </div>
      <div class="uu-kpi">
        <span class="uu-kpi__label">{$_("userSettings.usage.totalTokens")}</span>
        <span class="uu-kpi__value">{fmtNumber(usage.total_tokens)}</span>
      </div>
      <div class="uu-kpi">
        <span class="uu-kpi__label">{$_("userSettings.usage.totalCost")}</span>
        <span class="uu-kpi__value">{fmtCurrency(usage.total_cost)}</span>
      </div>
    </div>

    {#if hasCharges}
      <!-- Daily trend -->
      <div class="uu-card">
        <h3 class="uu-card__title">{$_("userSettings.usage.dailyTrend")}</h3>
        <AnalyticsTrendChart
          series={chartSeries}
          labels={chartLabels}
          tooltipLabels={chartTooltipLabels}
          axisLabel={$_("userSettings.usage.costUsd")}
        />
      </div>

      <!-- By model -->
      <div class="uu-card">
        <h3 class="uu-card__title">{$_("userSettings.usage.byModel")}</h3>
        <div class="uu-table-wrap">
          <table class="uu-table">
            <thead>
              <tr>
                <th>{$_("userSettings.usage.model")}</th>
                <th class="uu-num">{$_("userSettings.usage.requests")}</th>
                <th class="uu-num">{$_("userSettings.usage.tokens")}</th>
                <th class="uu-num">{$_("userSettings.usage.cost")}</th>
              </tr>
            </thead>
            <tbody>
              {#each models as m (m.model_provider + "/" + m.model_name)}
                <tr>
                  <td class="uu-model">
                    <span class="uu-model__name">{m.model_name}</span>
                    <span class="uu-model__provider">{m.model_provider}</span>
                  </td>
                  <td class="uu-num">{fmtNumber(m.total_requests)}</td>
                  <td class="uu-num">{fmtNumber(m.total_tokens)}</td>
                  <td class="uu-num">{fmtCurrency(m.total_cost)}</td>
                </tr>
              {/each}
            </tbody>
          </table>
        </div>
      </div>
    {:else}
      <div class="uu-state uu-state--empty">
        <p class="uu-empty__title">{$_("userSettings.usage.emptyTitle")}</p>
        <p class="uu-empty__body">{$_("userSettings.usage.emptyBody")}</p>
      </div>
    {/if}
  {/if}
</section>

<style>
  /* Inherits the --us-* tokens defined on .us-page (UserSettings). */
  .uu {
    display: flex;
    flex-direction: column;
    gap: 24px;
    align-self: stretch;
    font-family: var(--gx-font);
    color: var(--us-title);
  }

  .uu-head {
    display: flex;
    justify-content: space-between;
    align-items: flex-end;
    gap: 16px;
    flex-wrap: wrap;
  }

  .uu-head__text {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .uu-title {
    margin: 0;
    font-size: 18px;
    font-weight: 700;
    color: var(--us-title);
  }

  .uu-sub {
    margin: 0;
    font-size: 13px;
    color: var(--us-body);
    max-width: 52ch;
  }

  .uu-range {
    display: flex;
    align-items: flex-end;
    gap: 8px;
    flex-shrink: 0;
  }

  .uu-range__dash {
    color: var(--us-muted);
    padding-bottom: 9px;
  }

  .uu-field {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .uu-field__label {
    font-size: 11px;
    font-weight: 600;
    letter-spacing: 0.3px;
    text-transform: uppercase;
    color: var(--us-muted);
  }

  .uu-input {
    height: 34px;
    border-radius: 8px;
    border: 1px solid var(--us-border);
    background: var(--us-field-bg);
    padding: 0 10px;
    font: inherit;
    font-size: 13px;
    color: var(--us-title);
    color-scheme: light dark;
  }

  .uu-input:focus-visible {
    outline: 2px solid var(--us-cta);
    outline-offset: 1px;
  }

  .uu-inline-error {
    margin: 0;
    padding: 10px 14px;
    border-radius: 8px;
    background: var(--us-danger-bg);
    color: var(--us-danger);
    font-size: 13px;
    font-weight: 500;
  }

  .uu-state {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 12px;
    padding: 48px 24px;
    border-radius: 12px;
    border: 1px solid var(--us-border);
    background: var(--us-surface);
    text-align: center;
  }

  .uu-state p {
    margin: 0;
    font-size: 13px;
    color: var(--us-body);
  }

  .uu-state--error p {
    color: var(--us-danger);
  }

  .uu-empty__title {
    font-size: 15px;
    font-weight: 700;
    color: var(--us-title) !important;
  }

  .uu-retry {
    height: 32px;
    padding: 0 14px;
    border-radius: 8px;
    background: var(--us-cta);
    color: #fff;
    font-size: 13px;
    font-weight: 600;
    cursor: pointer;
  }

  .uu-retry:hover {
    background: var(--us-cta-hover);
  }

  /* KPIs */
  .uu-kpis {
    display: grid;
    grid-template-columns: repeat(3, 1fr);
    gap: 16px;
  }

  .uu-kpi {
    display: flex;
    flex-direction: column;
    gap: 8px;
    padding: 18px 20px;
    border-radius: 12px;
    border: 1px solid var(--us-border);
    background: var(--us-surface);
    box-shadow: var(--us-card-shadow);
  }

  .uu-kpi__label {
    font-size: 12px;
    font-weight: 600;
    color: var(--us-muted);
  }

  .uu-kpi__value {
    font-size: 24px;
    font-weight: 800;
    letter-spacing: -0.5px;
    color: var(--us-title);
  }

  /* Cards */
  .uu-card {
    display: flex;
    flex-direction: column;
    gap: 16px;
    padding: 20px;
    border-radius: 12px;
    border: 1px solid var(--us-border);
    background: var(--us-surface);
    box-shadow: var(--us-card-shadow);
  }

  .uu-card__title {
    margin: 0;
    font-size: 14px;
    font-weight: 700;
    color: var(--us-title);
  }

  /* Table */
  .uu-table-wrap {
    overflow-x: auto;
  }

  .uu-table {
    width: 100%;
    border-collapse: collapse;
    font-size: 13px;
  }

  .uu-table th {
    text-align: start;
    padding: 10px 12px;
    font-size: 11px;
    font-weight: 700;
    letter-spacing: 0.4px;
    text-transform: uppercase;
    color: var(--us-muted);
    border-bottom: 1px solid var(--us-table-border);
  }

  .uu-table td {
    padding: 12px;
    color: var(--us-body);
    border-bottom: 1px solid var(--us-table-border);
  }

  .uu-table tbody tr:last-child td {
    border-bottom: 0;
  }

  .uu-num {
    text-align: end;
    font-variant-numeric: tabular-nums;
  }

  .uu-model {
    display: flex;
    flex-direction: column;
    gap: 2px;
  }

  .uu-model__name {
    font-weight: 600;
    color: var(--us-title);
  }

  .uu-model__provider {
    font-size: 11px;
    color: var(--us-muted);
  }

  @media (max-width: 768px) {
    .uu-kpis {
      grid-template-columns: 1fr;
    }

    .uu-head {
      align-items: stretch;
    }

    .uu-range {
      flex-wrap: wrap;
    }
  }
</style>
