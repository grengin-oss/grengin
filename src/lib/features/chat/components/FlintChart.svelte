<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Inline Flint chart (ENGG-569 §9). A chart artifact's content is a JSON chart
  description; it is compiled to a Vega-Lite spec and drawn in the shared
  artifact sandbox (an iframe with no allow-same-origin, behind the artifact
  CSP). Unlike other artifacts, a chart is drawn INSIDE the message, not in the
  side panel.

  Persisted charts arrive as metadata only (content: "") so the content is
  fetched by id. The chart is drawn only once it has finished streaming — half a
  JSON document can't be parsed. The iframe reports its own height; we clamp it
  and verify the message came from this iframe before trusting it.
-->

<script lang="ts">
  import type { ArtifactItem } from "../artifacts";
  import { getArtifact } from "../../../api/artifactsApi";
  import { buildArtifactDocument, flintChartDocument, ARTIFACT_SANDBOX } from "../artifactSandbox";

  interface Props {
    artifact: ArtifactItem;
  }

  let { artifact }: Props = $props();

  const isStreaming = $derived(artifact.streaming ?? false);

  // Content: in-memory (live stream) if present, else fetched by id.
  let fetched = $state<string | null>(null);
  let fetchFailed = $state(false);
  let isLoading = $state(false);

  const chartJson = $derived(artifact.code || fetched || "");

  $effect(() => {
    const id = artifact.id;
    // Fetch once per id when we have no in-memory content and the artifact has
    // finished streaming (a mid-stream fetch-by-id would 404).
    if (
      id &&
      (artifact.code?.length ?? 0) === 0 &&
      fetched === null &&
      !fetchFailed &&
      !isLoading &&
      !isStreaming
    ) {
      isLoading = true;
      getArtifact(id)
        .then((a) => {
          if (a.content == null) fetchFailed = true;
          else fetched = a.content;
        })
        .catch(() => {
          fetchFailed = true;
        })
        .finally(() => {
          isLoading = false;
        });
    }
  });

  // Draw only once the JSON is complete (not streaming) and present.
  const ready = $derived(!isStreaming && chartJson.length > 0);
  const srcdoc = $derived(ready ? buildArtifactDocument(flintChartDocument(chartJson)) : "");

  // ── iframe height, reported by the chart page via postMessage ──
  const MIN_H = 120;
  const MAX_H = 1200;
  let height = $state(240);
  let iframeEl = $state<HTMLIFrameElement | null>(null);

  $effect(() => {
    function onMessage(event: MessageEvent) {
      // Only trust the message when it comes from THIS chart's iframe.
      if (!iframeEl || event.source !== iframeEl.contentWindow) return;
      const data = event.data;
      if (
        data &&
        data.type === "grengin-flint-chart-size" &&
        typeof data.height === "number" &&
        Number.isFinite(data.height)
      ) {
        height = Math.max(MIN_H, Math.min(MAX_H, Math.round(data.height)));
      }
    }
    window.addEventListener("message", onMessage);
    return () => window.removeEventListener("message", onMessage);
  });

  // ── Download the chart as .json ──
  function baseName(): string {
    const t = (artifact.title || "chart").replace(/\.[a-z0-9]+$/i, "");
    return (
      t
        .replace(/[^a-zA-Z0-9\s_-]/g, "")
        .trim()
        .replace(/\s+/g, "-")
        .toLowerCase() || "chart"
    );
  }

  function download() {
    if (!chartJson) return;
    const blob = new Blob([chartJson], { type: "application/json" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `${baseName()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
</script>

<div class="flint-chart">
  <div class="flint-chart__bar">
    <span class="flint-chart__title">{artifact.title || "Chart"}</span>
    {#if ready}
      <button type="button" class="flint-chart__dl" onclick={download} title="Download chart JSON" aria-label="Download chart JSON">
        <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" /><polyline points="7 10 12 15 17 10" /><line x1="12" y1="15" x2="12" y2="3" /></svg>
      </button>
    {/if}
  </div>

  {#if ready}
    <iframe
      bind:this={iframeEl}
      title={artifact.title || "Chart"}
      class="flint-chart__frame"
      style:height={height + "px"}
      {srcdoc}
      sandbox={ARTIFACT_SANDBOX}
    ></iframe>
  {:else if fetchFailed}
    <div class="flint-chart__state">This chart is no longer available.</div>
  {:else if isLoading}
    <div class="flint-chart__state"><span class="flint-chart__spinner"></span> Loading chart…</div>
  {:else}
    <div class="flint-chart__state"><span class="flint-chart__spinner"></span> Drawing chart…</div>
  {/if}
</div>

<style>
  .flint-chart {
    width: 100%;
    margin-top: var(--space-md, 12px);
    border: 1px solid var(--surface-border, rgba(0, 0, 0, 0.1));
    border-radius: 12px;
    overflow: hidden;
    background: var(--gx-card, #fff);
  }

  .flint-chart__bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    padding: 6px 10px;
    border-bottom: 1px solid var(--surface-border, rgba(0, 0, 0, 0.06));
    background: var(--surface-subtle, rgba(0, 0, 0, 0.02));
  }

  .flint-chart__title {
    font-family: var(--gx-font, system-ui, sans-serif);
    font-size: 12px;
    font-weight: 600;
    color: var(--text-primary, #0f172a);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    min-width: 0;
  }

  .flint-chart__dl {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    padding: 4px;
    border: none;
    border-radius: 7px;
    background: transparent;
    box-shadow: none;
    backdrop-filter: none;
    -webkit-backdrop-filter: none;
    color: var(--text-secondary, #64748b);
    cursor: pointer;
    flex-shrink: 0;
    transition: background 0.15s, color 0.15s;
  }
  .flint-chart__dl:hover {
    background: var(--btn-tertiary, rgba(0, 0, 0, 0.06));
    color: var(--text-primary, #0f172a);
    box-shadow: none;
    transform: none;
  }

  .flint-chart__frame {
    display: block;
    width: 100%;
    border: none;
    background: #fff;
  }

  .flint-chart__state {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 24px 16px;
    color: var(--text-secondary, #64748b);
    font-family: var(--gx-font, system-ui, sans-serif);
    font-size: 13px;
  }

  .flint-chart__spinner {
    width: 14px;
    height: 14px;
    border: 2px solid currentColor;
    border-top-color: transparent;
    border-radius: 50%;
    animation: flint-spin 0.7s linear infinite;
    opacity: 0.6;
  }

  @keyframes flint-spin {
    to {
      transform: rotate(360deg);
    }
  }
</style>
