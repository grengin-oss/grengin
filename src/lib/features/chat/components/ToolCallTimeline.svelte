<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<script lang="ts">
  import type { ToolCall, ToolResult, ToolResultContent, ToolDetails, ResultView } from '../../../types/toolCall';
  import { _ } from 'svelte-i18n';
  import { copyToClipboard } from '../../../utils/markdown';
  import { renderMarkdown } from '../../../utils/markdown';
  import { safeHttpsUrl } from '../toolPromptUrl';
  import { getToolCallData } from '../../../api/chatApi';
  import { ApiError } from '../../../api/client';
  import { readable, resultParts, type ToolCallData } from '../toolCallData';

  interface ToolProgress {
    progress: number;
    total?: number;
    message?: string;
  }

  interface Props {
    toolCalls: ToolCall[];
    toolResults: ToolResult[];
    /** Live progress a running tool has reported, keyed by tool_id. */
    toolProgress?: Record<string, ToolProgress>;
  }

  let { toolCalls, toolResults, toolProgress = {} }: Props = $props();

  const resultMap = $derived(
    new Map(toolResults.map(tr => [tr.tool_id, tr]))
  );

  const mcpToolCalls = $derived(
    [...new Map(
      toolCalls.filter(tc => tc.kind !== 'web_search').map(tc => [tc.tool_id, tc])
    ).values()]
  );

  let rawJsonIds = $state<Set<string>>(new Set());
  let collapsedNested = $state<Set<string>>(new Set());
  let expandedBlocks = $state<Set<string>>(new Set());
  let expandedGroups = $state<Set<string>>(new Set());
  let tableSearchQueries = $state<Record<string, string>>({});

  function toggleRawJson(toolId: string) {
    const next = new Set(rawJsonIds);
    if (next.has(toolId)) next.delete(toolId); else next.add(toolId);
    rawJsonIds = next;
  }

  function toggleNested(key: string) {
    const next = new Set(collapsedNested);
    if (next.has(key)) next.delete(key); else next.add(key);
    collapsedNested = next;
  }

  function toggleBlock(toolId: string) {
    const next = new Set(expandedBlocks);
    if (next.has(toolId)) next.delete(toolId); else next.add(toolId);
    expandedBlocks = next;
  }

  function toggleGroup(groupKey: string) {
    const next = new Set(expandedGroups);
    if (next.has(groupKey)) next.delete(groupKey); else next.add(groupKey);
    expandedGroups = next;
  }

  // ─── ID & Name Cleaners ───
  function isIdToken(token: string): boolean {
    return (
      /^[0-9a-f]{6,}(-[0-9a-f]{4}){0,3}(-[0-9a-f]{12})?$/i.test(token) ||
      /^[0-9a-f]{8,}$/i.test(token)
    );
  }

  function cleanToolName(name: string): string {
    const parts = name.split('__');
    const nonIdParts = parts.filter(p => p !== 'mcp' && !isIdToken(p));
    if (nonIdParts.length === 0) return name;
    const tool = nonIdParts[nonIdParts.length - 1];
    return tool.replace(/^[_\s]+|[_\s]+$/g, '');
  }

  function formatToolName(name: string): string {
    const cleaned = cleanToolName(name);
    return cleaned
      .replace(/([a-z0-9])([A-Z])/g, '$1 $2')
      .replace(/_/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  type ToolCategory = 'search' | 'file' | 'database' | 'message' | 'edit' | 'web' | 'code' | 'tool';

  function toolCategory(name: string): ToolCategory {
    const n = (cleanToolName(name) + ' ' + formatToolName(name)).toLowerCase();
    if (/\b(search|find|query|lookup|list|browse|get[_\s-]?issue|jql)\b/.test(n)) return 'search';
    if (/\b(sql|database|db|table|record|rows?|dataset|bigquery|postgres)\b/.test(n)) return 'database';
    if (/\b(file|read|page|doc|document|content|confluence|fetch)\b/.test(n)) return 'file';
    if (/\b(mail|email|message|send|slack|comment|notify|post|thread)\b/.test(n)) return 'message';
    if (/\b(create|add|new|update|edit|delete|remove|set|transition|assign)\b/.test(n)) return 'edit';
    if (/\b(http|url|web|request|api|navigate)\b/.test(n)) return 'web';
    if (/\b(code|git|pr|commit|repo|branch|diff|patch)\b/.test(n)) return 'code';
    return 'tool';
  }

  const SERVICE_NAMES: Record<string, string> = {
    jira: 'Jira', confluence: 'Confluence', slack: 'Slack', github: 'GitHub',
    gitlab: 'GitLab', notion: 'Notion', linear: 'Linear', figma: 'Figma',
    salesforce: 'Salesforce', hubspot: 'HubSpot', zendesk: 'Zendesk',
    gmail: 'Gmail', google: 'Google', drive: 'Drive', calendar: 'Calendar',
    bigquery: 'BigQuery', snowflake: 'Snowflake', postgres: 'Postgres',
    stripe: 'Stripe', asana: 'Asana', trello: 'Trello', outlook: 'Outlook',
  };

  function serviceLabel(name: string): string {
    const parts = name.split('__');
    for (const p of parts) {
      if (isIdToken(p) || p === 'mcp') continue;
      const key = p.toLowerCase();
      if (SERVICE_NAMES[key]) return SERVICE_NAMES[key];
    }
    const tool = cleanToolName(name).toLowerCase();
    if (/\b(slack|channel|user)\b/.test(tool)) return 'Slack';
    if (/\b(thread|message|mail|inbox|gmail|draft|label)\b/.test(tool)) return 'Gmail';
    if (/\b(jira|jql|issue|sprint|epic)\b/.test(tool)) return 'Jira';
    if (/\b(confluence|page|space|wiki)\b/.test(tool)) return 'Confluence';
    if (/\b(git|github|pr|pull_request|repo|commit)\b/.test(tool)) return 'GitHub';
    if (/\b(notion|block)\b/.test(tool)) return 'Notion';
    if (/\b(linear|ticket)\b/.test(tool)) return 'Linear';
    if (/\b(calendar|event)\b/.test(tool)) return 'Calendar';
    if (/\b(drive|file|folder)\b/.test(tool)) return 'Drive';
    return '';
  }

  const VERBS: { re: RegExp; past: string; ing: string }[] = [
    { re: /^(search|find|query|jql|lookup)$/, past: 'Searched', ing: 'Searching' },
    { re: /^list$/, past: 'Listed', ing: 'Listing' },
    { re: /^(get|read|fetch|view|retrieve|show|describe)$/, past: 'Read', ing: 'Reading' },
    { re: /^(create|add|new|insert)$/, past: 'Created', ing: 'Creating' },
    { re: /^(update|edit|set|modify|transition|assign|move|rename)$/, past: 'Updated', ing: 'Updating' },
    { re: /^(delete|remove|archive)$/, past: 'Deleted', ing: 'Deleting' },
    { re: /^(post|send|comment|notify|message|share|reply|email)$/, past: 'Sent', ing: 'Sending' },
    { re: /^upload$/, past: 'Uploaded', ing: 'Uploading' },
    { re: /^(run|execute|exec|call)$/, past: 'Ran', ing: 'Running' },
  ];

  const FILLER = new Set([
    'using', 'the', 'a', 'an', 'by', 'via', 'with', 'and', 'or', 'of', 'to',
    'in', 'for', 'on', 'from', 'my', 'your', 'this', 'that', 'id', 'ids', 'all',
  ]);

  function describeStep(name: string, tense: 'past' | 'present'): string {
    const service = serviceLabel(name);
    const words = formatToolName(name).toLowerCase().split(' ').filter(Boolean);
    let verb = tense === 'past' ? 'Used' : 'Running';
    let verbWord = '';
    for (const v of VERBS) {
      const w = words.find((x) => v.re.test(x));
      if (w) { verb = tense === 'past' ? v.past : v.ing; verbWord = w; break; }
    }
    const objWords: string[] = [];
    for (const w of words) {
      if (w === verbWord) continue;
      if (w === 'using') break;
      if (FILLER.has(w)) continue;
      objWords.push(w);
    }
    const obj = objWords.join(' ').trim();
    if (service) {
      if (verb === 'Searched' || verb === 'Searching') return obj ? `${verb} ${service} for ${obj}` : `${verb} ${service}`;
      return obj ? `${verb} ${service} ${obj}` : `${verb} ${service}`;
    }
    if (obj) return `${verb} ${obj}`;
    return formatToolName(name);
  }

  function humanJoin(items: string[]): string {
    const u = [...new Set(items)].filter(Boolean);
    if (u.length === 0) return '';
    if (u.length === 1) return u[0];
    if (u.length === 2) return `${u[0]} & ${u[1]}`;
    return `${u.slice(0, -1).join(', ')} & ${u[u.length - 1]}`;
  }

  // ─── Type Detection ───
  type ValueType = 'url' | 'email' | 'date' | 'boolean' | 'number' | 'null' | 'array' | 'object' | 'string';

  function detectValueType(value: any): ValueType {
    if (value === null || value === undefined) return 'null';
    if (typeof value === 'boolean') return 'boolean';
    if (typeof value === 'number') return 'number';
    if (Array.isArray(value)) return 'array';
    if (typeof value === 'object') return 'object';
    if (typeof value === 'string') {
      if (/^https?:\/\//i.test(value.trim())) return 'url';
      if (/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())) return 'email';
      if (/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}:\d{2})?/.test(value.trim())) {
        const d = new Date(value);
        if (!isNaN(d.getTime())) return 'date';
      }
    }
    return 'string';
  }

  type ParsedJson =
    | { type: 'array-objects'; data: any[] }
    | { type: 'array-primitives'; data: any[] }
    | { type: 'object'; data: Record<string, any> }
    | null;

  function tryParseJson(text: string): ParsedJson {
    try {
      const parsed = JSON.parse(text);
      if (Array.isArray(parsed) && parsed.length > 0 && typeof parsed[0] === 'object' && parsed[0] !== null) return { type: 'array-objects', data: parsed };
      if (Array.isArray(parsed)) return { type: 'array-primitives', data: parsed };
      if (typeof parsed === 'object' && parsed !== null) return { type: 'object', data: parsed };
    } catch { /* Not JSON */ }
    return null;
  }

  function getTableHeaders(data: any[]): string[] {
    if (!data.length) return [];
    const keys = new Set<string>();
    for (const row of data) { if (row && typeof row === 'object') for (const key of Object.keys(row)) keys.add(key); }
    return [...keys];
  }

  function filterTableRows(data: any[], query?: string): any[] {
    if (!query || !query.trim()) return data;
    const q = query.toLowerCase().trim();
    return data.filter((row) => Object.values(row).some((val) => String(val).toLowerCase().includes(q)));
  }

  // ─── Formatters ───
  function formatValue(value: any): string {
    if (value === null || value === undefined) return '—';
    if (typeof value === 'boolean') return value ? 'Yes' : 'No';
    if (typeof value === 'number') return formatNumber(value);
    if (typeof value === 'object') return JSON.stringify(value, null, 2);
    return String(value);
  }

  function formatNumber(n: number): string {
    if (Number.isInteger(n) && Math.abs(n) >= 1000) return n.toLocaleString();
    if (!Number.isInteger(n)) return n.toLocaleString(undefined, { maximumFractionDigits: 4 });
    return String(n);
  }

  function formatDate(value: string): string {
    try {
      const d = new Date(value);
      const now = new Date();
      const diffMs = now.getTime() - d.getTime();
      const diffDays = Math.floor(diffMs / (1000 * 60 * 60 * 24));
      const dateStr = d.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
      const timeStr = d.toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit' });
      let relative = '';
      if (diffDays === 0) relative = 'today';
      else if (diffDays === 1) relative = 'yesterday';
      else if (diffDays > 1 && diffDays < 30) relative = `${diffDays}d ago`;
      return relative ? `${dateStr}, ${timeStr} (${relative})` : `${dateStr}, ${timeStr}`;
    } catch { return value; }
  }

  function formatKeyLabel(key: string): string {
    return key.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[_-]/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  }

  function formatDuration(ms?: number): string {
    if (!ms) return '';
    if (ms < 1000) return `${ms}ms`;
    return `${(ms / 1000).toFixed(1)}s`;
  }

  function truncateUrl(url: string, maxLen = 42): string {
    if (url.length <= maxLen) return url;
    try {
      const u = new URL(url);
      const path = u.pathname.length > 20 ? u.pathname.slice(0, 18) + '…' : u.pathname;
      return u.host + path;
    } catch { return url.slice(0, maxLen) + '…'; }
  }

  function formatArgValue(val: any): string {
    if (typeof val === 'string') {
      if (isIdToken(val) && val.length > 12) {
        return `"${val.slice(0, 8)}…"`;
      }
      return val.length > 20 ? `"${val.slice(0, 18)}…"` : `"${val}"`;
    }
    if (typeof val === 'object' && val !== null) {
      return Array.isArray(val) ? `[${val.length}]` : '{…}';
    }
    return String(val);
  }

  function countFields(obj: Record<string, any>): number { return Object.keys(obj).length; }
  function hasMarkdown(text: string): boolean { return /(\*\*|__|##|```|- |\d+\. |\[.*\]\(.*\))/.test(text); }

  // ─── Clipboard ───
  let copyStates = $state<Map<string, boolean>>(new Map());

  async function handleCopy(key: string, text: string) {
    const success = await copyToClipboard(text);
    if (success) {
      copyStates = new Map(copyStates).set(key, true);
      setTimeout(() => { copyStates = new Map(copyStates).set(key, false); }, 2000);
    }
  }

  // ─── Step Derivations ───
  // Mirrors the design's state taxonomy. Running/pending are in-flight; the
  // needs_* states wait on the user; declined/error are terminal failures.
  type StepStatus =
    | 'pending'
    | 'running'
    | 'needs_approval'
    | 'needs_input'
    | 'completed'
    | 'declined'
    | 'error';

  const WAITING = new Set<StepStatus>(['needs_approval', 'needs_input']);

  // Access pill (design "Main" screen): MCP annotations say whether a tool only
  // reads, changes, or deletes data. Shown so a write is legible before it runs.
  type AccessKind = 'reads' | 'changes' | 'deletes';
  function accessInfo(
    tool: ToolDetails | undefined,
  ): { label: string; kind: AccessKind } | null {
    if (!tool) return null;
    if (tool.destructive) return { label: 'Deletes data', kind: 'deletes' };
    if (tool.read_only) return { label: 'Reads data', kind: 'reads' };
    return { label: 'Changes data', kind: 'changes' };
  }

  // The result layout the backend chose (design "Details" screen). Labels the
  // "Got back … view" pill in the expanded tray.
  function viewLabel(view: ResultView | undefined): string | null {
    switch (view) {
      case 'table':
        return 'Table';
      case 'record':
        return 'Record';
      case 'file':
        return 'File';
      case 'media':
        return 'Media';
      case 'text':
        return 'Text';
      default:
        return null;
    }
  }

  interface StepItem {
    toolCall: ToolCall;
    result: ToolResult | undefined;
    status: StepStatus;
    index: number;
    cleanName: string;
    service: string;
  }

  function deriveStatus(tc: ToolCall, result: ToolResult | undefined): StepStatus {
    if (result) {
      if (result.state === 'declined') return 'declined';
      return result.status === 'error' || result.output?.isError
        ? 'error'
        : 'completed';
    }
    // The fine-grained lifecycle state (set from `tool_status` events) carries
    // the waiting/terminal states the coarse `status` cannot express.
    switch (tc.state) {
      case 'needs_approval':
        return 'needs_approval';
      case 'needs_input':
        return 'needs_input';
      case 'declined':
        return 'declined';
      case 'app_error':
      case 'unreachable':
      case 'timed_out':
      case 'blocked':
      case 'stopped':
        return 'error';
      case 'running':
        return 'running';
      case 'done':
        return 'completed';
      case 'preparing':
        return 'pending';
    }
    switch (tc.status) {
      case 'running':
        return 'running';
      case 'completed':
        return 'completed';
      case 'error':
        return 'error';
      default:
        return 'pending';
    }
  }

  const steps = $derived(
    mcpToolCalls.map((tc, index): StepItem => {
      const result = resultMap.get(tc.tool_id);
      const status: StepStatus = deriveStatus(tc, result);
      return {
        toolCall: tc,
        result,
        status,
        index,
        cleanName: cleanToolName(tc.tool_name),
        service: serviceLabel(tc.tool_name),
      };
    }),
  );

  // Connector calls arrive as summaries; their full data is loaded only when the user asks.
  function hasPayload(step: StepItem): boolean {
    return !!step.toolCall.input?.value || !!step.result?.output;
  }

  function summaryLine(step: StepItem): string {
    if (hasPayload(step)) return '';
    const outcome = step.status === 'declined' ? undefined : step.result?.summary?.text;
    return [step.toolCall.summary?.target, outcome].filter(Boolean).join(' → ');
  }

  type FullData = { state: 'loading' } | { state: 'failed'; message: string } | { state: 'ready'; data: ToolCallData };
  let fullData = $state<Record<string, FullData>>({});

  async function showFullData(executionId: string) {
    fullData[executionId] = { state: 'loading' };
    let next: FullData;
    try {
      next = { state: 'ready', data: await getToolCallData(executionId) };
    } catch (error) {
      const gone = error instanceof ApiError && error.status === 404;
      next = {
        state: 'failed',
        message: gone ? "The full data isn't available for this call." : "Couldn't load the full data.",
      };
    }
    fullData[executionId] = next;
  }

  function copyableData(data: ToolCallData): string {
    return JSON.stringify({ sent: data.arguments, got_back: data.result }, null, 2);
  }

  // Group consecutive identical tool calls
  interface StepGroup {
    key: string;
    cleanName: string;
    service: string;
    category: ToolCategory;
    items: StepItem[];
    hasError: boolean;
    isActive: boolean;
    totalDuration: number;
  }

  const stepGroups = $derived.by((): StepGroup[] => {
    const groups: StepGroup[] = [];
    for (const step of steps) {
      const lastGroup = groups[groups.length - 1];
      if (lastGroup && lastGroup.cleanName === step.cleanName && lastGroup.service === step.service) {
        lastGroup.items.push(step);
        if (step.status === 'error') lastGroup.hasError = true;
        if (step.status === 'pending' || step.status === 'running') lastGroup.isActive = true;
        lastGroup.totalDuration += step.result?.duration_ms || 0;
      } else {
        groups.push({
          key: `${step.cleanName}_${step.index}`,
          cleanName: step.cleanName,
          service: step.service,
          category: toolCategory(step.toolCall.tool_name),
          items: [step],
          hasError: step.status === 'error',
          isActive: step.status === 'pending' || step.status === 'running',
          totalDuration: step.result?.duration_ms || 0,
        });
      }
    }
    return groups;
  });

  const anyActive = $derived(steps.some((s) => s.status === 'pending' || s.status === 'running'));
  const anyWaiting = $derived(steps.some((s) => WAITING.has(s.status)));
  // Distinct apps used, in first-seen order — the group header's avatar stack.
  const uniqueServices = $derived([
    ...new Set(steps.map((s) => s.service).filter(Boolean)),
  ]);
  const errorCount = $derived(steps.filter((s) => s.status === 'error').length);
  const totalDurationMs = $derived(steps.reduce((sum, s) => sum + (s.result?.duration_ms || 0), 0));

  const currentStep = $derived(
    anyActive
      ? [...steps].reverse().find((s) => s.status === 'pending' || s.status === 'running')
      : steps[steps.length - 1],
  );

  const summaryLabel = $derived.by(() => {
    if (steps.length === 0) return '';
    if (anyWaiting && !anyActive) return 'Waiting for you';
    if (anyActive) return currentStep ? `${describeStep(currentStep.toolCall.tool_name, 'present')}…` : 'Executing tools…';
    const n = steps.length;
    const services = steps.map((s) => s.service).filter(Boolean);
    const joinedServices = humanJoin(services);
    let base: string;
    if (n === 1) {
      base = describeStep(steps[0].toolCall.tool_name, 'past');
    } else if (joinedServices) {
      base = `Used ${joinedServices} · ${n} ${n === 1 ? 'action' : 'actions'}`;
    } else {
      base = `Completed ${n} ${n === 1 ? 'action' : 'actions'}`;
    }
    return errorCount > 0 ? `${base} · ${errorCount} failed` : base;
  });

  let deckOpen = $state(false);
  let userManuallyToggled = false;

  $effect(() => { if (userManuallyToggled) return; deckOpen = anyActive; });

  function toggleDeck() { userManuallyToggled = true; deckOpen = !deckOpen; }

  let groupStartMs = 0;
  let groupElapsedMs = $state(0);

  $effect(() => {
    if (!anyActive) return;
    if (!groupStartMs) groupStartMs = Date.now();
    const id = setInterval(() => { groupElapsedMs = Date.now() - groupStartMs; }, 150);
    return () => clearInterval(id);
  });

  const durationDisplay = $derived.by(() => {
    if (anyActive) return groupElapsedMs > 0 ? formatDuration(groupElapsedMs) : '';
    return totalDurationMs > 0 ? formatDuration(totalDurationMs) : '';
  });
</script>

{#snippet summaryTray(step: StepItem)}
  {@const call = step.toolCall.summary}
  {@const outcome = step.result?.summary}
  {@const items = outcome?.items ?? []}
  {@const hidden = (outcome?.item_count ?? 0) - items.length}
  <div class="inspector-tray">
    <div class="sheet summary-sheet">
      <div class="sheet-row">
        <span class="sheet-k">Action</span>
        <span class="sheet-v">{step.toolCall.tool?.title ?? call?.action ?? step.cleanName}</span>
      </div>
      {#if step.toolCall.tool?.description}
        <div class="sheet-row">
          <span class="sheet-k">What it does</span>
          <span class="sheet-v">{step.toolCall.tool.description}</span>
        </div>
      {/if}
      {#if call?.target}
        <div class="sheet-row">
          <span class="sheet-k">Asked for</span>
          <span class="sheet-v">{call.target}</span>
        </div>
      {/if}
      {#if outcome?.text && step.status !== 'declined'}
        <div class="sheet-row">
          <span class="sheet-k">{step.status === 'error' ? 'Problem' : 'Got back'}</span>
          <span class="sheet-v">
            {outcome.text}
            {#if items.length > 0}
              <ul class="summary-items">
                {#each items as item}<li>{item}</li>{/each}
                {#if hidden > 0}
                  <li class="summary-more">+{hidden} more</li>
                {/if}
              </ul>
            {/if}
          </span>
        </div>
      {/if}
    </div>
    {#if step.result?.mcp?.execution_id && step.status !== 'declined'}
      {@render fullDataBlock(step.result.mcp.execution_id)}
    {/if}
  </div>
{/snippet}

{#snippet fullDataBlock(id: string)}
  {@const loaded = fullData[id]}
  <div class="full-data">
    {#if loaded?.state === 'ready'}
      {@const sent = readable(loaded.data.arguments ?? {})}
      <div class="tray-toolbar">
        <span class="tray-title">Full data · only shown to you</span>
        <div class="tray-actions">
          <button type="button" class="mini-btn" onclick={() => handleCopy(id, copyableData(loaded.data))}>
            {#if copyStates.get(id)}✓ Copied{:else}Copy{/if}
          </button>
          <button type="button" class="mini-btn" onclick={() => delete fullData[id]}>Hide</button>
        </div>
      </div>
      <div class="sheet-title">SENT</div>
      <pre class="code-box">{sent === '{}' ? 'Nothing' : sent}</pre>
      <div class="sheet-title">GOT BACK</div>
      {#if loaded.data.is_error}
        <p class="summary-note">The call failed. The app's own error text isn't shown because it can contain private details.</p>
      {:else}
        {#each resultParts(loaded.data.result) as part}
          {#if part.image}
            <div class="img-wrap"><img src={part.image} alt="Result" /></div>
          {:else}
            <pre class="code-box">{part.text}</pre>
          {/if}
        {:else}
          <p class="summary-note">Nothing</p>
        {/each}
      {/if}
    {:else}
      <button type="button" class="mini-btn" disabled={loaded?.state === 'loading'} onclick={() => showFullData(id)}>
        {loaded?.state === 'loading' ? 'Loading…' : loaded ? 'Try again' : 'Show full data'}
      </button>
      {#if loaded?.state === 'failed'}
        <span class="summary-note" role="alert">{loaded.message}</span>
      {/if}
    {/if}
  </div>
{/snippet}

{#snippet serviceGlyph(service: string)}
  {#if service === 'Slack'}
    <svg class="service-ico" viewBox="0 0 24 24" fill="none">
      <path d="M6 15a2 2 0 1 1-2-2h2v2zm1 0a2 2 0 1 1 4 0v5a2 2 0 1 1-4 0v-5zm2-8a2 2 0 1 1 2 2H9V7zm0 1a2 2 0 1 1 0 4H4a2 2 0 1 1 0-4h5zm8 2a2 2 0 1 1 2 2h-2v-2zm-1 0a2 2 0 1 1-4 0V5a2 2 0 1 1 4 0v5zm-2 8a2 2 0 1 1-2-2h2v2zm0-1a2 2 0 1 1 0-4h5a2 2 0 1 1 0 4h-5z" fill="#4A154B"/>
    </svg>
  {:else if service === 'Gmail'}
    <svg class="service-ico" viewBox="0 0 24 24" fill="none">
      <path d="M4 4h16c1.1 0 2 .9 2 2v12c0 1.1-.9 2-2 2H4c-1.1 0-2-.9-2-2V6c0-1.1.9-2 2-2z" fill="#ea4335" opacity="0.15"/>
      <path d="M22 6l-10 7L2 6" stroke="#ea4335" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/>
      <rect x="2" y="4" width="20" height="16" rx="2" stroke="#ea4335" stroke-width="2"/>
    </svg>
  {:else if service === 'GitHub'}
    <svg class="service-ico" viewBox="0 0 24 24" fill="currentColor">
      <path d="M12 2C6.477 2 2 6.484 2 12.017c0 4.425 2.865 8.18 6.839 9.504.5.092.682-.217.682-.483 0-.237-.008-.868-.013-1.703-2.782.605-3.369-1.343-3.369-1.343-.454-1.158-1.11-1.466-1.11-1.466-.908-.62.069-.608.069-.608 1.003.07 1.53 1.032 1.53 1.032.892 1.53 2.341 1.088 2.91.832.092-.647.35-1.088.636-1.338-2.22-.253-4.555-1.113-4.555-4.951 0-1.093.39-1.988 1.029-2.688-.103-.253-.446-1.272.098-2.65 0 0 .84-.27 2.75 1.026A9.564 9.564 0 0112 6.844c.85.004 1.705.115 2.504.337 1.909-1.296 2.747-1.027 2.747-1.027.546 1.379.202 2.398.1 2.651.64.7 1.028 1.595 1.028 2.688 0 3.848-2.339 4.695-4.566 4.943.359.309.678.92.678 1.855 0 1.338-.012 2.419-.012 2.747 0 .268.18.58.688.482A10.019 10.019 0 0022 12.017C22 6.484 17.522 2 12 2z"/>
    </svg>
  {:else if service === 'Jira'}
    <svg class="service-ico" viewBox="0 0 24 24" fill="#0052cc">
      <path d="M11.53 2c0 2.4 1.97 4.35 4.39 4.35h1.78v1.74c0 2.4 1.97 4.35 4.39 4.35V2h-10.56zm-4.4 4.4c0 2.4 1.97 4.35 4.39 4.35h1.78v1.74c0 2.4 1.97 4.35 4.39 4.35V6.4H7.13zm-4.4 4.4c0 2.4 1.97 4.35 4.39 4.35h1.78v1.74c0 2.4 1.97 4.35 4.39 4.35V10.8H2.73z"/>
    </svg>
  {:else}
    <svg class="service-ico" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
      <polyline points="13 2 3 14 12 14 11 22 21 10 12 10 13 2"></polyline>
    </svg>
  {/if}
{/snippet}

{#if mcpToolCalls.length > 0}
  <div class="action-pill-wrapper">
    <!-- ═══ COMPACT ACTION PILL (Auto-width, sits naturally in message flow) ═══ -->
    <button
      type="button"
      class="action-pill"
      class:action-pill--active={anyActive}
      class:action-pill--open={deckOpen}
      onclick={toggleDeck}
      aria-expanded={deckOpen}
      aria-label={summaryLabel}
    >
      <!-- Status Icon -->
      <span class="pill-beacon">
        {#if anyActive}
          <span class="pulse-beacon"></span>
        {:else if errorCount > 0}
          <span class="dot-beacon dot-beacon--err">✕</span>
        {:else}
          <span class="dot-beacon dot-beacon--ok">✓</span>
        {/if}
      </span>

      <!-- App avatar stack (design group header) -->
      {#if !anyActive && uniqueServices.length > 0}
        <span class="pill-avatars">
          {#each uniqueServices.slice(0, 4) as svc (svc)}
            <span class="pill-avatar">{svc.charAt(0).toUpperCase()}</span>
          {/each}
        </span>
      {/if}

      <!-- Narrative Text -->
      <span class="pill-text">{summaryLabel}</span>

      <!-- Telemetry and Disclosure -->
      {#if durationDisplay}
        <span class="pill-time">{durationDisplay}</span>
      {/if}

      <svg class="pill-chevron" class:pill-chevron--open={deckOpen} width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
        <polyline points="6 9 12 15 18 9"></polyline>
      </svg>
    </button>

    <!-- ═══ EXPANDED ACTION DRAWER (Tucked underneath with indentation) ═══ -->
    {#if deckOpen}
      <div class="action-drawer">
        <div class="drawer-rail">
          {#each stepGroups as group (group.key)}
            {@const isBatch = group.items.length > 1}
            {@const isGroupExpanded = expandedGroups.has(group.key)}
            {@const failedCount = group.items.filter((i) => i.status === 'error').length}

            {#if isBatch}
              <!-- Batch Group -->
              <div class="stepper-node">
                <button
                  type="button"
                  class="node-header"
                  onclick={() => toggleGroup(group.key)}
                  aria-expanded={isGroupExpanded}
                >
                  <span class="node-bullet" class:node-bullet--err={group.hasError}></span>

                  {#if group.service}
                    <span class="svc-tag">
                      {@render serviceGlyph(group.service)}
                      <span>{group.service}</span>
                    </span>
                  {/if}

                  <span class="node-title">{group.cleanName}</span>
                  <span class="count-tag">{group.items.length} calls</span>
                  {#if failedCount > 0}
                    <span class="count-tag count-tag--fail">{failedCount} failed</span>
                  {/if}
                  {#if accessInfo(group.items[0].toolCall.tool)}
                    {@const access = accessInfo(group.items[0].toolCall.tool)}
                    <span class="access-pill access-pill--{access?.kind}">{access?.label}</span>
                  {/if}

                  <div class="node-end">
                    {#if group.totalDuration > 0}
                      <span class="node-time">{formatDuration(group.totalDuration)}</span>
                    {/if}
                    <svg class="node-chevron" class:node-chevron--open={isGroupExpanded} width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                  </div>
                </button>

                {#if isGroupExpanded}
                  <div class="sub-stepper">
                    {#each group.items as item, itemIdx (item.toolCall.tool_id)}
                      {@const isItemExpanded = expandedBlocks.has(item.toolCall.tool_id)}
                      {@const showRaw = rawJsonIds.has(item.toolCall.tool_id)}

                      <div class="sub-node">
                        <button
                          type="button"
                          class="sub-node-row"
                          onclick={() => toggleBlock(item.toolCall.tool_id)}
                          aria-expanded={isItemExpanded}
                        >
                          <span class="sub-branch">↳</span>
                          <span class="sub-idx">#{itemIdx + 1}</span>
                          <span
                            class="sub-bullet"
                            class:sub-bullet--run={item.status === 'pending' || item.status === 'running'}
                            class:sub-bullet--err={item.status === 'error'}
                          ></span>

                          {#if item.toolCall.input?.value}
                            {@const entries = Object.entries(item.toolCall.input.value)}
                            <div class="arg-row">
                              {#each entries.slice(0, 2) as [k, v]}
                                <span class="arg-pill">
                                  <span class="arg-pill__k">{k}:</span>
                                  <span class="arg-pill__v">{formatArgValue(v)}</span>
                                </span>
                              {/each}
                              {#if entries.length > 2}
                                <span class="arg-more">+{entries.length - 2}</span>
                              {/if}
                            </div>
                          {/if}

                          {#if summaryLine(item)}
                            <span class="summary-line">{summaryLine(item)}</span>
                          {/if}

                          {#if item.result?.duration_ms}
                            <span class="node-time node-time--sub">{formatDuration(item.result.duration_ms)}</span>
                          {/if}
                        </button>

                        <!-- Sub-item Output Drawer -->
                        {#if isItemExpanded && item.result && !hasPayload(item)}
                          {@render summaryTray(item)}
                        {:else if isItemExpanded && item.result}
                          <div class="inspector-tray">
                            <div class="tray-toolbar">
                              <span class="tray-title">{item.cleanName}</span>
                              <div class="tray-actions">
                                <button type="button" class="mini-btn" class:mini-btn--on={showRaw} onclick={() => toggleRawJson(item.toolCall.tool_id)}>
                                  JSON
                                </button>
                                <button type="button" class="mini-btn" onclick={() => handleCopy(item.toolCall.tool_id, JSON.stringify({ input: item.toolCall.input?.value, output: item.result?.output }, null, 2))}>
                                  {#if copyStates.get(item.toolCall.tool_id)}✓ Copied{:else}Copy{/if}
                                </button>
                              </div>
                            </div>

                            {#if showRaw}
                              <pre class="code-box"><code>{JSON.stringify({ input: item.toolCall.input?.value, output: item.result?.output }, null, 2)}</code></pre>
                            {:else if item.result?.output?.content}
                              {#each item.result.output.content as content}
                                {#if content.type === 'text' && content.text}
                                  {@const parsed = tryParseJson(content.text)}
                                  {#if parsed?.type === 'object'}
                                    <div class="sheet">
                                      {#each Object.entries(parsed.data) as [k, val]}
                                        <div class="sheet-row">
                                          <span class="sheet-k">{k}</span>
                                          <span class="sheet-v">{formatValue(val)}</span>
                                        </div>
                                      {/each}
                                    </div>
                                  {:else}
                                    <pre class="code-box">{content.text}</pre>
                                  {/if}
                                {/if}
                              {/each}
                            {/if}
                          </div>
                        {/if}
                      </div>
                    {/each}
                  </div>
                {/if}
              </div>

            {:else}
              <!-- Single Item -->
              {@const step = group.items[0]}
              {@const isExpanded = expandedBlocks.has(step.toolCall.tool_id)}
              {@const showRaw = rawJsonIds.has(step.toolCall.tool_id)}
              {@const searchQuery = tableSearchQueries[step.toolCall.tool_id] || ''}

              <div class="stepper-node">
                <button
                  type="button"
                  class="node-header"
                  onclick={() => toggleBlock(step.toolCall.tool_id)}
                  aria-expanded={isExpanded}
                >
                  <span
                    class="node-bullet"
                    class:node-bullet--run={step.status === 'pending' || step.status === 'running'}
                    class:node-bullet--wait={WAITING.has(step.status)}
                    class:node-bullet--declined={step.status === 'declined'}
                    class:node-bullet--err={step.status === 'error'}
                  ></span>

                  {#if step.service}
                    <span class="svc-tag">
                      {@render serviceGlyph(step.service)}
                      <span>{step.service}</span>
                    </span>
                  {/if}

                  <span class="node-title">{step.cleanName}</span>

                  {#if step.toolCall.input?.value}
                    {@const entries = Object.entries(step.toolCall.input.value)}
                    <div class="arg-row">
                      {#each entries.slice(0, 3) as [k, v]}
                        <span class="arg-pill">
                          <span class="arg-pill__k">{k}:</span>
                          <span class="arg-pill__v">{formatArgValue(v)}</span>
                        </span>
                      {/each}
                      {#if entries.length > 3}
                        <span class="arg-more">+{entries.length - 3}</span>
                      {/if}
                    </div>
                  {/if}

                  {#if summaryLine(step)}
                    <span class="summary-line">{summaryLine(step)}</span>
                  {/if}

                  {#if accessInfo(step.toolCall.tool)}
                    {@const access = accessInfo(step.toolCall.tool)}
                    <span class="access-pill access-pill--{access?.kind}">{access?.label}</span>
                  {/if}

                  <div class="node-end">
                    {#if step.result?.duration_ms}
                      <span class="node-time">{formatDuration(step.result.duration_ms)}</span>
                    {/if}
                    <svg class="node-chevron" class:node-chevron--open={isExpanded} width="11" height="11" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.5">
                      <polyline points="6 9 12 15 18 9"></polyline>
                    </svg>
                  </div>
                </button>

                <!-- Live progress the running tool reports (design: bar only
                     while the server sends progress). -->
                {#if (step.status === 'running' || step.status === 'pending') && toolProgress[step.toolCall.tool_id]}
                  {@const p = toolProgress[step.toolCall.tool_id]}
                  {@const pct = p.total && p.total > 0
                    ? Math.max(0, Math.min(100, Math.round((p.progress / p.total) * 100)))
                    : null}
                  <div class="progress-row">
                    <div class="progress-track">
                      <div
                        class="progress-fill"
                        class:progress-fill--indeterminate={pct === null}
                        style={pct !== null ? `width:${pct}%` : undefined}
                      ></div>
                    </div>
                    <span class="progress-meta">
                      {#if pct !== null}{p.total && Number.isFinite(p.total)
                          ? `${Math.round(p.progress)} of ${Math.round(p.total)}`
                          : `${pct}%`}{/if}
                      {#if p.message}<span class="progress-msg">{p.message}</span>{/if}
                    </span>
                  </div>
                {/if}

                <!-- Waiting / declined status word (color is never the only signal). -->
                {#if WAITING.has(step.status)}
                  <div class="status-note status-note--wait">
                    {step.status === 'needs_approval'
                      ? 'Needs approval · see below'
                      : 'Needs your input · see below'}
                  </div>
                {:else if step.status === 'declined'}
                  <div class="status-note status-note--declined">Not run — you declined</div>
                {/if}

                <!-- Streaming text -->
                {#if (step.status === 'pending' || step.status === 'running') && step.toolCall.input_text}
                  <div class="streaming-row">
                    <span class="streaming-dot"></span>
                    <code>{step.toolCall.input_text}</code>
                  </div>
                {/if}

                <!-- Output Inspector Drawer -->
                {#if isExpanded && step.result && !hasPayload(step)}
                  {@render summaryTray(step)}
                {:else if isExpanded && step.result}
                  <div class="inspector-tray">
                    <div class="tray-toolbar">
                      <span class="tray-title">{step.cleanName}</span>
                      {#if !showRaw && viewLabel(step.result.view)}
                        <span class="view-pill">Got back {viewLabel(step.result.view)} view</span>
                      {/if}
                      <div class="tray-actions">
                        <button type="button" class="mini-btn" class:mini-btn--on={showRaw} onclick={() => toggleRawJson(step.toolCall.tool_id)}>
                          JSON
                        </button>
                        <button type="button" class="mini-btn" onclick={() => handleCopy(step.toolCall.tool_id, JSON.stringify({ input: step.toolCall.input?.value, output: step.result?.output }, null, 2))}>
                          {#if copyStates.get(step.toolCall.tool_id)}✓ Copied{:else}Copy{/if}
                        </button>
                      </div>
                    </div>

                    {#if showRaw}
                      <pre class="code-box"><code>{JSON.stringify({ input: step.toolCall.input?.value, output: step.result.output }, null, 2)}</code></pre>
                    {:else}
                      <!-- Parameters -->
                      {#if step.toolCall.input?.value && Object.keys(step.toolCall.input.value).length > 0}
                        <div class="sheet">
                          <div class="sheet-title">PARAMETERS</div>
                          {#each Object.entries(step.toolCall.input.value) as [k, val]}
                            <div class="sheet-row">
                              <span class="sheet-k">{k}</span>
                              <span class="sheet-v">{formatValue(val)}</span>
                            </div>
                          {/each}
                        </div>
                      {/if}

                      <!-- Output Results -->
                      {#if step.result.output?.content}
                        {#each step.result.output.content as content}
                          {#if content.type === 'text' && content.text}
                            {@const parsed = tryParseJson(content.text)}

                            {#if parsed?.type === 'array-objects'}
                              {@const filteredData = filterTableRows(parsed.data, searchQuery)}
                              {@const headers = getTableHeaders(parsed.data)}

                              <div class="table-container">
                                <div class="table-head-bar">
                                  <span class="table-count">{filteredData.length} records</span>
                                  {#if parsed.data.length > 2}
                                    <input
                                      type="text"
                                      placeholder="Filter records…"
                                      value={searchQuery}
                                      oninput={(e) => { tableSearchQueries = { ...tableSearchQueries, [step.toolCall.tool_id]: (e.target as HTMLInputElement).value }; }}
                                      class="filter-inp"
                                    />
                                  {/if}
                                </div>
                                <div class="table-scroll">
                                  <table class="data-tbl">
                                    <thead>
                                      <tr>
                                        <th class="tbl-idx">#</th>
                                        {#each headers as h}<th>{formatKeyLabel(h)}</th>{/each}
                                      </tr>
                                    </thead>
                                    <tbody>
                                      {#each filteredData as row, rIdx}
                                        <tr>
                                          <td class="tbl-idx">{rIdx + 1}</td>
                                          {#each headers as h}
                                            {@const cellType = detectValueType(row[h])}
                                            <td title={formatValue(row[h])} class:num-cell={cellType === 'number'}>
                                              {#if cellType === 'url'}
                                                <a href={String(row[h])} target="_blank" rel="noopener noreferrer" class="tbl-link">
                                                  {truncateUrl(String(row[h]), 32)} ↗
                                                </a>
                                              {:else if cellType === 'email'}
                                                <a href={`mailto:${row[h]}`} class="tbl-link">{row[h]}</a>
                                              {:else if cellType === 'boolean'}
                                                <span class="tbl-tag" class:tbl-tag--yes={row[h]}>{row[h] ? 'Yes' : 'No'}</span>
                                              {:else if cellType === 'null'}
                                                <span class="tbl-null">—</span>
                                              {:else if cellType === 'date'}
                                                <span class="tbl-date">{formatDate(String(row[h]))}</span>
                                              {:else}
                                                {formatValue(row[h])}
                                              {/if}
                                            </td>
                                          {/each}
                                        </tr>
                                      {/each}
                                    </tbody>
                                  </table>
                                </div>
                              </div>

                            {:else if parsed?.type === 'object'}
                              <div class="sheet">
                                <div class="sheet-title">RESULT</div>
                                {#each Object.entries(parsed.data) as [k, val]}
                                  {@const vtype = detectValueType(val)}
                                  <div class="sheet-row">
                                    <span class="sheet-k">{k}</span>
                                    <span class="sheet-v">
                                      {#if vtype === 'url'}
                                        <a href={String(val)} target="_blank" rel="noopener noreferrer" class="tbl-link">{truncateUrl(String(val))} ↗</a>
                                      {:else if vtype === 'email'}
                                        <a href={`mailto:${val}`} class="tbl-link">{val}</a>
                                      {:else if vtype === 'boolean'}
                                        <span class="tbl-tag" class:tbl-tag--yes={val}>{val ? 'true' : 'false'}</span>
                                      {:else if vtype === 'null'}
                                        <span class="tbl-null">null</span>
                                      {:else}
                                        {formatValue(val)}
                                      {/if}
                                    </span>
                                  </div>
                                {/each}
                              </div>

                            {:else}
                              {#if hasMarkdown(content.text)}
                                <div class="prose-wrap">{@html renderMarkdown(content.text)}</div>
                              {:else}
                                <pre class="code-box">{content.text}</pre>
                              {/if}
                            {/if}

                          {:else if content.type === 'image' && content.data}
                            <div class="img-wrap">
                              <img src={`data:${content.mimeType || 'image/png'};base64,${content.data}`} alt={content.name || 'Result'} />
                            </div>

                          {:else if content.type === 'resource'}
                            {@const resourceUrl = safeHttpsUrl(content.uri)}
                            <!-- File / Media view (design "Details" screen). -->
                            {#if content.mimeType?.startsWith('image/') && content.data}
                              <div class="img-wrap">
                                <img src={`data:${content.mimeType};base64,${content.data}`} alt={content.name || 'Result'} />
                              </div>
                            {:else if content.mimeType?.startsWith('audio/') && (content.data || resourceUrl)}
                              <!-- svelte-ignore a11y_media_has_caption -->
                              <audio class="media-audio" controls preload="none" src={content.data ? `data:${content.mimeType};base64,${content.data}` : resourceUrl}></audio>
                            {:else}
                              <svelte:element
                                this={resourceUrl ? 'a' : 'span'}
                                class="file-chip"
                                href={resourceUrl}
                                target={resourceUrl ? '_blank' : undefined}
                                rel={resourceUrl ? 'noopener noreferrer' : undefined}
                                class:file-chip--nolink={!resourceUrl}
                              >
                                <svg class="file-chip__ico" width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">
                                  <path d="M14 3v4a1 1 0 0 0 1 1h4"></path>
                                  <path d="M17 21H7a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h7l5 5v11a2 2 0 0 1-2 2z"></path>
                                </svg>
                                <span class="file-chip__name">{content.name || content.uri || 'File'}</span>
                                {#if content.mimeType}<span class="file-chip__type">{content.mimeType}</span>{/if}
                                {#if resourceUrl}<span class="file-chip__open">Open ↗</span>{/if}
                              </svelte:element>
                            {/if}
                          {/if}
                        {/each}
                      {/if}

                      <!-- Error -->
                      {#if step.result.output?.isError}
                        <div class="error-strip">
                          <span class="error-strip__badge">FAILED</span>
                          <span class="error-strip__msg">{step.result.output.content?.[0]?.text || 'Execution error'}</span>
                        </div>
                      {/if}
                    {/if}
                  </div>
                {/if}
              </div>
            {/if}
          {/each}
        </div>
      </div>
    {/if}
  </div>
{/if}

<style>
  /* ══════════════════════════════════════════════════════
     INNOVATIVE ACTION PILL (NO FULL-WIDTH ROW, NO AWKWARD BOX CARDS)
     Hugs content neatly like a floating badge.
     Seamlessly integrated into chat flow.
     ══════════════════════════════════════════════════════ */

  .action-pill-wrapper {
    display: inline-flex;
    flex-direction: column;
    align-items: flex-start;
    max-width: 100%;
    margin: 0.125rem 0 0.5rem;
  }

  /* ─── The Pill (Auto-width, sits like a chic badge) ─── */
  .action-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.4375rem;
    width: fit-content;
    max-width: 100%;
    padding: 0.3125rem 0.6875rem;
    border-radius: 9999px;
    border: none;
    background: rgba(0, 0, 0, 0.04);
    color: #334155;
    font-family: 'Inter', system-ui, -apple-system, sans-serif;
    font-size: 0.75rem;
    font-weight: 500;
    line-height: 1.2;
    cursor: pointer;
    user-select: none;
    transition: all 0.15s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .action-pill:hover {
    background: rgba(0, 0, 0, 0.07);
    color: #0f172a;
    transform: translateY(-0.5px);
  }

  .action-pill--active {
    background: rgba(37, 99, 235, 0.08);
    color: #1d4ed8;
  }

  .action-pill--open {
    background: rgba(0, 0, 0, 0.08);
    color: #0f172a;
  }

  /* Dark mode */
  @media (prefers-color-scheme: dark) {
    .action-pill {
      background: rgba(255, 255, 255, 0.06);
      color: #94a3b8;
    }
    .action-pill:hover {
      background: rgba(255, 255, 255, 0.1);
      color: #f8fafc;
    }
    .action-pill--active {
      background: rgba(59, 130, 246, 0.15);
      color: #60a5fa;
    }
    .action-pill--open {
      background: rgba(255, 255, 255, 0.12);
      color: #f8fafc;
    }
  }

  :root[data-theme='dark'] .action-pill {
    background: rgba(255, 255, 255, 0.06);
    color: #94a3b8;
  }
  :root[data-theme='dark'] .action-pill:hover {
    background: rgba(255, 255, 255, 0.1);
    color: #f8fafc;
  }

  /* Beacon icon */
  .pill-beacon {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
  }

  .dot-beacon {
    font-size: 0.6875rem;
    font-weight: 700;
    line-height: 1;
  }
  .dot-beacon--ok { color: #10b981; }
  .dot-beacon--err { color: #ef4444; }

  .pulse-beacon {
    width: 7px;
    height: 7px;
    border-radius: 50%;
    background: #3b82f6;
    animation: beaconPulse 1.4s ease-in-out infinite;
  }

  @keyframes beaconPulse {
    0%, 100% { opacity: 1; transform: scale(1); }
    50% { opacity: 0.4; transform: scale(0.85); }
  }

  .pill-text {
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
    letter-spacing: -0.01em;
  }

  .pill-time {
    font-family: 'JetBrains Mono', 'SF Mono', monospace;
    font-size: 0.6875rem;
    opacity: 0.6;
    font-variant-numeric: tabular-nums;
  }

  .pill-chevron {
    flex-shrink: 0;
    opacity: 0.5;
    transition: transform 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  }

  .pill-chevron--open {
    transform: rotate(180deg);
  }

  /* ═══ EXPANDED ACTION DRAWER ═══ */
  .action-drawer {
    display: flex;
    flex-direction: column;
    width: 100%;
    max-width: 620px;
    margin-top: 0.375rem;
    animation: expandFade 0.2s cubic-bezier(0.16, 1, 0.3, 1);
  }

  @keyframes expandFade {
    from { opacity: 0; transform: translateY(-4px); }
    to { opacity: 1; transform: translateY(0); }
  }

  .drawer-rail {
    display: flex;
    flex-direction: column;
    padding-left: 0.75rem;
    margin-left: 0.5rem;
    border-left: 1.5px solid rgba(0, 0, 0, 0.08);
    gap: 0.25rem;
  }

  @media (prefers-color-scheme: dark) {
    .drawer-rail {
      border-left-color: rgba(255, 255, 255, 0.08);
    }
  }

  /* ─── Stepper Nodes ─── */
  .stepper-node {
    display: flex;
    flex-direction: column;
  }

  .node-header {
    display: flex;
    align-items: center;
    gap: 0.4375rem;
    width: 100%;
    padding: 0.3125rem 0.5rem;
    background: transparent;
    border: none;
    border-radius: 6px;
    cursor: pointer;
    text-align: left;
    transition: background 0.12s ease;
  }

  .node-header:hover {
    background: rgba(0, 0, 0, 0.035);
  }

  @media (prefers-color-scheme: dark) {
    .node-header:hover {
      background: rgba(255, 255, 255, 0.05);
    }
  }

  .node-bullet {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #10b981;
    flex-shrink: 0;
  }

  .node-bullet--run { background: #3b82f6; }
  .node-bullet--wait { background: #d97706; }
  .node-bullet--declined { background: #94a3b8; }
  .node-bullet--err { background: #ef4444; }

  /* Live progress bar (design: server-reported progress only) */
  .progress-row {
    display: flex;
    align-items: center;
    gap: 10px;
    margin: 6px 0 2px 13px;
  }

  .progress-track {
    flex: 1;
    height: 5px;
    border-radius: 999px;
    background: rgba(45, 95, 164, 0.14);
    overflow: hidden;
    min-width: 80px;
    max-width: 280px;
  }

  .progress-fill {
    height: 100%;
    border-radius: 999px;
    background: #2d5fa4;
    transition: width 0.25s ease;
  }

  .progress-fill--indeterminate {
    width: 40%;
    animation: progress-slide 1.1s ease-in-out infinite;
  }

  @keyframes progress-slide {
    0% { margin-left: -40%; }
    100% { margin-left: 100%; }
  }

  .progress-meta {
    font-size: 11px;
    color: #64748b;
    font-variant-numeric: tabular-nums;
    white-space: nowrap;
    display: inline-flex;
    gap: 6px;
    align-items: baseline;
  }

  .progress-msg {
    color: #475467;
    max-width: 220px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  /* Waiting / declined status word under a step */
  .status-note {
    font-size: 12px;
    margin: 4px 0 2px 13px;
    font-weight: 500;
  }

  .status-note--wait { color: #8a5a0b; }
  .status-note--declined { color: #64748b; }

  .summary-line {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    font-size: 11.5px;
    opacity: 0.75;
  }
  .summary-sheet .sheet-k { min-width: 90px; }
  .summary-items { margin: 4px 0 0; padding-inline-start: 16px; list-style: disc; }
  .summary-more { list-style: none; opacity: 0.7; }
  .summary-note { margin: 4px 0 0; font-size: 11px; opacity: 0.75; }
  .full-data { margin-top: 8px; }

  /* Access pill (Reads / Changes / Deletes data) */
  .access-pill {
    flex-shrink: 0;
    font-size: 10.5px;
    font-weight: 600;
    padding: 2px 8px;
    border-radius: 999px;
    white-space: nowrap;
    letter-spacing: 0.01em;
  }

  .access-pill--reads { background: #f1f5f9; color: #475467; }
  .access-pill--changes { background: #fbf1de; color: #8a5a0b; }
  .access-pill--deletes { background: #fdecec; color: #b91c1c; }

  /* Stacked app avatars in the group header */
  .pill-avatars {
    display: inline-flex;
    align-items: center;
    flex-shrink: 0;
  }

  .pill-avatar {
    width: 16px;
    height: 16px;
    border-radius: 5px;
    background: #eff4fc;
    color: #2d5fa4;
    font-size: 9px;
    font-weight: 700;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border: 1.5px solid var(--timeline-avatar-ring, #ffffff);
    margin-left: -5px;
  }

  .pill-avatar:first-child { margin-left: 0; }

  /* "Got back … view" pill in the expanded tray */
  .view-pill {
    font-size: 10.5px;
    font-weight: 600;
    color: #2d5fa4;
    background: #eff4fc;
    border-radius: 999px;
    padding: 2px 9px;
    white-space: nowrap;
  }

  /* File chip (File view) */
  .file-chip {
    display: inline-flex;
    align-items: center;
    gap: 8px;
    margin-top: 8px;
    padding: 8px 12px;
    border: 1px solid #e2e8f0;
    border-radius: 9px;
    background: #ffffff;
    color: #1c2938;
    text-decoration: none;
    font-size: 13px;
    max-width: 100%;
  }

  .file-chip:hover { border-color: #c5d3ec; background: #f8fafc; }
  .file-chip--nolink { cursor: default; pointer-events: none; }
  .file-chip__ico { color: #2d5fa4; flex-shrink: 0; }
  .file-chip__name {
    font-weight: 500;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .file-chip__type { color: #64748b; font-size: 11px; }
  .file-chip__open { margin-left: 4px; color: #2d5fa4; font-weight: 600; font-size: 12px; }

  .media-audio { margin-top: 8px; width: 100%; max-width: 360px; height: 36px; }

  /* Service Glyph */
  .svc-tag {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    padding: 0.0625rem 0.3125rem;
    border-radius: 4px;
    background: rgba(0, 0, 0, 0.05);
    font-size: 0.625rem;
    font-weight: 600;
    letter-spacing: 0.02em;
    text-transform: uppercase;
    color: #475569;
    flex-shrink: 0;
  }

  @media (prefers-color-scheme: dark) {
    .svc-tag {
      background: rgba(255, 255, 255, 0.08);
      color: #94a3b8;
    }
  }

  .service-ico {
    width: 10px;
    height: 10px;
    flex-shrink: 0;
  }

  .node-title {
    font-family: 'JetBrains Mono', 'SF Mono', monospace;
    font-size: 0.75rem;
    font-weight: 600;
    color: #0f172a;
    white-space: nowrap;
    flex-shrink: 0;
  }

  @media (prefers-color-scheme: dark) {
    .node-title {
      color: #f8fafc;
    }
  }

  .count-tag {
    font-size: 0.625rem;
    font-weight: 500;
    color: #64748b;
    background: rgba(0, 0, 0, 0.04);
    padding: 0.0625rem 0.25rem;
    border-radius: 3px;
  }

  .count-tag--fail {
    color: #ef4444;
    background: rgba(239, 68, 68, 0.1);
  }

  .arg-row {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-width: 0;
    overflow: hidden;
  }

  .arg-pill {
    display: inline-flex;
    align-items: center;
    gap: 0.125rem;
    font-family: 'JetBrains Mono', 'SF Mono', monospace;
    font-size: 0.6875rem;
    background: rgba(0, 0, 0, 0.035);
    padding: 0.0625rem 0.25rem;
    border-radius: 3px;
    white-space: nowrap;
  }

  @media (prefers-color-scheme: dark) {
    .arg-pill {
      background: rgba(255, 255, 255, 0.05);
    }
  }

  .arg-pill__k { color: #0284c7; }
  .arg-pill__v { color: #b45309; max-width: 140px; overflow: hidden; text-overflow: ellipsis; }

  @media (prefers-color-scheme: dark) {
    .arg-pill__k { color: #38bdf8; }
    .arg-pill__v { color: #fbbf24; }
  }

  .arg-more {
    font-size: 0.625rem;
    color: #94a3b8;
  }

  .node-end {
    display: flex;
    align-items: center;
    gap: 0.3125rem;
    margin-left: auto;
    flex-shrink: 0;
  }

  .node-time {
    font-family: 'JetBrains Mono', 'SF Mono', monospace;
    font-size: 0.6875rem;
    color: #94a3b8;
    font-variant-numeric: tabular-nums;
  }

  .node-time--sub {
    margin-left: auto;
  }

  .node-chevron {
    color: #94a3b8;
    transition: transform 0.15s ease;
  }

  .node-chevron--open {
    transform: rotate(180deg);
  }

  /* Sub Stepper (for grouped batch calls) */
  .sub-stepper {
    display: flex;
    flex-direction: column;
    margin-left: 0.75rem;
    gap: 1px;
  }

  .sub-node-row {
    display: flex;
    align-items: center;
    gap: 0.3125rem;
    width: 100%;
    padding: 0.1875rem 0.375rem;
    background: transparent;
    border: none;
    border-radius: 4px;
    cursor: pointer;
    text-align: left;
    transition: background 0.1s ease;
  }

  .sub-node-row:hover {
    background: rgba(0, 0, 0, 0.03);
  }

  .sub-branch {
    color: #94a3b8;
    font-size: 0.75rem;
    flex-shrink: 0;
  }

  .sub-idx {
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.625rem;
    color: #94a3b8;
    flex-shrink: 0;
  }

  .sub-bullet {
    width: 4px;
    height: 4px;
    border-radius: 50%;
    background: #10b981;
    flex-shrink: 0;
  }

  .sub-bullet--run { background: #3b82f6; }
  .sub-bullet--err { background: #ef4444; }

  /* ─── Inspector Tray ─── */
  .inspector-tray {
    display: flex;
    flex-direction: column;
    margin: 0.25rem 0 0.375rem 1rem;
    padding: 0.4375rem 0.5rem;
    background: rgba(0, 0, 0, 0.025);
    border-radius: 6px;
    gap: 0.3125rem;
    animation: expandFade 0.15s ease;
  }

  @media (prefers-color-scheme: dark) {
    .inspector-tray {
      background: rgba(255, 255, 255, 0.035);
    }
  }

  .tray-toolbar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding-bottom: 0.1875rem;
  }

  .tray-title {
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.6875rem;
    font-weight: 600;
    color: #64748b;
  }

  .tray-actions {
    display: flex;
    gap: 0.25rem;
  }

  .mini-btn {
    padding: 0.0625rem 0.375rem;
    border-radius: 3px;
    border: none;
    background: rgba(0, 0, 0, 0.05);
    font-size: 0.625rem;
    font-weight: 500;
    color: #64748b;
    cursor: pointer;
    transition: all 0.1s ease;
  }

  .mini-btn:hover {
    color: #0f172a;
    background: rgba(0, 0, 0, 0.08);
  }

  .mini-btn--on {
    color: #2563eb;
    background: rgba(37, 99, 235, 0.12);
  }

  /* Property Sheet */
  .sheet {
    display: flex;
    flex-direction: column;
    background: rgba(0, 0, 0, 0.02);
    border-radius: 4px;
    padding: 0.25rem 0.375rem;
    gap: 1px;
  }

  .sheet-title {
    font-size: 0.5625rem;
    font-weight: 700;
    letter-spacing: 0.05em;
    color: #94a3b8;
    margin-bottom: 0.125rem;
  }

  .sheet-row {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    font-size: 0.75rem;
    padding: 0.0625rem 0;
  }

  .sheet-k {
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.6875rem;
    color: #0284c7;
    min-width: 70px;
    flex-shrink: 0;
  }

  .sheet-v {
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.75rem;
    color: #0f172a;
    word-break: break-word;
    flex: 1;
    min-width: 0;
  }

  @media (prefers-color-scheme: dark) {
    .sheet-k { color: #38bdf8; }
    .sheet-v { color: #f8fafc; }
  }

  /* Data Table */
  .table-container {
    border-radius: 4px;
    overflow: hidden;
  }

  .table-head-bar {
    display: flex;
    align-items: center;
    justify-content: space-between;
    padding: 0.1875rem 0.25rem;
  }

  .table-count {
    font-size: 0.625rem;
    color: #94a3b8;
  }

  .filter-inp {
    border: none;
    background: rgba(0, 0, 0, 0.05);
    font-size: 0.625rem;
    padding: 0.0625rem 0.3125rem;
    border-radius: 3px;
    outline: none;
    width: 90px;
    color: inherit;
  }

  .table-scroll {
    overflow-x: auto;
    max-height: 240px;
  }

  .data-tbl {
    border-collapse: collapse;
    width: 100%;
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.6875rem;
    text-align: left;
  }

  .data-tbl th, .data-tbl td {
    padding: 0.25rem 0.375rem;
    white-space: nowrap;
    max-width: 200px;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .data-tbl th {
    position: sticky;
    top: 0;
    background: rgba(0, 0, 0, 0.04);
    font-size: 0.5625rem;
    font-weight: 700;
    text-transform: uppercase;
    color: #64748b;
  }

  .data-tbl td { color: #0f172a; }
  .data-tbl tbody tr:hover { background: rgba(0, 0, 0, 0.03); }

  @media (prefers-color-scheme: dark) {
    .data-tbl th { background: rgba(255, 255, 255, 0.06); color: #94a3b8; }
    .data-tbl td { color: #f8fafc; }
    .data-tbl tbody tr:hover { background: rgba(255, 255, 255, 0.04); }
  }

  .tbl-idx { width: 1.5rem; text-align: center; color: #94a3b8; }
  .num-cell { text-align: right; font-variant-numeric: tabular-nums; }
  .tbl-link { color: #2563eb; text-decoration: none; }
  .tbl-link:hover { text-decoration: underline; }
  .tbl-tag { font-size: 0.5625rem; padding: 0 0.1875rem; border-radius: 2px; background: rgba(0,0,0,0.05); }
  .tbl-tag--yes { color: #059669; }
  .tbl-null { color: #94a3b8; font-style: italic; }
  .tbl-date { color: #64748b; }

  /* Code box */
  .code-box {
    margin: 0;
    padding: 0.375rem;
    background: rgba(0, 0, 0, 0.03);
    border-radius: 4px;
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.6875rem;
    line-height: 1.45;
    color: inherit;
    max-height: 220px;
    overflow: auto;
    white-space: pre-wrap;
    word-break: break-word;
  }

  @media (prefers-color-scheme: dark) {
    .code-box { background: rgba(255, 255, 255, 0.04); }
  }

  .prose-wrap {
    padding: 0.375rem;
    font-size: 0.75rem;
    line-height: 1.5;
  }

  .img-wrap img {
    max-width: 100%;
    max-height: 280px;
    border-radius: 4px;
  }

  .streaming-row {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.1875rem 0.5rem 0.1875rem 1.25rem;
    font-family: 'JetBrains Mono', monospace;
    font-size: 0.6875rem;
    color: #64748b;
  }

  .streaming-dot {
    width: 5px;
    height: 5px;
    border-radius: 50%;
    background: #3b82f6;
    animation: beaconPulse 0.9s infinite;
  }

  .error-strip {
    display: flex;
    align-items: center;
    gap: 0.375rem;
    padding: 0.25rem 0.375rem;
    border-radius: 4px;
    background: rgba(239, 68, 68, 0.08);
    font-size: 0.6875rem;
  }

  .error-strip__badge { font-weight: 700; color: #ef4444; }
  .error-strip__msg { color: #64748b; }

  /* Dark theme for progress + status notes */
  @media (prefers-color-scheme: dark) {
    .progress-track { background: rgba(255, 255, 255, 0.08); }
    .progress-fill,
    .progress-fill--indeterminate { background: #7fb0f0; }
    .progress-meta { color: #a3aebd; }
    .progress-msg { color: #b3bdb8; }
    .status-note--wait { color: #e0b566; }
    .status-note--declined { color: #a3aebd; }
    .node-bullet--wait { background: #e0b566; }
    .node-bullet--declined { background: #8a96a3; }
  }

  :root[data-theme='dark'] .progress-track { background: rgba(255, 255, 255, 0.08); }
  :root[data-theme='dark'] .progress-fill,
  :root[data-theme='dark'] .progress-fill--indeterminate { background: #7fb0f0; }
  :root[data-theme='dark'] .progress-meta { color: #a3aebd; }
  :root[data-theme='dark'] .progress-msg { color: #b3bdb8; }
  :root[data-theme='dark'] .status-note--wait { color: #e0b566; }
  :root[data-theme='dark'] .status-note--declined { color: #a3aebd; }
  :root[data-theme='dark'] .node-bullet--wait { background: #e0b566; }
  :root[data-theme='dark'] .node-bullet--declined { background: #8a96a3; }

  @media (prefers-color-scheme: dark) {
    .access-pill--reads { background: rgba(255, 255, 255, 0.08); color: #a3aebd; }
    .access-pill--changes { background: rgba(199, 154, 46, 0.2); color: #e0b566; }
    .access-pill--deletes { background: rgba(248, 113, 113, 0.16); color: #fca5a5; }
    .view-pill { color: #a9cbf6; background: rgba(127, 176, 240, 0.16); }
    .file-chip { background: #14161c; border-color: rgba(255, 255, 255, 0.1); color: #f3f5f4; }
    .file-chip:hover { border-color: rgba(127, 176, 240, 0.4); background: #1a1d24; }
    .file-chip__ico, .file-chip__open { color: #7fb0f0; }
    .file-chip__type { color: #a3aebd; }
    .pill-avatar { background: rgba(127, 176, 240, 0.16); color: #a9cbf6; border-color: var(--timeline-avatar-ring, #14161c); }
  }

  :root[data-theme='dark'] .access-pill--reads { background: rgba(255, 255, 255, 0.08); color: #a3aebd; }
  :root[data-theme='dark'] .access-pill--changes { background: rgba(199, 154, 46, 0.2); color: #e0b566; }
  :root[data-theme='dark'] .access-pill--deletes { background: rgba(248, 113, 113, 0.16); color: #fca5a5; }
  :root[data-theme='dark'] .view-pill { color: #a9cbf6; background: rgba(127, 176, 240, 0.16); }
  :root[data-theme='dark'] .file-chip { background: #14161c; border-color: rgba(255, 255, 255, 0.1); color: #f3f5f4; }
  :root[data-theme='dark'] .file-chip:hover { border-color: rgba(127, 176, 240, 0.4); background: #1a1d24; }
  :root[data-theme='dark'] .file-chip__ico,
  :root[data-theme='dark'] .file-chip__open { color: #7fb0f0; }
  :root[data-theme='dark'] .file-chip__type { color: #a3aebd; }
  :root[data-theme='dark'] .pill-avatar { background: rgba(127, 176, 240, 0.16); color: #a9cbf6; border-color: var(--timeline-avatar-ring, #14161c); }
</style>
