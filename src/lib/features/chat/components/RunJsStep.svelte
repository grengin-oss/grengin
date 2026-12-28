<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Code-interpreter run step (ENGG-569). The model writes JavaScript, the server
  runs it in a sandbox and may produce files (Word, PDF, Excel, …) or draw a
  chart. A run arrives as the same three stream events as a connector step
  (tool_call → tool_status → tool_result), matched by `tool_id`, and is marked
  by `kind: "code"`. This component renders ONE such run:

    - a collapsed row: the tool title, the run's purpose and its state/duration;
    - an expanded panel: the code, console logs, the exported result, any error,
      the packages it loaded and the raw stats/limits.

  Any files the run produced are NOT shown here — ChatMessage renders them as
  download cards below the answer (ENGG-569 §6), so the download sits with the
  response rather than inside this step.

  Everything the model or a package produced (code, logs, errors, result, file
  names) is UNTRUSTED text and is rendered with `{value}`; the only `{@html}` is
  the output of `highlightCode`, which escapes its own tokens.
-->

<script lang="ts">
  import type { ToolCall, ToolResult, CodeRunOutcome, ToolCallState } from "../../../types/toolCall";
  import { highlightCode } from "../../../utils/markdown";

  interface Props {
    call: ToolCall;
    result?: ToolResult;
    /** The message is still generating — used to tell a run in progress (no
     *  result yet) from a stopped one after a reload. */
    isGenerating?: boolean;
  }

  let { call, result, isGenerating = false }: Props = $props();

  // A validate_flint_chart step shows as "Check chart" and carries the chart
  // JSON under input.value.chart rather than code under input.value.code.
  const isChartCheck = $derived(call.tool_name === "validate_flint_chart");

  const codeRun = $derived(result?.code_run);
  const purpose = $derived(
    codeRun?.purpose ?? (call.input?.value?.purpose as string | undefined) ?? "",
  );
  const title = $derived(
    call.tool?.title ?? (isChartCheck ? "Check chart" : "Run code"),
  );

  // The source to show: a chart check carries `chart`, everything else `code`.
  const sourceCode = $derived(
    isChartCheck
      ? safeJson((call.input?.value as any)?.chart) ??
          ((call.input?.value as any)?.code as string | undefined) ??
          ""
      : ((call.input?.value as any)?.code as string | undefined) ?? "",
  );
  const sourceLang = $derived(isChartCheck ? "json" : "javascript");

  function safeJson(value: unknown): string | undefined {
    if (value === undefined) return undefined;
    try {
      return JSON.stringify(value, null, 2);
    } catch {
      return undefined;
    }
  }

  /**
   * The state to render. Take the final state from the result once it arrives;
   * before that use the call's own state. A reload mid-run has no result and a
   * saved state of "preparing": show it as running while the message is still
   * generating, and as stopped otherwise (ENGG-569 §7).
   */
  const effectiveState = $derived<ToolCallState>(
    result
      ? result.state ?? (result.code_run ? "done" : "stopped")
      : call.state === "running"
        ? "running"
        : !call.input?.value
          ? "preparing"
          : isGenerating
            ? "running"
            : "stopped",
  );

  const outcome = $derived<CodeRunOutcome | undefined>(codeRun?.outcome);
  const isRunning = $derived(
    effectiveState === "preparing" || effectiveState === "running" || effectiveState === "needs_input",
  );
  const isOk = $derived(effectiveState === "done" && outcome === "ok");
  const isError = $derived(!isRunning && !isOk);

  // The label shown in the collapsed row. Unknown states/outcomes read as a
  // failure; summary.text is always there in English as a fallback.
  const label = $derived.by(() => {
    switch (effectiveState) {
      case "preparing":
        return "Writing code";
      case "running":
      case "needs_input":
        return "Running";
      case "done":
        if (outcome === "ok") return "Done";
        break;
      case "timed_out":
        return `Timed out after ${result?.timeout_s ?? Math.round((codeRun?.limits?.wall_ms ?? 60000) / 1000)} s`;
      case "unreachable":
        return "Code can't run right now";
      case "stopped":
        return result?.summary?.text || "Stopped";
      case "app_error":
        switch (outcome) {
          case "script_error":
            return "The code failed";
          case "out_of_memory":
            return "Ran out of memory";
          case "limit_exceeded":
            return "Hit a limit (files, size or number of runs)";
          case "package_refused":
            return "A package isn't allowed or couldn't be loaded";
          case "crashed":
            return "The sandbox crashed";
          case "invalid_input":
            return "The model sent an invalid request";
        }
        break;
    }
    // Unknown state/outcome, or a done result with a non-ok outcome.
    return result?.summary?.text || "The code failed";
  });

  function formatDuration(ms?: number): string {
    if (!ms && ms !== 0) return "";
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function formatBytes(bytes?: number): string {
    if (!bytes && bytes !== 0) return "";
    if (bytes < 1024) return `${bytes} B`;
    const k = 1024;
    const sizes = ["B", "KB", "MB", "GB"];
    const i = Math.min(Math.floor(Math.log(bytes) / Math.log(k)), sizes.length - 1);
    return `${Math.round((bytes / Math.pow(k, i)) * 10) / 10} ${sizes[i]}`;
  }

  // ── Expand / collapse ──
  let expanded = $state(false);
  function toggle() {
    expanded = !expanded;
  }

  // ── Syntax-highlighted source (async; the only {@html} here) ──
  let highlighted = $state("");
  $effect(() => {
    const src = sourceCode;
    const lang = sourceLang;
    if (!expanded || !src) {
      highlighted = "";
      return;
    }
    let cancelled = false;
    highlightCode(src, lang).then((html) => {
      if (!cancelled) highlighted = html;
    });
    return () => {
      cancelled = true;
    };
  });

  function resultJson(value: unknown): string {
    return safeJson(value) ?? String(value);
  }
</script>

<div class="run-step" class:run-step--err={isError} class:run-step--run={isRunning}>
  <!-- Collapsed row: title · purpose · state · duration -->
  <div class="run-head">
    <button type="button" class="run-toggle" onclick={toggle} aria-expanded={expanded}>
      <span class="run-icon" aria-hidden="true">
        {#if isRunning}
          <span class="run-spinner"></span>
        {:else if isOk}
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><polyline points="20 6 9 17 4 12" /></svg>
        {:else}
          <svg viewBox="0 0 24 24" width="13" height="13" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"><line x1="18" y1="6" x2="6" y2="18" /><line x1="6" y1="6" x2="18" y2="18" /></svg>
        {/if}
      </span>

      <span class="run-title">{title}</span>

      {#if purpose}
        <span class="run-purpose" title={purpose}>{purpose}</span>
      {/if}

      <span class="run-state">{label}</span>

      {#if result?.duration_ms !== undefined}
        <span class="run-time">{formatDuration(result.duration_ms)}</span>
      {/if}

      <svg class="run-chev" class:run-chev--open={expanded} width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5" aria-hidden="true"><polyline points="6 9 12 15 18 9" /></svg>
    </button>
  </div>

  {#if expanded}
    <div class="run-body">
      <!-- Code (always) -->
      {#if sourceCode}
        <section class="run-sec">
          <div class="run-sec__label">{isChartCheck ? "CHART" : "CODE"}</div>
          {#if highlighted}
            <pre class="run-code"><code class="hljs">{@html highlighted}</code></pre>
          {:else}
            <pre class="run-code"><code>{sourceCode}</code></pre>
          {/if}
        </section>
      {/if}

      <!-- Console logs -->
      {#if codeRun?.logs && codeRun.logs.length > 0}
        <section class="run-sec">
          <div class="run-sec__label">CONSOLE</div>
          <div class="run-logs">
            {#each codeRun.logs as log}
              <div class="run-log run-log--{log.level}"><span class="run-log__lvl">{log.level}</span><span class="run-log__txt">{log.text}</span></div>
            {/each}
          </div>
          {#if codeRun.logs_truncated}
            <div class="run-note">Output was truncated.</div>
          {/if}
        </section>
      {/if}

      <!-- Exported result -->
      {#if codeRun?.result !== undefined && codeRun.result !== null}
        <section class="run-sec">
          <div class="run-sec__label">RESULT</div>
          <pre class="run-pre">{resultJson(codeRun.result)}</pre>
        </section>
      {/if}

      <!-- Error -->
      {#if codeRun?.error}
        <section class="run-sec">
          <div class="run-sec__label run-sec__label--err">ERROR</div>
          <pre class="run-pre run-pre--err">{codeRun.error.message}</pre>
          {#if codeRun.error.stack}
            <pre class="run-pre run-stack">{codeRun.error.stack}</pre>
          {/if}
        </section>
      {/if}

      <!-- A stopped step (and some failures) carry only summary.text. -->
      {#if !codeRun && result?.summary?.text}
        <section class="run-sec">
          <pre class="run-pre">{result.summary.text}</pre>
        </section>
      {/if}

      <!-- Packages -->
      {#if codeRun?.packages && codeRun.packages.length > 0}
        <section class="run-sec">
          <div class="run-sec__label">PACKAGES</div>
          <div class="run-pkgs">
            {#each codeRun.packages as pkg}
              <div class="run-pkg">
                <span class="run-pkg__url" title={pkg.url}>{pkg.url}</span>
                <span class="run-pkg__meta">{formatBytes(pkg.bytes)}{pkg.cached ? " · cached" : ""}</span>
                {#if pkg.sha256}<span class="run-pkg__hash">{pkg.sha256.slice(0, 12)}…</span>{/if}
              </div>
            {/each}
          </div>
        </section>
      {/if}

      <!-- Stats & limits -->
      {#if codeRun?.stats || codeRun?.limits}
        <section class="run-sec">
          <div class="run-sec__label">DETAILS</div>
          <div class="run-stats">
            {#if codeRun?.stats}
              <span>wall {codeRun.stats.wall_ms}ms</span>
              <span>run {codeRun.stats.run_ms}ms</span>
              <span>mem {formatBytes(codeRun.stats.memory_used_bytes)}</span>
              <span>modules {codeRun.stats.modules}</span>
            {/if}
            {#if codeRun?.limits}
              <span class="run-stats__lim">limit {Math.round(codeRun.limits.wall_ms / 1000)}s · {formatBytes(codeRun.limits.memory_bytes)} · {codeRun.limits.max_files} files</span>
            {/if}
          </div>
        </section>
      {/if}
    </div>
  {/if}
</div>

<style>
  .run-step {
    border: 1px solid var(--surface-border, rgba(0, 0, 0, 0.08));
    border-radius: 10px;
    background: var(--surface-subtle, rgba(0, 0, 0, 0.02));
    overflow: hidden;
    font-family: var(--gx-font, system-ui, sans-serif);
  }

  .run-step--err {
    border-color: rgba(239, 68, 68, 0.3);
  }

  .run-head {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 6px;
    padding: 6px 8px;
  }

  .run-toggle {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    flex: 1 1 auto;
    min-width: 0;
    padding: 2px 4px;
    border: none;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    cursor: pointer;
    text-align: start;
    color: inherit;
  }

  .run-icon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 16px;
    height: 16px;
    flex-shrink: 0;
    color: #10b981;
  }

  .run-step--err .run-icon {
    color: #ef4444;
  }
  .run-step--run .run-icon {
    color: #3b82f6;
  }

  .run-spinner {
    width: 11px;
    height: 11px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: run-spin 0.7s linear infinite;
  }

  @keyframes run-spin {
    to {
      transform: rotate(360deg);
    }
  }

  .run-title {
    font-weight: 600;
    font-size: 12.5px;
    color: var(--text-primary, #0f172a);
    flex-shrink: 0;
  }

  .run-purpose {
    font-size: 12px;
    color: var(--text-secondary, #64748b);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .run-state {
    font-size: 11px;
    color: var(--text-secondary, #64748b);
    flex-shrink: 0;
    margin-inline-start: auto;
  }

  .run-step--err .run-state {
    color: #ef4444;
  }

  .run-time {
    font-size: 11px;
    color: var(--text-tertiary, #94a3b8);
    font-variant-numeric: tabular-nums;
    flex-shrink: 0;
  }

  .run-chev {
    color: var(--text-tertiary, #94a3b8);
    transition: transform 0.15s ease;
    flex-shrink: 0;
  }
  .run-chev--open {
    transform: rotate(180deg);
  }

  /* ── Expanded body ── */
  .run-body {
    display: flex;
    flex-direction: column;
    gap: 10px;
    padding: 8px 10px 12px;
    border-top: 1px solid var(--surface-border, rgba(0, 0, 0, 0.06));
  }

  .run-sec {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }

  .run-sec__label {
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.06em;
    color: var(--text-tertiary, #94a3b8);
  }
  .run-sec__label--err {
    color: #ef4444;
  }

  .run-code,
  .run-pre {
    margin: 0;
    padding: 9px 11px;
    border-radius: 7px;
    background: var(--surface-card, rgba(0, 0, 0, 0.04));
    font-family: "SF Mono", Monaco, Menlo, "Ubuntu Mono", monospace;
    font-size: 11.5px;
    line-height: 1.55;
    color: var(--text-primary, #0f172a);
    overflow-x: auto;
    max-height: 320px;
    overflow-y: auto;
    white-space: pre;
    tab-size: 2;
  }

  .run-pre {
    white-space: pre-wrap;
    word-break: break-word;
  }

  .run-pre--err {
    background: rgba(239, 68, 68, 0.08);
    color: #b91c1c;
  }

  .run-stack {
    color: var(--text-secondary, #64748b);
    font-size: 10.5px;
    max-height: 160px;
  }

  @media (prefers-color-scheme: dark) {
    .run-pre--err {
      color: #fca5a5;
    }
  }

  .run-logs {
    display: flex;
    flex-direction: column;
    border-radius: 7px;
    background: var(--surface-card, rgba(0, 0, 0, 0.04));
    overflow: hidden;
  }

  .run-log {
    display: flex;
    gap: 8px;
    padding: 3px 10px;
    font-family: "SF Mono", Monaco, Menlo, monospace;
    font-size: 11.5px;
    line-height: 1.5;
    border-top: 1px solid var(--surface-border, rgba(0, 0, 0, 0.05));
  }
  .run-log:first-child {
    border-top: none;
  }

  .run-log__lvl {
    flex-shrink: 0;
    width: 40px;
    color: var(--text-tertiary, #94a3b8);
    text-transform: uppercase;
    font-size: 9.5px;
    padding-top: 1px;
  }
  .run-log__txt {
    white-space: pre-wrap;
    word-break: break-word;
    min-width: 0;
  }
  .run-log--warn .run-log__lvl {
    color: #d97706;
  }
  .run-log--error .run-log__lvl {
    color: #ef4444;
  }

  .run-note {
    font-size: 11px;
    color: var(--text-tertiary, #94a3b8);
    font-style: italic;
  }

  .run-pkgs {
    display: flex;
    flex-direction: column;
    gap: 4px;
  }
  .run-pkg {
    display: flex;
    flex-wrap: wrap;
    align-items: baseline;
    gap: 8px;
    font-size: 11px;
  }
  .run-pkg__url {
    font-family: "SF Mono", Monaco, Menlo, monospace;
    color: var(--text-primary, #0f172a);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    max-width: 100%;
  }
  .run-pkg__meta,
  .run-pkg__hash {
    color: var(--text-tertiary, #94a3b8);
    flex-shrink: 0;
  }
  .run-pkg__hash {
    font-family: "SF Mono", Monaco, Menlo, monospace;
  }

  .run-stats {
    display: flex;
    flex-wrap: wrap;
    gap: 10px;
    font-size: 11px;
    color: var(--text-secondary, #64748b);
    font-variant-numeric: tabular-nums;
  }
  .run-stats__lim {
    color: var(--text-tertiary, #94a3b8);
  }
</style>
