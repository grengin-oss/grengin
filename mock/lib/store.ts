// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import type { components } from '../types/api.js'
import { faker } from '@faker-js/faker'
import chatListExample from '../examples/chat/list.response.json' with { type: 'json' }
import chatDetailExample from '../examples/chat/detail.response.json' with { type: 'json' }
import aiEnginesExample from '../examples/admin/ai-engines-list.response.json' with { type: 'json' }

// Types
export type Conversation = components['schemas']['Conversation']
export type Message = components['schemas']['Message']
export type User = components['schemas']['User']
export type HealthResponse = components['schemas']['HealthResponse']
export type UserFile = components['schemas']['UserFile']
export type PaginatedFiles = components['schemas']['PaginatedFiles']
export type UserSettings = components['schemas']['UserSettings']
export type AIEngineDetail = components['schemas']['AIEngineDetail']
export type AIEngineModelsResponse = components['schemas']['AIEngineModelsResponse']
export type Department = components['schemas']['Department']
export type DepartmentCreate = components['schemas']['DepartmentCreate']
export type DepartmentUpdate = components['schemas']['DepartmentUpdate']
export type DepartmentTree = components['schemas']['DepartmentTree']
export type DepartmentBudgetStatus = components['schemas']['DepartmentBudgetStatus']
export type BudgetPeriod = components['schemas']['BudgetPeriod']

export interface Project {
  id: string
  name: string
  description: string
  category: string
  visibility: 'private' | 'team'
  createdAt: string
  updatedAt: string
  chatCount: number
}

// In-memory stores
export const conversations = new Map<string, Conversation>()
export const messages = new Map<string, Message[]>()
export const files = new Map<string, UserFile>()
/** Running mock spend, so /me/budget rises as the user chats (live usage meter). */
export const usageState = { spend: 0 }
/** Persisted artifact content, served by GET /artifacts/:id (ENGG-387). */
export const artifacts = new Map<string, {
  id: string; title: string; content_type: string; content: string;
  conversation_id: string; message_id: string; file_id: string;
  created_at: string; updated_at: string;
}>()
export const aiEngines = new Map<string, AIEngineDetail>()
/**
 * Users created via POST /admin/users in a normal (non-empty) session. The user
 * list is seeded from a static fixture, so new users are kept here and merged
 * into GET /admin/users (and the per-user routes) to survive a list refresh.
 * Empty-workspace sessions persist through `workspace.users` instead.
 */
export const createdUsers: Record<string, unknown>[] = []
export const departments = new Map<string, Department>()
export const projects = new Map<string, Project>()

/**
 * The last user who signed in through an SSO provider (Google, Microsoft,
 * Keycloak). Each SSO sign-in is a brand-new workspace creator: a Super Admin
 * created before every fixture user, so the app's first-launch tour (ENGG-447)
 * treats them as the first Super Admin on a first login. Email/password login
 * clears it and signs in as the demo admin, as before.
 */
export const ssoSession: {
  creator: (User & { is_super_admin: boolean; status: string; roles: string[]; provider: string }) | null
} = {
  creator: null,
}

/**
 * Empty-workspace mode. A Microsoft (azure) SSO sign-in starts a brand-new,
 * empty workspace: no chats, projects, files, departments, keys, teammates,
 * analytics or audit history (see lib/emptyWorkspace.ts). Anything added during
 * that session — a key, a user, a chat — sticks until the next sign-in.
 * Any other sign-in brings the sample data back.
 */
export const workspace: { empty: boolean; users: Record<string, unknown>[]; roleIds: string[] } = {
  empty: false,
  users: [],
  /** Custom roles created in the empty workspace. */
  roleIds: [],
}

export let userSettings: UserSettings = {
  models: {
    tool_models: {
      default: {
        model_name: 'claude-sonnet-4-5',
        provider: 'anthropic',
      },
      web_search: {
        model_name: 'gpt-4o-mini-search-preview',
        provider: 'openai',
      },
    },
  },
  language: 'en',
}

export const setUserSettings = (settings: UserSettings) => {
  userSettings = settings
}

// Seed data
/**
 * A showcase conversation whose assistant turn produces one artifact of each
 * render kind, for exercising the artifact panel locally (code in several
 * languages, a titleless code artifact that must auto-detect, a live HTML page,
 * and a Mermaid diagram). Open it at `/?chatId=<SHOWCASE_CHAT_ID>`.
 */
export const SHOWCASE_CHAT_ID = 'a1b2c3d4-0000-4000-8000-000000000abc'

function seedArtifactShowcase() {
  const convId = SHOWCASE_CHAT_ID
  const userMsgId = 'a1b2c3d4-0000-4000-8000-0000000000u1'
  const asstMsgId = 'a1b2c3d4-0000-4000-8000-0000000000a1'
  const now = new Date().toISOString()

  const defs: Array<{ title: string; content_type: string; content: string }> = [
    {
      title: 'ProductRepository.java',
      content_type: 'application/javascript',
      content:
        'import java.util.Map;\nimport java.util.Optional;\nimport java.util.concurrent.ConcurrentHashMap;\n\npublic class ProductRepository {\n    private final Map<Long, Product> store = new ConcurrentHashMap<>();\n\n    public Product save(Product product) {\n        if (product == null) throw new IllegalArgumentException("null");\n        store.put(product.getId(), product);\n        return product;\n    }\n\n    public Optional<Product> findById(Long id) {\n        return Optional.ofNullable(store.get(id));\n    }\n}\n',
    },
    {
      // No file extension in the title -> must auto-detect (Python).
      title: 'CSV Column Row Counter',
      content_type: 'application/javascript',
      content:
        '#!/usr/bin/env python3\nimport csv, sys\n\ndef count_rows(path):\n    with open(path, newline="") as f:\n        return sum(1 for _ in csv.reader(f))\n\nif __name__ == "__main__":\n    print(f"rows: {count_rows(sys.argv[1])}")\n',
    },
    {
      title: 'result.ts',
      content_type: 'application/javascript',
      content:
        'export type Result<T, E> =\n  | { ok: true; value: T }\n  | { ok: false; error: E };\n\nexport const ok = <T>(value: T): Result<T, never> => ({ ok: true, value });\nexport const err = <E>(error: E): Result<never, E> => ({ ok: false, error });\n',
    },
    {
      title: 'card-grid.css',
      content_type: 'application/javascript',
      content:
        ':root { --gap: 16px; }\n.grid {\n  display: grid;\n  grid-template-columns: repeat(auto-fill, minmax(220px, 1fr));\n  gap: var(--gap);\n}\n@media (prefers-color-scheme: dark) {\n  .card { background: #161b22; color: #e6edf3; }\n}\n',
    },
    {
      title: 'landing.html',
      content_type: 'text/html',
      content:
        '<!doctype html><html><head><meta charset="utf-8"><style>body{font-family:system-ui;margin:0;display:grid;place-items:center;height:100vh;background:#4079c5;color:#fff}h1{font-size:40px}</style></head><body><div><h1>Grengin</h1><p>Rendered HTML artifact (live page).</p></div></body></html>',
    },
    {
      title: 'Login Flow Diagram',
      content_type: 'text/markdown',
      content:
        '# User Login Flow\n\n```mermaid\nflowchart TD\n    A([Start]) --> B[Enter credentials]\n    B --> C{Valid?}\n    C -->|Yes| D[Dashboard]\n    C -->|No| E[Error]\n    E --> B\n```\n',
    },
  ]

  const metas = defs.map((d, i) => {
    const id = `a1b2c3d4-0000-4000-8000-00000000art${i}`
    const fileId = `a1b2c3d4-0000-4000-8000-0000000fil${i}`
    artifacts.set(id, {
      id, title: d.title, content_type: d.content_type, content: d.content,
      conversation_id: convId, message_id: asstMsgId, file_id: fileId,
      created_at: now, updated_at: now,
    })
    return { id, file_id: fileId, title: d.title, content_type: d.content_type }
  })

  conversations.set(convId, {
    id: convId, title: 'Artifact Showcase', archived: false,
    created_at: now, updated_at: now,
  } as Conversation)

  messages.set(convId, [
    {
      id: userMsgId, conversation_id: convId, role: 'user', model: 'claude-opus-4-8',
      parts: { text: 'Show me one artifact of each kind.', files: [] },
      created_at: now, updated_at: now,
      usage: { input_tokens: 0, output_tokens: 0 },
    } as Message,
    {
      id: asstMsgId, conversation_id: convId, role: 'assistant', model: 'claude-opus-4-8',
      parts: { text: 'Here is one artifact of each supported kind — code (Java, Python, TypeScript, CSS), a live HTML page, and a Mermaid diagram.', files: [], artifacts: metas } as any,
      created_at: now, updated_at: now,
      usage: { input_tokens: 40, output_tokens: 120 },
    } as Message,
  ])
}

/**
 * A showcase conversation that exercises the code-interpreter run steps and
 * inline chart (ENGG-569): a successful run that builds a Word file, a failed
 * run the model then fixes (both shown, same file written twice → one download),
 * a chart-check step and the inline Flint chart it validates. Open it at
 * `/?chatId=<CODE_RUN_CHAT_ID>`.
 */
export const CODE_RUN_CHAT_ID = 'a1b2c3d4-0000-4000-8000-00000000c0de'

function seedCodeInterpreterShowcase() {
  const convId = CODE_RUN_CHAT_ID
  const userMsgId = 'a1b2c3d4-0000-4000-8000-0000000c0de01'
  const asstMsgId = 'a1b2c3d4-0000-4000-8000-0000000c0de0a'
  const docFileId = 'a1b2c3d4-0000-4000-8000-0000000c0def1'
  const chartArtId = 'a1b2c3d4-0000-4000-8000-0000000c0dea1'
  const chartFileId = 'a1b2c3d4-0000-4000-8000-0000000c0def2'
  const now = new Date().toISOString()

  // The Word file both runs produce — same file_id, so the first run shows
  // "updated in a later step" and only the second offers the download.
  files.set(docFileId, {
    id: docFileId, name: 'report.docx', size: 9454,
    type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    url: `/files/${docFileId}`, download_url: `/files/${docFileId}/download`,
    created_at: now, updated_at: now,
  } as UserFile)

  const limits = {
    wall_ms: 60000, cpu_ms: 30000, memory_bytes: 268435456,
    max_files: 10, max_file_bytes: 20971520,
  }
  const stats = {
    wall_ms: 219, run_ms: 210, memory_used_bytes: 2498977,
    modules: 1, module_bytes: 318782, timers_fired: 0,
  }
  const docFile = {
    file_id: docFileId, name: 'report.docx', size: 9454,
    content_type: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  }

  const goodCode =
    'import { Document, Packer, Paragraph } from "npm:docx@9.16.2";\n' +
    'const doc = new Document({ sections: [{ children: [new Paragraph("Quarterly report")] }] });\n' +
    'const blob = await Packer.toBlob(doc);\n' +
    'await Grengin.writeFile("report.docx", blob);\n' +
    'console.log("built");\n' +
    'export default { pages: 1 };\n'

  const chartJson = JSON.stringify({
    chart_spec: {
      title: 'Revenue by quarter',
      mark: 'bar',
      encoding: {
        x: { field: 'quarter', type: 'nominal' },
        y: { field: 'revenue', type: 'quantitative' },
      },
    },
    data: {
      values: [
        { quarter: 'Q1', revenue: 120 },
        { quarter: 'Q2', revenue: 180 },
        { quarter: 'Q3', revenue: 150 },
        { quarter: 'Q4', revenue: 220 },
      ],
    },
  }, null, 2)

  artifacts.set(chartArtId, {
    id: chartArtId, title: 'Revenue by quarter',
    content_type: 'application/vnd.grengin.flint-chart+json', content: chartJson,
    conversation_id: convId, message_id: asstMsgId, file_id: chartFileId,
    created_at: now, updated_at: now,
  })

  const toolCall = (id: string, input: Record<string, unknown>, title = 'Run code', name = 'run_js') => ({
    tool_name: name, tool_id: id, kind: 'code', state: 'preparing',
    input: { type: 'json', value: input },
    tool: { app: { name: 'Grengin' }, title, description: '', read_only: true },
  })

  const toolCalls = [
    toolCall('call_1', { code: goodCode.replace('const doc', 'const docx').replace('new Document', 'nope'), purpose: 'Build the quarterly report as a Word file' }),
    toolCall('call_2', { code: goodCode, purpose: 'Build the quarterly report as a Word file' }),
    toolCall('call_3', { chart: JSON.parse(chartJson) }, 'Check chart', 'validate_flint_chart'),
  ]

  const toolResults = [
    {
      tool_name: 'run_js', tool_id: 'call_1', kind: 'code', status: 'error',
      state: 'app_error', duration_ms: 44,
      summary: { text: 'The code failed' },
      code_run: {
        purpose: 'Build the quarterly report as a Word file', outcome: 'script_error',
        error: { message: 'nope is not defined', stack: '    at <anonymous> (grengin:main:2:1)\n' },
        files: [], logs: [], logs_truncated: false, packages: [], stats, limits,
      },
    },
    {
      tool_name: 'run_js', tool_id: 'call_2', kind: 'code', status: 'success',
      state: 'done', duration_ms: 221,
      summary: { text: 'Created report.docx', item_count: 1, items: ['report.docx'] },
      code_run: {
        purpose: 'Build the quarterly report as a Word file', outcome: 'ok',
        files: [docFile], logs: [{ level: 'log', text: 'built' }], logs_truncated: false,
        result: { pages: 1 },
        packages: [{ url: 'https://cdn.jsdelivr.net/npm/docx@9.16.2/+esm', sha256: '05548e75c4e8aa', bytes: 318782, cached: true }],
        stats, limits,
      },
    },
    {
      tool_name: 'validate_flint_chart', tool_id: 'call_3', kind: 'code', status: 'success',
      state: 'done', duration_ms: 12,
      summary: { text: 'Chart is valid' },
      code_run: {
        outcome: 'ok', files: [], logs: [], logs_truncated: false,
        result: { valid: true, errors: [], warnings: [] },
        packages: [], stats, limits,
      },
    },
  ]

  conversations.set(convId, {
    id: convId, title: 'Code Interpreter Showcase', archived: false,
    created_at: now, updated_at: now,
  } as Conversation)

  messages.set(convId, [
    {
      id: userMsgId, conversation_id: convId, role: 'user', model: 'claude-opus-4-8',
      parts: { text: 'Build the quarterly report as a Word file and chart the revenue.', files: [] },
      created_at: now, updated_at: now,
      usage: { input_tokens: 0, output_tokens: 0 },
    } as Message,
    {
      id: asstMsgId, conversation_id: convId, role: 'assistant', model: 'claude-opus-4-8',
      parts: {
        text: 'I built the report and charted the revenue. The first attempt failed, so I fixed it and re-ran.',
        files: [], artifacts: [{ id: chartArtId, file_id: chartFileId, title: 'Revenue by quarter', content_type: 'application/vnd.grengin.flint-chart+json' }],
      } as any,
      tool_calls: toolCalls, tool_results: toolResults,
      created_at: now, updated_at: now,
      usage: { input_tokens: 60, output_tokens: 200 },
    } as any,
  ])
}

// A conversation whose last reply was still generating when it loaded, so the
// webapp reconnects to GET /chat/stream/{id}/events (0.9.14). `replay_text` is
// the full reply the events endpoint streams; `parts.text` is the partial so
// far. Re-seeded by resetStore so it can be demoed again.
const RESUME_CHAT_ID = 'a1b2c3d4-0000-4000-8000-0000000res00'
const RESUME_ASSISTANT_ID = 'a1b2c3d4-0000-4000-8000-0000000res0a'
function seedResumeShowcase() {
  const now = new Date().toISOString()
  const userId = 'a1b2c3d4-0000-4000-8000-0000000res0u'
  const replayText =
    'Reconnecting lets a reply keep streaming across a page refresh. When the ' +
    'conversation loads and its last assistant message is still generating, the ' +
    'app opens GET /chat/stream/{message_id}/events, which replays the reply from ' +
    'the start. Each event carries a 1-based id, so a dropped connection resumes ' +
    'with Last-Event-ID. If there is nothing to replay the endpoint returns 404 ' +
    'and the app falls back to polling the conversation until it finishes.'

  conversations.set(RESUME_CHAT_ID, {
    id: RESUME_CHAT_ID,
    title: 'Resumed reply (0.9.14)',
    archived: false,
    created_at: now,
    updated_at: now,
  } as Conversation)

  messages.set(RESUME_CHAT_ID, [
    {
      id: userId, conversation_id: RESUME_CHAT_ID, role: 'user', model: 'claude-sonnet-4-5',
      parts: { text: 'Explain how reconnecting to a streaming reply works.', files: [] },
      created_at: now, updated_at: now, usage: { input_tokens: 10, output_tokens: 0 },
    } as Message,
    {
      id: RESUME_ASSISTANT_ID, conversation_id: RESUME_CHAT_ID, role: 'assistant', model: 'claude-sonnet-4-5',
      parts: { text: 'Reconnecting lets a reply keep streaming', files: [] },
      created_at: now, updated_at: now, usage: { input_tokens: 10, output_tokens: 40 },
      generating: true,
      replay_text: replayText,
    } as unknown as Message,
  ])
}

export const seedData = () => {
  // Seed conversations
  chatListExample.conversations.forEach((conv) => {
    conversations.set(conv.id, conv as Conversation)
  })
  messages.set(chatDetailExample.id, chatDetailExample.messages as Message[])
  chatListExample.conversations.forEach((conv) => {
    if (!messages.has(conv.id)) {
      messages.set(conv.id, [])
    }
  })

  // Seed a larger backlog so the sidebar's paginated list (20 per page, load
  // more on scroll) can be exercised end-to-end in the dev preview (ENGG-543).
  // Timestamps are spread across ~13 days so the Today / Yesterday / This Week /
  // Earlier buckets all get populated.
  const backlogBases = [
    'Product roadmap sync',
    'Bug triage notes',
    'API design review',
    'Onboarding flow copy',
    'Pricing page experiment',
    'Customer feedback digest',
    'Release checklist',
    'Incident postmortem',
    'Data pipeline refactor',
    'Design system audit',
    'Hiring loop debrief',
    'Quarterly OKR planning',
    'Support macro cleanup',
    'Performance budget review',
    'Security review follow-ups',
  ]
  const backlogNow = Date.now()
  Array.from({ length: 45 }).forEach((_, i) => {
    const id = `seeded-conv-${String(i + 1).padStart(3, '0')}`
    if (conversations.has(id)) return
    const ts = new Date(backlogNow - i * 7 * 3_600_000).toISOString()
    conversations.set(id, {
      id,
      title: `${backlogBases[i % backlogBases.length]} ${Math.floor(i / backlogBases.length) + 1}`,
      archived: false,
      pinned: false,
      archived_at: null,
      created_at: ts,
      updated_at: ts,
    } as Conversation)
    if (!messages.has(id)) {
      messages.set(id, [])
    }
  })

  seedArtifactShowcase()
  seedResumeShowcase()
  seedCodeInterpreterShowcase()

  // Seed file data
  const file1Id = faker.string.uuid()
  const file2Id = faker.string.uuid()

  files.set(file1Id, {
    id: file1Id,
    name: 'business-plan.pdf',
    size: 524288,
    type: 'application/pdf',
    description: 'Q1 2024 Business Plan',
    url: `/files/${file1Id}`,
    download_url: `/files/${file1Id}/download`,
    created_at: '2024-01-15T10:30:00Z',
    updated_at: '2024-01-15T10:30:00Z',
    user_id: 'auth0|507f1f77bcf86cd799439011',
    status: 'uploaded',
  })

  files.set(file2Id, {
    id: file2Id,
    name: 'logo.png',
    size: 102400,
    type: 'image/png',
    description: null,
    url: `/files/${file2Id}`,
    download_url: `/files/${file2Id}/download`,
    created_at: '2024-01-14T15:20:00Z',
    updated_at: '2024-01-14T15:20:00Z',
    user_id: 'auth0|507f1f77bcf86cd799439011',
    status: 'uploaded',
  })

  // Seed AI engine data from examples
  if (aiEnginesExample && Array.isArray(aiEnginesExample)) {
    aiEnginesExample.forEach((engine) => {
      aiEngines.set(engine.engine_key, engine as AIEngineDetail)
    })
  }

  // Seed department data (v1.2 hierarchical departments)
  const now = new Date().toISOString()
  const engineeringDept: Department = {
    id: 'd0010000-0000-0000-0000-000000000001',
    name: 'Engineering',
    description: 'Product engineering and development team',
    parent_id: null,
    path: '/engineering',
    depth: 0,
    admin_ids: ['550e8400-e29b-41d4-a716-446655440001'],
    member_count: 1,
    total_member_count: 3,
    child_count: 2,
    budget_allocated: 50000,
    budget_distributed: 20000,
    budget_available: 30000,
    budget_used: 15000,
    budget_period: 'monthly',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: now,
  }

  const marketingDept: Department = {
    id: 'd0020000-0000-0000-0000-000000000002',
    name: 'Marketing',
    description: 'Marketing and communications team',
    parent_id: null,
    path: '/marketing',
    depth: 0,
    admin_ids: [],
    member_count: 1,
    total_member_count: 1,
    child_count: 0,
    budget_allocated: 25000,
    budget_distributed: 0,
    budget_available: 25000,
    budget_used: 8000,
    budget_period: 'monthly',
    created_at: '2024-01-01T00:00:00Z',
    updated_at: now,
  }

  const frontendDept: Department = {
    id: 'd0030000-0000-0000-0000-000000000003',
    name: 'Frontend',
    description: 'Frontend development team',
    parent_id: 'd0010000-0000-0000-0000-000000000001',
    path: '/engineering/frontend',
    depth: 1,
    admin_ids: [],
    member_count: 1,
    total_member_count: 1,
    child_count: 0,
    budget_allocated: 10000,
    budget_distributed: 0,
    budget_available: 10000,
    budget_used: 5000,
    budget_period: 'monthly',
    created_at: '2024-01-05T00:00:00Z',
    updated_at: now,
  }

  const backendDept: Department = {
    id: 'd0040000-0000-0000-0000-000000000004',
    name: 'Backend',
    description: 'Backend and infrastructure team',
    parent_id: 'd0010000-0000-0000-0000-000000000001',
    path: '/engineering/backend',
    depth: 1,
    admin_ids: [],
    member_count: 1,
    total_member_count: 1,
    child_count: 0,
    budget_allocated: 10000,
    budget_distributed: 0,
    budget_available: 10000,
    budget_used: 7000,
    budget_period: 'monthly',
    created_at: '2024-01-05T00:00:00Z',
    updated_at: now,
  }

  departments.set(engineeringDept.id, engineeringDept)
  departments.set(marketingDept.id, marketingDept)
  departments.set(frontendDept.id, frontendDept)
  departments.set(backendDept.id, backendDept)

  // Seed projects
  const seedProjects: Project[] = [
    {
      id: 'proj_a1b2c3d4e5f6',
      name: 'Q3 Product Research',
      description: 'Research and analysis for Q3 product roadmap',
      category: 'research',
      visibility: 'team',
      createdAt: '2024-06-01T09:00:00Z',
      updatedAt: '2024-06-18T14:30:00Z',
      chatCount: 12,
    },
    {
      id: 'proj_g7h8i9j0k1l2',
      name: 'API Migration Plan',
      description: 'Planning the migration from v1 to v2 API',
      category: 'planning',
      visibility: 'team',
      createdAt: '2024-05-15T10:00:00Z',
      updatedAt: '2024-06-15T11:45:00Z',
      chatCount: 8,
    },
    {
      id: 'proj_m3n4o5p6q7r8',
      name: 'Frontend Refactor',
      description: 'Svelte 5 migration and component library updates',
      category: 'code',
      visibility: 'private',
      createdAt: '2024-06-10T08:00:00Z',
      updatedAt: '2024-06-17T16:20:00Z',
      chatCount: 5,
    },
    {
      id: 'proj_s9t0u1v2w3x4',
      name: 'Onboarding Flow Design',
      description: 'Designing the new user onboarding experience',
      category: 'design',
      visibility: 'team',
      createdAt: '2024-06-05T13:00:00Z',
      updatedAt: '2024-06-14T09:15:00Z',
      chatCount: 3,
    },
    {
      id: 'proj_y5z6a7b8c9d0',
      name: 'Meeting Notes - Sprint Reviews',
      description: 'Collection of sprint review meeting summaries',
      category: 'meetings',
      visibility: 'private',
      createdAt: '2024-04-01T10:00:00Z',
      updatedAt: '2024-06-12T17:00:00Z',
      chatCount: 20,
    },
  ]

  seedProjects.forEach((p) => projects.set(p.id, p))
}

/** Drop every in-memory record and seed the sample data again. */
export const resetStores = () => {
  conversations.clear()
  messages.clear()
  files.clear()
  aiEngines.clear()
  departments.clear()
  projects.clear()
  seedData()
}

/**
 * A fresh workspace: nothing but the engine registry, and no engine holds a
 * key yet.
 */
export const emptyStores = () => {
  resetStores()
  conversations.clear()
  messages.clear()
  files.clear()
  departments.clear()
  projects.clear()
  for (const [key, engine] of aiEngines) {
    aiEngines.set(key, {
      ...engine,
      is_enabled: false,
      is_default: false,
      api_key_configured: false,
      api_key_status: 'not_configured',
      api_key_preview: null,
      api_key_last_validated_at: null,
      whitelisted_models: [],
      default_model: null,
    } as AIEngineDetail)
  }
}
