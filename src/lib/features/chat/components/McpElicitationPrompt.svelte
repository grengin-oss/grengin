<!--
SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
SPDX-License-Identifier: Apache-2.0
-->

<!--
  Elicitation prompt (design "Prompts" screen, Template 2 & 3): a tool paused to
  ask the user for structured input. A "form" prompt renders controls from the
  server's JSON schema — text, email/url, number, checkbox, choice, date — and
  posts the answer (Send = accept, Don't share = decline, Cancel step = cancel).
  A "url" prompt shows a connect card linking to the server's own page. Password
  and key fields are never rendered. After an answer, a one-line record remains.
-->
<script lang="ts">
  import type { McpElicitationRequest } from "../../../types/chat";
  import { safeHttpsUrl } from "../toolPromptUrl";
  import type { ElicitationDecision } from "../../../api/chatApi";
  import { ApiError } from "../../../api/client";

  interface Props {
    elicitation: McpElicitationRequest;
    position?: { index: number; total: number };
    onResponse: (
      toolId: string,
      promptId: string,
      decision: ElicitationDecision,
      content?: Record<string, unknown>,
    ) => Promise<void>;
  }

  let { elicitation, position, onResponse }: Props = $props();

  const answered = $derived(elicitation.status !== "pending");
  const safeUrl = $derived(safeHttpsUrl(elicitation.url));
  let sending = $state(false);
  let error = $state("");

  const appInitial = $derived(
    (elicitation.server_name || "?").trim().charAt(0).toUpperCase() || "?",
  );

  type FieldType =
    | "text"
    | "email"
    | "url"
    | "number"
    | "integer"
    | "boolean"
    | "date"
    | "date-time"
    | "enum";

  interface Field {
    key: string;
    title: string;
    description?: string;
    type: FieldType;
    required: boolean;
    options?: string[];
    min?: number;
    max?: number;
  }

  // Never render a control that collects a secret, whatever the schema says.
  const SECRET = /pass(word|phrase)?|secret|token|api[_-]?key|credential|\bpin\b/i;

  function fieldType(prop: Record<string, unknown>, key: string): FieldType {
    const fmt = String(prop.format ?? "").toLowerCase();
    const t = String(prop.type ?? "").toLowerCase();
    if (Array.isArray(prop.enum)) return "enum";
    if (t === "boolean") return "boolean";
    if (t === "integer") return "integer";
    if (t === "number") return "number";
    if (fmt === "email") return "email";
    if (fmt === "uri" || fmt === "url") return "url";
    if (fmt === "date-time") return "date-time";
    if (fmt === "date" || /(^|_)date($|_)/i.test(key))
      return "date";
    return "text";
  }

  const fields = $derived.by<Field[]>(() => {
    const schema = elicitation.requested_schema;
    if (!schema || typeof schema !== "object") return [];
    const props = (schema as Record<string, unknown>).properties as
      | Record<string, Record<string, unknown>>
      | undefined;
    if (!props) return [];
    const required = new Set(
      (Array.isArray((schema as Record<string, unknown>).required)
        ? ((schema as Record<string, unknown>).required as unknown[])
        : []
      ).map(String),
    );
    const out: Field[] = [];
    for (const [key, prop] of Object.entries(props)) {
      const fmt = String(prop.format ?? "").toLowerCase();
      if (SECRET.test(key) || fmt === "password") continue;
      out.push({
        key,
        title: String(prop.title ?? humanize(key)),
        description: prop.description ? String(prop.description) : undefined,
        type: fieldType(prop, key),
        required: required.has(key),
        options: Array.isArray(prop.enum) ? prop.enum.map(String) : undefined,
        min: typeof prop.minimum === "number" ? prop.minimum : undefined,
        max: typeof prop.maximum === "number" ? prop.maximum : undefined,
      });
    }
    return out;
  });

  function humanize(key: string): string {
    return key
      .replace(/([a-z0-9])([A-Z])/g, "$1 $2")
      .replace(/[_-]+/g, " ")
      .replace(/\b\w/g, (c) => c.toUpperCase())
      .trim();
  }

  // The parent keys the component by prompt ID. Stream updates can recreate
  // the props, but must not reset values typed into the same prompt.
  let values = $state<Record<string, unknown>>({});

  function setValue(key: string, v: unknown) {
    values = { ...values, [key]: v };
  }

  function submit(e: SubmitEvent) {
    e.preventDefault();
    if (answered || sending) return;
    const content: Record<string, unknown> = Object.create(null);
    for (const f of fields) {
      const raw = Object.hasOwn(values, f.key) ? values[f.key] : undefined;
      if (f.type === "boolean") {
        content[f.key] = Boolean(raw);
        continue;
      }
      if (raw == null || (typeof raw === "string" && !raw.trim())) {
        if (f.required) {
          error = `Enter a value for ${f.title}.`;
          return;
        }
        continue;
      }
      if (f.type === "date-time") {
        const instant = new Date(String(raw));
        if (!Number.isFinite(instant.getTime())) {
          error = `Enter a valid date and time for ${f.title}.`;
          return;
        }
        content[f.key] = instant.toISOString();
      } else {
        content[f.key] = f.type === "number" || f.type === "integer" ? Number(raw) : raw;
      }
    }
    if (!(e.currentTarget as HTMLFormElement).checkValidity()) {
      error = "Check the highlighted fields and try again.";
      (e.currentTarget as HTMLFormElement).reportValidity();
      return;
    }
    void answer("accept", content);
  }

  async function answer(decision: ElicitationDecision, content?: Record<string, unknown>) {
    if (answered || sending) return;
    sending = true;
    error = "";
    try {
      await onResponse(elicitation.tool_id, elicitation.prompt_id, decision, content);
    } catch (failure) {
      error = failure instanceof ApiError && failure.status === 422
        ? "The answer does not match the requested fields. Check your values and try again."
        : "Could not send your response. Try again if this prompt is still active.";
    } finally {
      sending = false;
    }
  }

  const recordLabel = $derived(
    elicitation.status === "accept"
      ? elicitation.mode === "url" ? "Link opened" : "You answered"
      : elicitation.status === "decline"
        ? "Not shared"
        : elicitation.status === "cancel"
          ? "Not run — you cancelled"
          : "This prompt is no longer active.",
  );
</script>

{#if answered}
  <div
    class="elc-record"
    class:elc-record--off={elicitation.status !== "accept"}
  >
    {#if elicitation.status === "accept"}
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M8 12.5l2.5 2.5L16 9.5"></path></svg>
    {:else}
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" aria-hidden="true"><circle cx="12" cy="12" r="9"></circle><path d="M5.6 5.6l12.8 12.8"></path></svg>
    {/if}
    <span class="elc-record__title">{elicitation.server_name} input</span>
    <span class="elc-record__note">{recordLabel}</span>
  </div>
{:else if elicitation.mode === "url"}
  <!-- Template 3 · a link to complete the step on the server's own page. -->
  <section class="elc-signin" aria-label="Connect to continue">
    <span class="elc__avatar" aria-hidden="true">{appInitial}</span>
    <div class="elc-signin__body">
      <p class="elc__q">Continue in {elicitation.server_name}</p>
      <p class="elc__sub">{elicitation.message || "Open the link to finish this step."}</p>
      {#if safeUrl}
        <p class="elc__sub" style:overflow-wrap="anywhere">{safeUrl}</p>
      {/if}
    </div>
    {#if error}<p role="alert">{error}</p>{/if}
    <div class="elc-signin__actions">
      <button type="button" class="elc__btn" disabled={sending} onclick={() => answer("decline")}>Not now</button>
      {#if safeUrl && !sending}<a
        class="elc__btn elc__btn--primary"
        href={safeUrl}
        target="_blank"
        rel="noopener noreferrer"
        onclick={() => answer("accept")}
      >
        Open {elicitation.server_name}
      </a>{:else if !safeUrl}<span role="status">The connector did not provide a safe HTTPS link.</span>{/if}
    </div>
  </section>
{:else}
  <form class="elc" novalidate onsubmit={submit}>
    <header class="elc__head">
      <span class="elc__avatar" aria-hidden="true">{appInitial}</span>
      <div class="elc__ask">
        <p class="elc__q">{elicitation.server_name} needs a few details</p>
        {#if elicitation.message}
          <p class="elc__sub">{elicitation.message}</p>
        {/if}
      </div>
      {#if position && position.total > 1}
        <span class="elc__count">{position.index} of {position.total}</span>
      {/if}
    </header>

    {#each fields as field (field.key)}
      <div class="elc-field">
        {#if field.type === "boolean"}
          <label class="elc-field__check">
            <input
              type="checkbox"
              checked={Boolean(values[field.key])}
              onchange={(e) => setValue(field.key, e.currentTarget.checked)}
            />
            <span>{field.title}{field.required ? " *" : ""}</span>
          </label>
        {:else}
          <label class="elc-field__label" for={`elc-${elicitation.prompt_id}-${field.key}`}>
            {field.title}{#if field.required}<span class="elc-req"> *</span>{:else}<span class="elc-opt"> (optional)</span>{/if}
          </label>
          {#if field.type === "enum" && field.options}
            {#if field.options.length <= 4}
              <div class="elc-choice">
                {#each field.options as opt (opt)}
                  <button
                    type="button"
                    class="elc-choice__btn"
                    class:elc-choice__btn--on={values[field.key] === opt}
                    onclick={() => setValue(field.key, opt)}
                  >{opt}</button>
                {/each}
              </div>
            {:else}
              <select
                id={`elc-${elicitation.prompt_id}-${field.key}`}
                class="elc-input"
                value={String(values[field.key] ?? "")}
                required={field.required}
                onchange={(e) => setValue(field.key, e.currentTarget.value)}
              >
                <option value="" disabled>Choose…</option>
                {#each field.options as opt (opt)}
                  <option value={opt}>{opt}</option>
                {/each}
              </select>
            {/if}
          {:else}
            <input
              id={`elc-${elicitation.prompt_id}-${field.key}`}
              class="elc-input"
              type={field.type === "number" || field.type === "integer"
                ? "number"
                : field.type === "email"
                  ? "email"
                  : field.type === "url"
                    ? "url"
                    : field.type === "date"
                      ? "date"
                      : field.type === "date-time"
                        ? "datetime-local"
                        : "text"}
              min={field.min}
              max={field.max}
              step={field.type === "integer" ? "1" : undefined}
              required={field.required}
              value={String(values[field.key] ?? "")}
              oninput={(e) => setValue(field.key, e.currentTarget.value)}
            />
          {/if}
          {#if field.description}
            <span class="elc-field__hint">{field.description}</span>
          {/if}
        {/if}
      </div>
    {/each}

    {#if error}<p role="alert">{error}</p>{/if}
    <footer class="elc__actions">
      <button type="button" class="elc__link" disabled={sending} onclick={() => answer("cancel")}>Cancel step</button>
      <button type="button" class="elc__btn" disabled={sending} onclick={() => answer("decline")}>Don't share</button>
      <button type="submit" class="elc__btn elc__btn--primary" disabled={sending}>{sending ? "Sending…" : "Send"}</button>
    </footer>
  </form>
{/if}

<style>
  .elc,
  .elc-signin {
    border: 1px solid #eed7a6;
    background: #fffbf3;
    border-radius: 12px;
    padding: 18px;
    display: flex;
    flex-direction: column;
    gap: 14px;
    font-family: "Inter", system-ui, -apple-system, sans-serif;
    color: #16241f;
    max-width: 640px;
    box-shadow: 0 8px 32px rgba(15, 23, 42, 0.06);
  }

  .elc-signin {
    flex-direction: row;
    align-items: center;
  }

  .elc__head {
    display: flex;
    gap: 12px;
    align-items: flex-start;
  }

  .elc__avatar {
    width: 28px;
    height: 28px;
    flex-shrink: 0;
    border-radius: 7px;
    background: #eff4fc;
    color: #2d5fa4;
    font-size: 12px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
  }

  .elc__ask,
  .elc-signin__body {
    flex: 1;
    min-width: 0;
  }

  .elc__q {
    margin: 0;
    font-size: 15px;
    font-weight: 600;
  }

  .elc__sub {
    margin: 4px 0 0;
    font-size: 13px;
    line-height: 1.5;
    color: #4c5c56;
  }

  .elc__count {
    font-size: 12px;
    color: #475467;
    white-space: nowrap;
  }

  .elc-field {
    display: flex;
    flex-direction: column;
    gap: 6px;
  }

  .elc-field__label {
    font-size: 13px;
    font-weight: 500;
  }

  .elc-req {
    color: #b45309;
  }

  .elc-opt {
    font-weight: 400;
    color: #64748b;
  }

  .elc-input {
    height: 44px;
    box-sizing: border-box;
    padding: 0 12px;
    border: 1px solid #d1d5db;
    border-radius: 10px;
    background: #ffffff;
    font-size: 14px;
    color: #16241f;
    font-family: inherit;
  }

  .elc-input:focus {
    outline: 2px solid #2d5fa4;
    outline-offset: -1px;
    border-color: #2d5fa4;
  }

  .elc-field__hint {
    font-size: 12px;
    color: #64748b;
  }

  .elc-field__check {
    display: flex;
    align-items: center;
    gap: 10px;
    min-height: 40px;
    font-size: 14px;
    cursor: pointer;
  }

  .elc-field__check input {
    width: 18px;
    height: 18px;
  }

  .elc-choice {
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
  }

  .elc-choice__btn {
    min-height: 40px;
    padding: 0 14px;
    border-radius: 10px;
    border: 1px solid #d1d5db;
    background: #ffffff;
    font-size: 14px;
    color: #1c2938;
    cursor: pointer;
  }

  .elc-choice__btn--on {
    border-color: #2d5fa4;
    background: #eff4fc;
    color: #2d5fa4;
    font-weight: 600;
  }

  .elc__actions,
  .elc-signin__actions {
    display: flex;
    align-items: center;
    gap: 8px;
    flex-wrap: wrap;
  }

  .elc-signin__actions {
    flex-shrink: 0;
  }

  .elc__link {
    margin-right: auto;
    min-height: 40px;
    padding: 0 4px;
    border: 0;
    background: none;
    font-size: 14px;
    font-weight: 500;
    color: #475467;
    cursor: pointer;
  }

  .elc__btn {
    min-height: 44px;
    padding: 0 16px;
    border-radius: 10px;
    border: 1px solid #e2e8f0;
    background: #ffffff;
    font-size: 14px;
    font-weight: 500;
    color: #1c2938;
    cursor: pointer;
    text-decoration: none;
    display: inline-flex;
    align-items: center;
  }

  .elc__btn:hover {
    background: #f6f8fb;
  }

  .elc__btn--primary {
    border: 0;
    background: #2d5fa4;
    color: #ffffff;
    font-weight: 600;
    padding: 0 18px;
  }

  .elc__btn--primary:hover {
    background: #254f8a;
  }

  .elc-record {
    display: flex;
    align-items: center;
    gap: 8px;
    padding: 8px 12px;
    border: 1px solid #e2e8f0;
    border-radius: 10px;
    background: #ffffff;
    font-size: 13px;
    color: #15803d;
    max-width: 640px;
  }

  .elc-record--off {
    color: #64748b;
  }

  .elc-record__title {
    font-weight: 500;
    color: #1c2938;
  }

  .elc-record__note {
    margin-left: auto;
    color: #475467;
  }

  /* ─── Dark theme ─── */
  @media (prefers-color-scheme: dark) {
    .elc,
    .elc-signin {
      border-color: rgba(224, 181, 102, 0.35);
      background: #1a1912;
      color: #f3f5f4;
    }
    .elc__avatar {
      background: rgba(127, 176, 240, 0.16);
      color: #a9cbf6;
    }
    .elc__sub {
      color: #b3bdb8;
    }
    .elc__count {
      color: #a3aebd;
    }
    .elc-input,
    .elc-choice__btn {
      background: #0d0f13;
      border-color: rgba(255, 255, 255, 0.14);
      color: #f3f5f4;
    }
    .elc-choice__btn--on {
      border-color: #7fb0f0;
      background: rgba(127, 176, 240, 0.16);
      color: #a9cbf6;
    }
    .elc-opt,
    .elc-field__hint {
      color: #a3aebd;
    }
    .elc__link {
      color: #a3aebd;
    }
    .elc__btn {
      border-color: rgba(255, 255, 255, 0.14);
      background: transparent;
      color: #f3f5f4;
    }
    .elc__btn:hover {
      background: rgba(255, 255, 255, 0.06);
    }
    .elc__btn--primary {
      background: #4a7dd4;
    }
    .elc__btn--primary:hover {
      background: #3f6ec0;
    }
    .elc-record {
      border-color: rgba(255, 255, 255, 0.1);
      background: #14161c;
      color: #6ee7a4;
    }
    .elc-record--off {
      color: #a3aebd;
    }
    .elc-record__title {
      color: #f3f5f4;
    }
    .elc-record__note {
      color: #a3aebd;
    }
  }

  :root[data-theme="dark"] .elc,
  :root[data-theme="dark"] .elc-signin {
    border-color: rgba(224, 181, 102, 0.35);
    background: #1a1912;
    color: #f3f5f4;
  }
  :root[data-theme="dark"] .elc__avatar {
    background: rgba(127, 176, 240, 0.16);
    color: #a9cbf6;
  }
  :root[data-theme="dark"] .elc__sub {
    color: #b3bdb8;
  }
  :root[data-theme="dark"] .elc__count {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .elc-input,
  :root[data-theme="dark"] .elc-choice__btn {
    background: #0d0f13;
    border-color: rgba(255, 255, 255, 0.14);
    color: #f3f5f4;
  }
  :root[data-theme="dark"] .elc-choice__btn--on {
    border-color: #7fb0f0;
    background: rgba(127, 176, 240, 0.16);
    color: #a9cbf6;
  }
  :root[data-theme="dark"] .elc-opt,
  :root[data-theme="dark"] .elc-field__hint {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .elc__link {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .elc__btn {
    border-color: rgba(255, 255, 255, 0.14);
    background: transparent;
    color: #f3f5f4;
  }
  :root[data-theme="dark"] .elc__btn:hover {
    background: rgba(255, 255, 255, 0.06);
  }
  :root[data-theme="dark"] .elc__btn--primary {
    background: #4a7dd4;
  }
  :root[data-theme="dark"] .elc-record {
    border-color: rgba(255, 255, 255, 0.1);
    background: #14161c;
    color: #6ee7a4;
  }
  :root[data-theme="dark"] .elc-record--off {
    color: #a3aebd;
  }
  :root[data-theme="dark"] .elc-record__title {
    color: #f3f5f4;
  }
  :root[data-theme="dark"] .elc-record__note {
    color: #a3aebd;
  }
</style>
