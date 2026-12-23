// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

export type ToolCallStatus = 'pending' | 'running' | 'completed' | 'error';

/**
 * Fine-grained lifecycle state of a tool call, carried by code runs
 * (`kind: "code"`, ENGG-569). It is richer than {@link ToolCallStatus}: it
 * distinguishes how a run ended (timed out, blocked, stopped, …) so the step UI
 * can show the right label. `status` keeps driving the generic MCP timeline;
 * `state` drives the code-run step.
 */
export type ToolCallState =
    | 'preparing' | 'running' | 'done' | 'app_error' | 'unreachable'
    | 'timed_out' | 'blocked' | 'needs_input' | 'stopped';

/** The app/title a tool step belongs to (code runs carry their own tool meta). */
export interface ToolDetails {
    app: { name: string; icon?: string };
    title: string;
    description?: string;
}

/** How a code run finished — `code_run.outcome`. */
export type CodeRunOutcome =
    | 'ok' | 'script_error' | 'timed_out' | 'out_of_memory' | 'limit_exceeded'
    | 'package_refused' | 'crashed' | 'unavailable' | 'invalid_input';

/** A file produced by a code run, downloadable via GET /files/{file_id}/download. */
export interface GeneratedFile {
    file_id: string;
    name: string;
    content_type: string;
    size: number;        // bytes
    updated?: boolean;   // this run replaced a file from an earlier run in the same reply
}

/** The result payload of a code run (`tool_result.code_run`). */
export interface CodeRun {
    code?: string;       // chart checks only: the script the server generated
    purpose?: string;    // one sentence for the user
    outcome: CodeRunOutcome;
    files: GeneratedFile[];
    logs: { level: 'log' | 'info' | 'warn' | 'error' | 'debug'; text: string }[];
    logs_truncated: boolean;
    result?: unknown;    // whatever the code exported
    error?: { message: string; stack?: string };
    packages: { url: string; sha256: string; bytes: number; cached: boolean }[];
    stats: {
        wall_ms: number; run_ms: number; memory_used_bytes: number;
        modules: number; module_bytes: number; timers_fired: number;
    };
    limits: {
        wall_ms: number; cpu_ms: number; memory_bytes: number;
        max_files: number; max_file_bytes: number;
    };
}

export interface ToolCall {
    tool_name: string;
    tool_id: string;
    kind: string;
    input_text?: string;
    input?: { type: string; value: Record<string, unknown> };
    status?: ToolCallStatus;
    /** Code-run lifecycle state (ENGG-569), kept from the `tool_call` event. */
    state?: ToolCallState;
    /** The tool's app/title metadata, kept from the `tool_call` event. */
    tool?: ToolDetails;
}

export interface ToolResultContent {
    type: 'text' | 'image' | 'resource';
    text?: string;
    data?: string;
    mimeType?: string;
    uri?: string;
    name?: string;
}

export interface ToolResultOutput {
    content: ToolResultContent[];
    isError: boolean;
}

export interface ToolResult {
    tool_name: string;
    tool_id: string;
    kind: string;
    status?: 'success' | 'error';
    output?: ToolResultOutput;
    duration_ms?: number;
    web_search?: WebSearch;
    /** Final code-run lifecycle state (ENGG-569), e.g. `done`, `timed_out`. */
    state?: ToolCallState;
    /** Seconds the run was allowed before it timed out (shown in the label). */
    timeout_s?: number;
    /** One-line summary with the produced file names, from `tool_result.summary`. */
    summary?: { text: string; item_count?: number; items?: string[] };
    /** The code run's full result payload (ENGG-569). */
    code_run?: CodeRun;
}

export interface MergedToolResult {
    tool_name: string;
    kind: string;
    web_search?: WebSearch;
    status: 'completed' | 'running';
}

export interface WebSearch {
    queries?: string[];
    query: string;
    results: WebSearchResult[];
}

export interface WebSearchResult {
    title: string;
    url: string;
}

export interface Artifact {
    id: string;
    title: string;
    content: string;
    content_type: 'text/html' | 'text/markdown';
    isStreaming?: boolean;
}
