// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { Router } from 'express'
import { faker } from '@faker-js/faker'
import { requireAuth } from '../lib/middleware.js'
import { conversations, messages, files, usageState, artifacts, type Conversation, type Message, type UserFile } from '../lib/store.js'

const router = Router()

// Track message count per conversation for mock numbering
const messageCounters = new Map<string, number>()

function getMessageNumber(conversationId: string): number {
  const count = (messageCounters.get(conversationId) || 0) + 1
  messageCounters.set(conversationId, count)
  return count
}

// ── Message versions (ENGG-459) ──────────────────────────────────────────────
// A compact mock of the backend's edit/regenerate versioning. A "version group"
// holds the (user, assistant) pairs that editing or regenerating a turn created,
// which one is currently shown, and where the pair sits in the shown list. The
// branch endpoint finds a group from any of its user-message ids.
interface VersionGroup {
  ids: string[] // user message id per version, in creation order
  current: number // index currently shown
  pairs: Map<string, { user: Message; assistant: Message }>
  baseIndex: number // position of the pair within the shown message list
}
// conversationId -> (user message id -> its group)
const userIdToGroup = new Map<string, Map<string, VersionGroup>>()

function groupForUser(convId: string, userId: string): VersionGroup | undefined {
  return userIdToGroup.get(convId)?.get(userId)
}

function registerVersion(convId: string, userId: string, group: VersionGroup) {
  let m = userIdToGroup.get(convId)
  if (!m) {
    m = new Map()
    userIdToGroup.set(convId, m)
  }
  m.set(userId, group)
}

// The `versions` block the API attaches to a user message that has siblings.
function versionsFor(convId: string, userId: string) {
  const g = groupForUser(convId, userId)
  if (!g || g.ids.length <= 1) return undefined
  // `current` is 1-based, matching the real backend (ENGG-459).
  return { current: g.current + 1, total: g.ids.length, message_ids: [...g.ids] }
}

// Build the GET/branch conversation payload. Shared so a version switch returns
// exactly the shape a fresh load would, now including per-message `versions`.
function buildConversationResponse(conversation: Conversation, conversationMessages: Message[]) {
  return {
    archived: conversation.archived || false,
    archivedAt: conversation.archived_at || null,
    createdAt: conversation.created_at,
    id: conversation.id,
    lastMessageAt: conversation.updated_at || conversation.created_at,
    messages: conversationMessages.map(msg => ({
      cost: msg.usage?.input_tokens ? 0.001 : 0.1,
      created_at: msg.created_at,
      id: msg.id,
      model: msg.model || 'claude-sonnet-4-5',
      model_params: msg.model_params || null,
      parts: {
        files: msg.parts?.files || [],
        text: msg.parts?.text || '',
        // Server-declared artifact metadata the panel fetches by id (ENGG-387).
        artifacts: (msg.parts as any)?.artifacts || [],
      },
      request_id: msg.request_id || null,
      role: msg.role,
      tool_calls: msg.tool_calls || [],
      tools_results: msg.tool_results || [],
      updated_at: msg.updated_at,
      usage: msg.usage || { inputTokens: 100, outputTokens: 50, totalTokens: 150 },
      // Version metadata drives the `< 1 / 2 >` switcher (ENGG-459).
      versions: versionsFor(conversation.id, msg.id) || null,
      // Why the turn stopped early; drives the "response was interrupted" banner.
      stop_reason: (msg as any).stop_reason || null,
      // Still streaming when the conversation was loaded (0.9.14): the webapp
      // reconnects to GET /chat/stream/{id}/events, falling back to polling.
      generating: (msg as any).generating === true,
    })),
    model: 'claude-sonnet-4-5',
    title: conversation.title,
    totalCost: conversationMessages.reduce((sum, msg) => sum + (msg.usage?.input_tokens ? 0.001 : 0.1), 0),
    totalTokens: conversationMessages.reduce((sum, msg) => sum + ((msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0)), 0),
    // Spec-shaped (snake_case) totals, matching the real backend's ConversationDetail.
    total_cost: conversationMessages.reduce((sum, msg) => sum + (msg.usage?.input_tokens ? 0.001 : 0.1), 0),
    total_tokens: conversationMessages.reduce((sum, msg) => sum + ((msg.usage?.input_tokens || 0) + (msg.usage?.output_tokens || 0)), 0),
    updatedAt: conversation.updated_at,
  }
}

// Stream an assistant answer over SSE, honouring a mid-flight cancel. Returns the
// text actually sent (the full text, or the prefix streamed before a cancel).
async function streamAssistantAnswer(res: any, assistantMsgId: string, responseText: string): Promise<{ cancelled: boolean; sent: string }> {
  let sent = ''
  const isCancelled = () => cancelledStreams.has(assistantMsgId)
  for (const chunk of responseText.split(' ')) {
    if (isCancelled()) break
    sent += chunk + ' '
    res.write(`event: delta\ndata: ${JSON.stringify({ text: chunk + ' ' })}\n\n`)
    await new Promise(resolve => setTimeout(resolve, 22))
  }
  const cancelled = isCancelled()
  if (cancelled) cancelledStreams.delete(assistantMsgId)
  return { cancelled, sent }
}

// MCP Servers
router.get('/mcp-servers', requireAuth, (_req, res) => {
  res.json({
    servers: [
      {
        id: 'srv-001',
        name: 'Web Search',
        description: 'Search the web for real-time information, news, and references.',
        icon: '',
        connected: true,
        transport_type: 'stdio',
        tools: [
          { name: 'web_search', description: 'Search the internet for up-to-date information' },
          { name: 'fetch_url', description: 'Fetch and extract content from a specific URL' },
        ],
        integration: {
          suggested_prompts: [
            'Search the web for the latest AI research news.',
            'Find the official documentation for Svelte 5 runes.',
            'Summarize the top headlines about renewable energy today.',
          ],
        },
      },
      {
        id: 'srv-002',
        name: 'Code Interpreter',
        description: 'Execute Python code, analyze data, and generate visualizations.',
        icon: '',
        connected: true,
        transport_type: 'stdio',
        tools: [
          { name: 'execute_python', description: 'Run Python code in a sandboxed environment' },
          { name: 'install_package', description: 'Install a Python package from PyPI' },
          { name: 'plot_chart', description: 'Generate charts and data visualizations' },
        ],
        integration: {
          suggested_prompts: [
            'Plot a bar chart of monthly revenue from this data.',
            'Clean and summarize the CSV I just uploaded.',
            'Run a quick statistical analysis on these numbers.',
          ],
        },
      },
      {
        id: 'srv-003',
        name: 'File Manager',
        description: 'Read, parse, and analyze uploaded documents including PDFs, spreadsheets, and images.',
        icon: '',
        connected: true,
        transport_type: 'sse',
        tools: [
          { name: 'read_document', description: 'Extract text content from PDF, DOCX, or TXT files' },
          { name: 'parse_spreadsheet', description: 'Parse Excel or CSV files into structured data' },
          { name: 'analyze_image', description: 'Describe and analyze image content using vision' },
        ],
      },
      {
        id: 'srv-004',
        name: 'Database Connector',
        description: 'Query and interact with connected databases.',
        icon: '',
        connected: false,
        transport_type: 'stdio',
        tools: [
          { name: 'run_query', description: 'Execute a read-only SQL query' },
          { name: 'describe_table', description: 'Get schema information for a database table' },
        ],
      },
      {
        id: 'srv-005',
        name: 'Slack Integration',
        description: 'Send messages, read channels, and interact with Slack workspaces.',
        icon: '',
        connected: true,
        transport_type: 'sse',
        tools: [
          { name: 'send_message', description: 'Send a message to a Slack channel or user' },
          { name: 'list_channels', description: 'List available Slack channels' },
          { name: 'read_channel', description: 'Read recent messages from a channel' },
          { name: 'search_messages', description: 'Search Slack messages by keyword' },
        ],
      },
      {
        id: 'srv-006',
        name: 'GitHub',
        description: 'Interact with GitHub repositories, issues, and pull requests.',
        icon: '',
        connected: false,
        transport_type: 'stdio',
        tools: [
          { name: 'search_repos', description: 'Search for GitHub repositories' },
          { name: 'list_issues', description: 'List issues in a repository' },
          { name: 'create_issue', description: 'Create a new issue in a repository' },
          { name: 'read_file', description: 'Read a file from a GitHub repository' },
        ],
        integration: {
          suggested_prompts: [
            'List the open issues in my main repository.',
            'Summarize the most recent pull requests.',
            'Create an issue to track the login bug.',
          ],
        },
      },
    ],
  })
})

router.get('/chat', requireAuth, (req, res) => {
  // Mirror the real backend: support `offset`, `limit` and `search`, and return
  // the paginated `{ conversations, total }` shape the sidebar pages through
  // (ENGG-543). `total` is the count across all pages so the client knows when
  // to stop requesting more.
  const search = (req.query.search as string | undefined)?.trim().toLowerCase()
  const offsetRaw = Number.parseInt(req.query.offset as string, 10)
  const limitRaw = Number.parseInt(req.query.limit as string, 10)
  const offset = Number.isFinite(offsetRaw) && offsetRaw > 0 ? offsetRaw : 0
  const limit = Number.isFinite(limitRaw) && limitRaw > 0 ? limitRaw : undefined

  let all = Array.from(conversations.values())
  if (search) {
    all = all.filter((c) => (c.title || '').toLowerCase().includes(search))
  }

  // Sort by updated_at descending (most recent first)
  all.sort((a, b) => {
    const aTime = new Date(a.updated_at || a.created_at).getTime()
    const bTime = new Date(b.updated_at || b.created_at).getTime()
    return bTime - aTime
  })

  const total = all.length
  const page = limit === undefined ? all.slice(offset) : all.slice(offset, offset + limit)
  res.json({ conversations: page, total })
})

// Search conversations (must come before /:chatId route)
router.get('/chat/search', requireAuth, (req, res) => {
  const search = req.query.search as string

  let allConversations = Array.from(conversations.values())

  if (search) {
    allConversations = allConversations.filter(chat =>
      chat.title.toLowerCase().includes(search.toLowerCase()),
    )
  }

  // Sort by updated_at descending (most recent first)
  allConversations.sort((a, b) => {
    const aTime = new Date(a.updated_at || a.created_at).getTime()
    const bTime = new Date(b.updated_at || b.created_at).getTime()
    return bTime - aTime
  })

  res.json(allConversations)
})

// Reconnect to a reply that is still generating (grengin-api 0.9.14). Replays
// the reply from the start as SSE with `id:` lines so a dropped client can
// resume via Last-Event-ID / ?after=. 404 when there is nothing to reconnect to.
router.get('/chat/stream/:messageId/events', requireAuth, (req, res) => {
  const messageId = req.params.messageId

  // Locate a still-generating assistant message by id.
  let found: { conversationId: string; msg: any } | undefined
  for (const [conversationId, list] of messages) {
    const msg = list.find((m) => m.id === messageId)
    if (msg) {
      found = { conversationId, msg }
      break
    }
  }
  if (!found || (found.msg as any).generating !== true) {
    return res.status(404).json({ detail: 'No in-progress reply to reconnect to' })
  }

  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')

  const fullText: string = (found.msg as any).replay_text || found.msg.parts?.text || ''
  const after = Number(req.query.after ?? req.headers['last-event-id'] ?? 0) || 0

  // Build the event list (1-based ids): message_start, deltas, done.
  const events: Array<{ event: string; data: unknown }> = [
    { event: 'message_start', data: { message_id: messageId, user_message_id: null } },
  ]
  const words = fullText.split(/(\s+)/).filter((w) => w.length > 0)
  for (const w of words) events.push({ event: 'delta', data: { text: w } })
  events.push({
    event: 'done',
    data: { conversation_id: found.conversationId, assistant_message_id: messageId, usage: { total_tokens: Math.max(1, Math.round(fullText.length / 4)) } },
  })

  let i = 0
  const timer = setInterval(() => {
    // Resume support: skip events already delivered (id <= after).
    while (i < events.length) {
      const id = i + 1
      const e = events[i]
      i++
      if (id <= after) continue
      res.write(`id: ${id}\n`)
      res.write(`event: ${e.event}\n`)
      res.write(`data: ${JSON.stringify(e.data)}\n\n`)
      if (e.event === 'done') {
        // The reply is now complete: persist it and clear the generating flag so
        // a reload shows the finished message.
        clearInterval(timer)
        ;(found!.msg as any).generating = false
        found!.msg.parts = { ...found!.msg.parts, text: fullText }
        res.end()
      }
      return
    }
    clearInterval(timer)
    res.end()
  }, 25)

  req.on('close', () => clearInterval(timer))
})

router.get('/chat/:chatId', requireAuth, (req, res) => {
  const conversation = conversations.get(req.params.chatId)
  if (!conversation) {
    return res.status(404).json({ detail: 'Conversation not found' })
  }

  const conversationMessages = messages.get(req.params.chatId) || []
  res.json(buildConversationResponse(conversation, conversationMessages))
})

router.put('/chat/:chatId', requireAuth, (req, res) => {
  const conversation = conversations.get(req.params.chatId)
  if (!conversation) {
    return res.status(404).json({ detail: 'Conversation not found' })
  }
  const updated: Conversation = {
    ...conversation,
    ...req.body,
    updated_at: new Date().toISOString(),
  }
  conversations.set(req.params.chatId, updated)
  res.json(updated)
})

router.delete('/chat/:chatId', requireAuth, (req, res) => {
  if (!conversations.has(req.params.chatId)) {
    return res.status(404).json({ detail: 'Conversation not found' })
  }
  conversations.delete(req.params.chatId)
  messages.delete(req.params.chatId)
  res.status(204).send()
})

// Assistant message ids a client asked to stop. The streaming handler polls
// this between chunks, then emits `cancelled` + `done` like the real backend.
const cancelledStreams = new Set<string>()

router.post('/chat/stream/:messageId/cancel', requireAuth, (req, res) => {
  cancelledStreams.add(req.params.messageId)
  res.status(202).send()
})

// ── Interactive MCP prompts (approval / elicitation) ─────────────────────────
// The real backend pauses a tool call that needs the user's approval or input
// and resumes it when the client POSTs a decision. We mirror that here: the demo
// stream parks a resolver keyed by message+prompt, and these POST routes wake it
// with the user's answer so the demo can continue (run, decline, …).
const pendingPrompts = new Map<string, (answer: any) => void>()
const promptKey = (messageId: string, promptId: string) => `${messageId}:${promptId}`

function waitForPrompt(messageId: string, promptId: string, timeoutMs = 180000): Promise<any> {
  return new Promise((resolve) => {
    const key = promptKey(messageId, promptId)
    const timer = setTimeout(() => {
      pendingPrompts.delete(key)
      resolve(null)
    }, timeoutMs)
    pendingPrompts.set(key, (answer) => {
      clearTimeout(timer)
      pendingPrompts.delete(key)
      resolve(answer)
    })
  })
}

// Write-step approval: body { tool_id, prompt_id, decision: allow_once | allow_always | deny }.
router.post('/chat/stream/:messageId/tool-decision', requireAuth, (req, res) => {
  const { prompt_id, decision } = req.body || {}
  const resolver = pendingPrompts.get(promptKey(req.params.messageId, prompt_id))
  if (!resolver) return res.status(404).json({ error: 'Prompt is no longer waiting.' })
  resolver({ decision })
  res.status(202).json({ accepted: true })
})

// Elicitation answer: body { tool_id, prompt_id, decision: accept | decline | cancel, content? }.
router.post('/chat/stream/:messageId/elicitation', requireAuth, (req, res) => {
  const { prompt_id, decision, content } = req.body || {}
  const resolver = pendingPrompts.get(promptKey(req.params.messageId, prompt_id))
  if (!resolver) return res.status(404).json({ error: 'Prompt is no longer waiting.' })
  resolver({ decision, content })
  res.status(202).json({ accepted: true })
})

// The frontend posts to /chat/stream for a brand-new conversation and to
// /chat/stream/:conversationId to continue an existing one (see sendMessage in
// src/lib/api/chatApi.ts). Both land on the same handler; the path id wins over
// the body's conversation_id when present.
router.post(['/chat/stream', '/chat/stream/:conversationId'], requireAuth, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')

  const { messages: reqMessages, conversation_id, model_name, provider } = req.body
  const pathConversationId = req.params.conversationId

  if (!reqMessages || !Array.isArray(reqMessages) || reqMessages.length === 0) {
    return res.status(400).json({ detail: 'messages array is required' })
  }

  const lastMessage = reqMessages[reqMessages.length - 1]
  const userMessageContent = lastMessage.content
  const conversationId = pathConversationId || conversation_id || faker.string.uuid()
  const isNewConversation = !conversations.has(conversationId)

  // Create conversation if it doesn't exist
  if (isNewConversation) {
    const title = generateTitle(userMessageContent)
    const newConversation: Conversation = {
      id: conversationId,
      title: title,
      archived: false,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
    }
    conversations.set(conversationId, newConversation)
    messages.set(conversationId, [])
    messageCounters.set(conversationId, 0)
  }

  // Get message number for this conversation
  const userMsgNum = getMessageNumber(conversationId)
  const assistantMsgNum = getMessageNumber(conversationId)

  // Store user message
  const userMsgId = faker.string.uuid()
  const userMsg: Message = {
    id: userMsgId,
    conversation_id: conversationId,
    role: 'user',
    parts: { text: userMessageContent },
    created_at: new Date().toISOString(),
  }
  const conversationMessages = messages.get(conversationId) || []
  conversationMessages.push(userMsg)

  // ── Image generation flow ─────────────────────────────────────────────
  // Detect image models by key convention (mock heuristic; the real backend
  // types them as `image_generator` in the registry).
  const isImageModel = /image/i.test(model_name || '')
  if (isImageModel) {
    await handleImageGeneration({
      res,
      conversationId,
      isNewConversation,
      prompt: userMessageContent,
      modelName: model_name || 'gpt-image-2',
      conversationMessages,
    })
    return
  }

  // Generate a contextual mock response based on user input
  const responseText = getMockResponse(userMessageContent.toLowerCase(), assistantMsgNum)

  // Store assistant message
  const assistantMsgId = faker.string.uuid()
  const assistantMsg: Message = {
    id: assistantMsgId,
    conversation_id: conversationId,
    role: 'assistant',
    model: model_name || 'gpt-5.1',
    parts: { text: responseText },
    created_at: new Date().toISOString(),
    usage: {
      input_tokens: Math.floor(userMessageContent.length / 4),
      output_tokens: Math.floor(responseText.length / 4),
    }
  }
  conversationMessages.push(assistantMsg)
  messages.set(conversationId, conversationMessages)

  // Update conversation timestamp
  const conversation = conversations.get(conversationId)
  if (conversation) {
    conversation.updated_at = new Date().toISOString()
    conversations.set(conversationId, conversation)
  }

  // Send conversation event if it's a new conversation
  if (isNewConversation) {
    res.write(`event: conversation\ndata: ${JSON.stringify({ id: conversationId })}\n\n`)
  }

  // Send message_start event. `user_message_id` lets the client swap the
  // temporary id it assigned the sent message for the server's, so it can be
  // edited straight away (ENGG-459).
  res.write(`event: message_start\ndata: ${JSON.stringify({ message_id: assistantMsgId, user_message_id: userMsgId })}\n\n`)

  // ── Provider-error demo ───────────────────────────────────────────────
  // Type a keyword to reproduce an upstream model-provider failure exactly as
  // the real backend emits it. Lets the FE's generic provider-error messaging
  // be tested.
  {
    const emitProviderError = (provider: string, code: string) => {
      const message = `provider plugin request failed (${code})`
      // Mirror the real backend: stable description_key, the failure code inside
      // params.message, provider in params, and external_code null.
      res.write(`event: ai_error\ndata: ${JSON.stringify({
        detail: {
          type: 'rich', code: 4006,
          description: `Error from ${provider}: ${message}`,
          solution: 'Verify the selected model is available and your API key is valid.',
          description_key: 'error.llm.stream_provider_error.description',
          solution_key: 'error.llm.stream_provider_error.solution',
          params: { app: 'grengin', message, provider },
          external_code: null,
        },
      })}\n\n`)
      res.end()
    }
    const lower = userMessageContent.toLowerCase()
    if (lower.includes('providerpayment')) return emitProviderError('openrouter', 'payment_required')
    if (lower.includes('providerhttp')) return emitProviderError('openai', 'http_status')
    if (lower.includes('providerratelimit')) return emitProviderError('openai', 'rate_limit')
  }

  // ── Tool-calling demo (ENGG-531) ──────────────────────────────────────
  // Stream a realistic tools turn so the whole tool-calling UI can be exercised
  // without a real MCP backend. Keywords:
  //   "tools demo"      — a read/write showcase: access pills (Reads/Changes),
  //                       a live progress bar, and every result view
  //                       (table, record, text, file).
  //   "approval demo"   — a destructive write that pauses for your approval
  //                       (Deletes data) and resumes on your decision.
  //   "form demo"       — an elicitation prompt whose form is built from a
  //                       schema; resumes once you send / decline it.
  const emitCall = (tc: Record<string, unknown>) =>
    res.write(`event: tool_call\ndata: ${JSON.stringify({ tool_call: tc })}\n\n`)
  const emitStatus = (toolId: string, state: string) =>
    res.write(`event: tool_status\ndata: ${JSON.stringify({ tool_status: { tool_id: toolId, state } })}\n\n`)
  const emitResult = (tr: Record<string, unknown>) =>
    res.write(`event: tool_result\ndata: ${JSON.stringify({ tool_result: tr })}\n\n`)
  const emitProgress = (toolId: string, p: { progress: number; total?: number; message?: string }) =>
    res.write(`event: mcp_tool_progress\ndata: ${JSON.stringify({ tool_id: toolId, ...p })}\n\n`)
  const emitResolved = (promptId: string, decision: string) =>
    res.write(`event: mcp_prompt_resolved\ndata: ${JSON.stringify({ prompt_id: promptId, decision })}\n\n`)
  const wait = (ms: number) => new Promise(resolve => setTimeout(resolve, ms))

  // ── Read / write showcase ────────────────────────────────────────────
  if (/tools?\s*demo/i.test(userMessageContent)) {
    const demoTools: any[] = [
      {
        tool_name: 'mcp__jira__searchJiraIssuesUsingJql',
        tool: { app: { name: 'Jira' }, title: 'Search issues', read_only: true },
        input: { jql: 'project = ENGG AND status = "To Do"', maxResults: 5 },
        view: 'table',
        output: JSON.stringify([
          { key: 'ENGG-531', summary: 'Improve tool-calling UI', status: 'To Do', assignee: 'Manoj Kumar' },
          { key: 'ENGG-528', summary: 'Connector overview polish', status: 'To Do', assignee: 'Anurag Singh' },
          { key: 'ENGG-524', summary: 'Streaming retry logic', status: 'In Progress', assignee: 'Manoj Kumar' },
        ]),
        duration_ms: 820,
      },
      {
        tool_name: 'mcp__postgres__run_query',
        tool: { app: { name: 'Postgres' }, title: 'Run query', read_only: true },
        input: { sql: 'SELECT id, email, plan FROM customers ORDER BY created_at DESC' },
        view: 'table',
        // A long read that reports progress — exercises the live progress bar.
        progress: [
          { progress: 60, total: 240, message: 'Scanning rows…' },
          { progress: 150, total: 240, message: 'Scanning rows…' },
          { progress: 240, total: 240, message: 'Done' },
        ],
        output: JSON.stringify([
          { id: 'C-2041', email: 'dana@acme.test', plan: 'Enterprise' },
          { id: 'C-2039', email: 'lee@globex.test', plan: 'Team' },
          { id: 'C-2036', email: 'sam@initech.test', plan: 'Team' },
        ]),
        duration_ms: 1480,
      },
      {
        tool_name: 'mcp__confluence__getConfluencePage',
        tool: { app: { name: 'Confluence' }, title: 'Get page', read_only: true },
        input: { pageId: '884736', expand: 'body.storage' },
        view: 'record',
        output: JSON.stringify({
          id: '884736',
          title: 'Tool Calling UX Spec',
          version: 7,
          author: 'Anurag Singh',
          updated: '2026-11-17T09:30:00Z',
          url: 'https://grengin.atlassian.net/wiki/spaces/ENGG/pages/884736',
        }),
        duration_ms: 540,
      },
      {
        tool_name: 'mcp__github__get_pull_request',
        tool: { app: { name: 'GitHub' }, title: 'Get pull request', read_only: true },
        input: { owner: 'grengin', repo: 'webapp', pull_number: 106 },
        view: 'text',
        output:
          '## PR #106 — Hide latency metric\n\n**State:** merged\n**Files changed:** 4\n**Additions:** +38 / **Deletions:** −72\n\nRemoved the latency column from analytics and simplified the trend chart.',
        duration_ms: 610,
      },
      {
        tool_name: 'mcp__drive__export_file',
        tool: { app: { name: 'Drive' }, title: 'Export file', read_only: true },
        input: { fileId: '1a2b3c', format: 'pdf' },
        view: 'file',
        // A file result (resource content) → the File view.
        resource: { uri: 'https://drive.example.com/f/1a2b3c.pdf', name: 'Q2-review.pdf', mimeType: 'application/pdf' },
        duration_ms: 500,
      },
      {
        tool_name: 'mcp__slack__post_message',
        tool: { app: { name: 'Slack' }, title: 'Post message', read_only: false },
        input: { channel: '#engineering', text: 'Deploying ENGG-531 UI changes to staging.' },
        output: 'channel_not_found: the bot is not a member of #engineering',
        duration_ms: 300,
        isError: true,
      },
    ]

    for (const t of demoTools) {
      if (cancelledStreams.has(assistantMsgId)) break
      const toolId = faker.string.uuid()
      emitCall({ tool_name: t.tool_name, tool_id: toolId, kind: 'mcp', input_text: '', status: 'pending', tool: t.tool })
      await wait(450)
      emitCall({ tool_name: t.tool_name, tool_id: toolId, kind: 'mcp', input: { type: 'json', value: t.input }, status: 'running', tool: t.tool })
      if (Array.isArray(t.progress)) {
        for (const p of t.progress) {
          if (cancelledStreams.has(assistantMsgId)) break
          await wait(550)
          emitProgress(toolId, p)
        }
      }
      await wait(600)
      const content = t.resource
        ? [{ type: 'resource', uri: t.resource.uri, name: t.resource.name, mimeType: t.resource.mimeType }]
        : [{ type: 'text', text: t.output }]
      emitResult({
        tool_name: t.tool_name,
        tool_id: toolId,
        kind: 'mcp',
        status: t.isError ? 'error' : 'success',
        output: { content, isError: !!t.isError },
        duration_ms: t.duration_ms,
        view: t.view,
      })
      await wait(250)
    }
  }

  // ── Approval flow (pauses for the user's decision) ────────────────────
  if (/approval\s*demo/i.test(userMessageContent)) {
    const toolId = faker.string.uuid()
    const tool = { app: { name: 'GitHub' }, title: 'Delete branch', read_only: false, destructive: true }
    const args = { owner: 'grengin', repo: 'webapp', branch: 'feat/old-experiment' }
    emitCall({ tool_name: 'mcp__github__delete_branch', tool_id: toolId, kind: 'mcp', input: { type: 'json', value: args }, status: 'running', tool })
    emitStatus(toolId, 'needs_approval')
    const promptId = faker.string.uuid()
    res.write(`event: mcp_approval_required\ndata: ${JSON.stringify({
      tool_id: toolId,
      prompt_id: promptId,
      server_id: 'srv-006',
      server_name: 'GitHub',
      action: 'delete branch feat/old-experiment',
      access: 'Deletes data',
      arguments: args,
    })}\n\n`)

    const answer = await waitForPrompt(assistantMsgId, promptId)
    if (answer) emitResolved(promptId, answer.decision)
    if (!answer || answer.decision === 'deny') {
      emitStatus(toolId, 'declined')
    } else {
      emitStatus(toolId, 'running')
      await wait(600)
      emitResult({
        tool_name: 'mcp__github__delete_branch',
        tool_id: toolId,
        kind: 'mcp',
        status: 'success',
        output: { content: [{ type: 'text', text: JSON.stringify({ deleted: true, branch: 'feat/old-experiment' }) }], isError: false },
        duration_ms: 430,
        view: 'record',
      })
    }
    await wait(200)
  }

  // ── Elicitation flow (pauses for a form answer) ───────────────────────
  if (/(form|elicit\w*)\s*demo/i.test(userMessageContent)) {
    const toolId = faker.string.uuid()
    const tool = { app: { name: 'Stripe' }, title: 'Issue refund', read_only: false }
    emitCall({ tool_name: 'mcp__stripe__create_refund', tool_id: toolId, kind: 'mcp', input: { type: 'json', value: { charge: 'ch_3Q1a' } }, status: 'running', tool })
    emitStatus(toolId, 'needs_input')
    const promptId = faker.string.uuid()
    res.write(`event: mcp_elicitation_required\ndata: ${JSON.stringify({
      tool_id: toolId,
      prompt_id: promptId,
      server_id: 'srv-007',
      server_name: 'Stripe',
      mode: 'form',
      message: 'A few details are needed to issue this refund.',
      requested_schema: {
        type: 'object',
        required: ['amount', 'reason'],
        properties: {
          amount: { type: 'number', title: 'Refund amount (USD)', minimum: 1, maximum: 500, description: 'Up to the original charge.' },
          reason: { type: 'string', title: 'Reason', enum: ['Duplicate', 'Fraudulent', 'Requested by customer'] },
          email: { type: 'string', format: 'email', title: 'Notify email' },
          notify: { type: 'boolean', title: 'Email the customer' },
        },
      },
    })}\n\n`)

    const answer = await waitForPrompt(assistantMsgId, promptId)
    if (answer) emitResolved(promptId, answer.decision)
    if (!answer || answer.decision !== 'accept') {
      emitStatus(toolId, answer?.decision === 'cancel' ? 'stopped' : 'declined')
    } else {
      emitStatus(toolId, 'running')
      await wait(600)
      emitResult({
        tool_name: 'mcp__stripe__create_refund',
        tool_id: toolId,
        kind: 'mcp',
        status: 'success',
        output: { content: [{ type: 'text', text: JSON.stringify({ refund: 're_1A2b', status: 'succeeded', ...answer.content }) }], isError: false },
        duration_ms: 510,
        view: 'record',
      })
    }
    await wait(200)
  }

  let sentText = ''
  const isCancelled = () => cancelledStreams.has(assistantMsgId)
  const writeDelta = (text: string) => {
    sentText += text
    res.write(`event: delta\ndata: ${JSON.stringify({ text })}\n\n`)
  }

  // Send delta events. A fenced html/markdown block is streamed as a real
  // artifact — artifact_start → artifact_delta* → artifact_end → artifact_saved —
  // so the preview panel opens and renders it live as it streams (ENGG-543),
  // while the surrounding prose streams as ordinary text deltas. The persisted
  // artifact is registered so the card survives reload and download works.
  const artifactMetas: Array<{ id: string; file_id: string; title: string; content_type: string }> = []
  const hasCodeBlock = responseText.includes('```html') || responseText.includes('```markdown') || responseText.includes('```md')
  if (hasCodeBlock) {
    const parts = responseText.split(/(```(?:html|markdown|md)\s*\n[\s\S]*?```)/)
    stream: for (const part of parts) {
      const fence = part.match(/^```(html|markdown|md)\s*\n([\s\S]*?)```$/)
      if (fence) {
        const isMarkdown = fence[1] !== 'html'
        const body = fence[2].replace(/\n$/, '')
        const content_type = isMarkdown ? 'text/markdown' : 'text/html'
        const titleMatch = isMarkdown ? body.match(/^#\s+(.+)$/m) : body.match(/<title>([^<]+)<\/title>/i)
        const title = titleMatch?.[1]?.trim() || (isMarkdown ? 'Document' : 'HTML Artifact')
        const id = faker.string.uuid()
        const file_id = faker.string.uuid()

        res.write(`event: artifact_start\ndata: ${JSON.stringify({ id, title, content_type })}\n\n`)
        await new Promise(resolve => setTimeout(resolve, 60))

        for (const line of body.split('\n')) {
          if (isCancelled()) break stream
          res.write(`event: artifact_delta\ndata: ${JSON.stringify({ id, chunk: line + '\n' })}\n\n`)
          await new Promise(resolve => setTimeout(resolve, 20))
        }

        res.write(`event: artifact_end\ndata: ${JSON.stringify({ id })}\n\n`)
        const nowTs = new Date().toISOString()
        artifacts.set(id, {
          id, title, content_type, content: body,
          conversation_id: conversationId, message_id: assistantMsgId, file_id,
          created_at: nowTs, updated_at: nowTs,
        })
        res.write(`event: artifact_saved\ndata: ${JSON.stringify({ id, file_id, title, content_type })}\n\n`)
        artifactMetas.push({ id, file_id, title, content_type })
      } else if (part) {
        for (const word of part.split(' ')) {
          if (isCancelled()) break stream
          writeDelta(word + ' ')
          await new Promise(resolve => setTimeout(resolve, 25))
        }
      }
    }
  } else {
    const chunks = responseText.split(' ')
    for (const chunk of chunks) {
      if (isCancelled()) break
      writeDelta(chunk + ' ')
      await new Promise(resolve => setTimeout(resolve, 30))
    }
  }

  // Persist the artifact metadata on the message so the card is restored on
  // reload; the panel fetches the content by id from the artifacts store.
  if (artifactMetas.length > 0 && !isCancelled()) {
    assistantMsg.parts = { text: sentText.trim(), artifacts: artifactMetas } as any
  }

  if (isCancelled()) {
    cancelledStreams.delete(assistantMsgId)
    assistantMsg.parts = { text: sentText }
    ;(assistantMsg as any).stop_reason = 'user_cancelled'
    res.write(`event: cancelled\ndata: ${JSON.stringify({ message_id: assistantMsgId })}\n\n`)
    res.write(`event: response_stopped\ndata: ${JSON.stringify({ message_id: assistantMsgId, stop_reason: 'user_cancelled' })}\n\n`)
  }

  // Send done event
  {
    // Mock per-turn usage: derived from the streamed text length so the live
    // meter has something to add, and bump the running budget spend.
    const turnTokens = Math.max(1, Math.round(sentText.length / 4))
    const turnCost = Math.round(turnTokens * 0.000002 * 10000) / 10000
    usageState.spend = Math.round((usageState.spend + turnCost + 2) * 100) / 100
    res.write(`event: done\ndata: ${JSON.stringify({
      conversation_id: conversationId,
      user_message_id: userMsgId,
      assistant_message_id: assistantMsgId,
      cost: turnCost,
      usage: { total_tokens: turnTokens },
    })}\n\n`)
  }

  res.end()
})

// Edit a user message (or regenerate an answer) and stream a fresh reply,
// branching a new version of the turn (ENGG-459). The client PATCHes the user
// message id; regenerate re-sends the same text, edit sends new text. Both land
// here and create a new (user, assistant) version pair.
router.patch('/chat/:chatId/message/:messageId/stream', requireAuth, async (req, res) => {
  res.setHeader('Content-Type', 'text/event-stream')
  res.setHeader('Cache-Control', 'no-cache')
  res.setHeader('Connection', 'keep-alive')
  res.setHeader('X-Accel-Buffering', 'no')

  const { chatId, messageId } = req.params
  const conversation = conversations.get(chatId)
  const list = messages.get(chatId)
  if (!conversation || !list) {
    return res.status(404).json({ detail: 'Conversation not found' })
  }

  const idx = list.findIndex(m => m.id === messageId && m.role === 'user')
  if (idx < 0) {
    // The real API 404s when the id is not an editable user message.
    return res.status(404).json({ detail: 'Message not found or not editable' })
  }

  const reqMessages = req.body?.messages
  const newText: string = reqMessages?.[reqMessages.length - 1]?.content ?? list[idx].parts?.text ?? ''
  const modelName: string = req.body?.model_name || list[idx + 1]?.model || 'gpt-5.1'

  // Find or open the version group anchored at this user turn.
  let group = groupForUser(chatId, messageId)
  if (!group) {
    const oldUser = list[idx]
    const oldAssistant = list[idx + 1]
    group = { ids: [oldUser.id], current: 0, pairs: new Map(), baseIndex: idx }
    group.pairs.set(oldUser.id, { user: oldUser, assistant: oldAssistant })
    registerVersion(chatId, oldUser.id, group)
  }

  // Build the new version: a fresh user message plus a fresh answer.
  const newUser: Message = {
    id: faker.string.uuid(),
    conversation_id: chatId,
    role: 'user',
    parts: { text: newText, files: list[idx].parts?.files || [] },
    created_at: new Date().toISOString(),
  }
  const responseText = getMockResponse(newText.toLowerCase(), group.ids.length + 1)
  const newAssistant: Message = {
    id: faker.string.uuid(),
    conversation_id: chatId,
    role: 'assistant',
    model: modelName,
    parts: { text: responseText },
    created_at: new Date().toISOString(),
    usage: { input_tokens: Math.floor(newText.length / 4), output_tokens: Math.floor(responseText.length / 4) },
  }

  group.ids.push(newUser.id)
  group.current = group.ids.length - 1
  group.pairs.set(newUser.id, { user: newUser, assistant: newAssistant })
  registerVersion(chatId, newUser.id, group)

  // Show the new version: editing truncates the turns after it.
  const shown = [...list.slice(0, group.baseIndex), newUser, newAssistant]
  messages.set(chatId, shown)
  conversation.updated_at = new Date().toISOString()

  res.write(`event: conversation\ndata: ${JSON.stringify({ id: chatId, is_new: false, title: conversation.title })}\n\n`)
  res.write(`event: message_start\ndata: ${JSON.stringify({ message_id: newAssistant.id, user_message_id: newUser.id })}\n\n`)

  const { cancelled, sent } = await streamAssistantAnswer(res, newAssistant.id, responseText)
  if (cancelled) {
    newAssistant.parts = { text: sent }
    ;(newAssistant as any).stop_reason = 'user_cancelled'
    res.write(`event: cancelled\ndata: ${JSON.stringify({ message_id: newAssistant.id })}\n\n`)
    res.write(`event: response_stopped\ndata: ${JSON.stringify({ message_id: newAssistant.id, stop_reason: 'user_cancelled' })}\n\n`)
  }

  res.write(`event: done\ndata: ${JSON.stringify({
    conversation_id: chatId,
    user_message_id: newUser.id,
    assistant_message_id: newAssistant.id,
  })}\n\n`)
  res.end()
})

// Switch a conversation to another version of a message (ENGG-459). The body's
// message_id is one of a group's version ids; we mark it current, rebuild the
// shown list, and return the conversation as a fresh load would.
router.put('/chat/:chatId/branch', requireAuth, (req, res) => {
  const { chatId } = req.params
  const conversation = conversations.get(chatId)
  const list = messages.get(chatId)
  if (!conversation || !list) {
    return res.status(404).json({ detail: 'Conversation not found' })
  }

  const targetId: string = req.body?.message_id
  const group = targetId ? groupForUser(chatId, targetId) : undefined
  const pair = group?.pairs.get(targetId)
  if (!group || !pair) {
    return res.status(404).json({ detail: 'Message version not found' })
  }

  group.current = group.ids.indexOf(targetId)
  const shown = [...list.slice(0, group.baseIndex), pair.user, pair.assistant]
  messages.set(chatId, shown)
  conversation.updated_at = new Date().toISOString()

  res.json(buildConversationResponse(conversation, shown))
})

// Simulate the image-generation path of the chat stream. Emits the same events
// the real backend does: message_start → (optional caption deltas) → one
// image_generated event per image → done. Error keywords let the FE inline
// error states be exercised.
async function handleImageGeneration(opts: {
  res: any
  conversationId: string
  isNewConversation: boolean
  prompt: string
  modelName: string
  conversationMessages: Message[]
}) {
  const { res, conversationId, isNewConversation, prompt, modelName, conversationMessages } = opts
  const assistantMsgId = faker.string.uuid()

  if (isNewConversation) {
    res.write(`event: conversation\ndata: ${JSON.stringify({ id: conversationId })}\n\n`)
  }
  res.write(`event: message_start\ndata: ${JSON.stringify({ message_id: assistantMsgId })}\n\n`)

  // Simulate the provider working on the image.
  await new Promise((r) => setTimeout(r, 900))

  // Error-simulation keywords → inline error states (provider/timeout/safety/budget).
  const lower = prompt.toLowerCase()
  const emitError = (description: string, solution: string, externalCode: string | null) => {
    res.write(`event: error\ndata: ${JSON.stringify({
      detail: { type: 'rich', code: 400, description, solution, description_key: '', solution_key: '', params: {}, external_code: externalCode },
    })}\n\n`)
    res.end()
  }
  if (lower.includes('blocked') || lower.includes('unsafe')) {
    return emitError('This request was blocked by the safety system.', 'Try a different prompt that follows the content policy.', 'safety_blocked')
  }
  if (lower.includes('timeout')) {
    return emitError('The image generation request timed out.', 'Please try again in a moment.', 'timeout')
  }
  if (lower.includes('overbudget') || lower.includes('over budget')) {
    return emitError('Department budget is exhausted; image generation is blocked.', 'Contact your administrator to request additional budget.', 'budget_exhausted')
  }
  if (lower.includes('providerfail') || lower.includes('provider error')) {
    return emitError('The image provider returned an error.', 'Please try again shortly.', 'provider_error')
  }

  // Number of images: "flash" models return 2, otherwise 1 (a model property).
  const count = /flash/i.test(modelName) ? 2 : 1
  const generatedFiles: Array<{ id: string; name: string; type: string; size: number }> = []

  for (let i = 0; i < count; i++) {
    const fileId = faker.string.uuid()
    const contentType = 'image/png'
    const fileName = `${prompt.trim().slice(0, 40) || 'generated-image'}${count > 1 ? ` (${i + 1})` : ''}.png`

    // Register the file so GET /files/:id/download can serve a placeholder image.
    const record: UserFile = {
      id: fileId,
      name: fileName,
      size: 0,
      type: contentType,
      description: prompt.trim() || 'Generated image',
      url: `/files/${fileId}`,
      download_url: `/files/${fileId}/download`,
      created_at: new Date().toISOString(),
      updated_at: new Date().toISOString(),
      user_id: 'auth0|507f1f77bcf86cd799439011',
      status: 'uploaded',
    }
    files.set(fileId, record)
    generatedFiles.push({ id: fileId, name: fileName, type: contentType, size: 0 })

    // Emit the image_generated event (matches the backend contract).
    res.write(`event: image_generated\ndata: ${JSON.stringify({
      content_type: contentType,
      cost: 0.00015999999595806003,
      file_id: fileId,
      message_id: assistantMsgId,
    })}\n\n`)
    await new Promise((r) => setTimeout(r, 500))
  }

  // Persist the assistant message with the generated images so reloads render them.
  const assistantMsg: Message = {
    id: assistantMsgId,
    conversation_id: conversationId,
    role: 'assistant',
    model: modelName,
    parts: { text: '', files: generatedFiles } as any,
    created_at: new Date().toISOString(),
    usage: { input_tokens: Math.floor(prompt.length / 4), output_tokens: 0 },
  } as Message
  conversationMessages.push(assistantMsg)
  messages.set(conversationId, conversationMessages)

  const conversation = conversations.get(conversationId)
  if (conversation) {
    conversation.updated_at = new Date().toISOString()
    conversations.set(conversationId, conversation)
  }

  res.write(`event: done\ndata: ${JSON.stringify({
    conversation_id: conversationId,
    assistant_message_id: assistantMsgId,
  })}\n\n`)
  res.end()
}

// Generate contextual mock responses
function getMockResponse(input: string, messageNum: number): string {
  const msgLabel = `[Mock Response #${messageNum}]`

  // Connect card in chat (ENGG-511): a question that needs an accounting tool
  // when none is connected is answered with an inline connect card. The sentinel
  // `[[connect-card:accounting]]` is rendered as the card by ChatMessage.svelte.
  // Checked first so "invoice"/"overdue" wins over the generic greeting match.
  if (
    input.includes('invoice') ||
    input.includes('overdue') ||
    (input.includes('paid') && input.includes('who'))
  ) {
    return `${msgLabel}\n\nI can answer that once your accounting tool is connected. It takes about a minute, and I will only read invoices and payments; nothing gets changed.\n\n[[connect-card:accounting]]\n\nOr paste the invoice list here and I will work from that.`
  }

  if (input.includes('hello') || input.includes('hi') || input.includes('hey')) {
    return `${msgLabel}\n\nHello! I'm your AI assistant powered by Grengin. How can I help you today? I can assist with business strategy, marketing ideas, data analysis, and much more.`
  }

  if (input.includes('help')) {
    return `${msgLabel}\n\nI'd be happy to help! Here are some things I can assist you with:\n\n• **Business Strategy** - Market analysis, competitive positioning, growth planning\n• **Marketing** - Campaign ideas, content strategy, audience targeting\n• **Data Analysis** - Insights from your data, trend identification\n• **Writing** - Reports, proposals, emails, and documentation\n\nWhat would you like to explore?`
  }

  if (input.includes('marketing') || input.includes('campaign')) {
    return `${msgLabel}\n\nGreat question about marketing! Here are some key strategies to consider:\n\n1. **Content Marketing** - Create valuable content that attracts your target audience\n2. **Social Media** - Build engagement on platforms where your customers spend time\n3. **Email Campaigns** - Nurture leads with personalized messaging\n4. **SEO** - Optimize for search to drive organic traffic\n\nWould you like me to dive deeper into any of these areas?`
  }

  if (input.includes('business') || input.includes('strategy') || input.includes('growth')) {
    return `${msgLabel}\n\nLet me share some insights on business growth:\n\n**Key Growth Levers:**\n• Customer acquisition cost optimization\n• Lifetime value maximization\n• Market expansion opportunities\n• Product-market fit refinement\n\n**Recommended Actions:**\n1. Analyze your current metrics\n2. Identify high-impact opportunities\n3. Test and iterate quickly\n\nWhat specific aspect of your business would you like to focus on?`
  }

  if (input.includes('markdown') || input.includes('document') || input.includes('report') || input.includes('article')) {
    return `${msgLabel}\n\nHere's a document draft for you:\n\n\`\`\`markdown\n# Quarterly Business Review — Q2 2026\n\n## Executive Summary\n\nThis quarter saw **strong growth** across all key metrics. Revenue increased by 23% YoY, driven by enterprise adoption of the Grengin platform.\n\n## Key Highlights\n\n- **Revenue**: $4.2M (+23% YoY)\n- **Active Users**: 12,500 (+18% QoQ)\n- **Enterprise Clients**: 47 (up from 38)\n- **NPS Score**: 72 (industry avg: 45)\n\n## Department Performance\n\n### Engineering\n\n| Metric | Target | Actual | Status |\n|--------|--------|--------|--------|\n| Sprint velocity | 85 pts | 92 pts | Exceeded |\n| Bug resolution | < 48h | 36h avg | On track |\n| Uptime | 99.9% | 99.97% | Exceeded |\n\n### Sales\n\n1. Closed 12 new enterprise deals\n2. Pipeline grew to $8.5M\n3. Average deal size increased to **$89K** (from $72K)\n\n### Marketing\n\n> "Our content strategy pivot to thought leadership has driven a 3x increase in inbound qualified leads." — VP Marketing\n\n- Published 24 blog posts\n- Hosted 3 webinars (avg 450 attendees)\n- Social media engagement up **156%**\n\n## Risks & Mitigations\n\n- **Talent retention**: Implemented new equity refresh program\n- **Infrastructure costs**: Migrating to reserved instances (est. 30% savings)\n- **Competition**: Accelerating roadmap for AI governance features\n\n## Next Quarter Goals\n\n1. Launch **Projects v2** with artifact contributions\n2. Expand to 3 new geographic markets\n3. Achieve SOC 2 Type II certification\n4. Hire 15 engineers across platform and AI teams\n\n---\n\n*Prepared by the Strategy Team — Grengin Inc.*\n\`\`\`\n\nYou can click the **artifact card** to preview the formatted document, or save it to a project.`
  }

  if (input.includes('html') || input.includes('page') || input.includes('landing') || input.includes('website')) {
    return `${msgLabel}\n\nHere's a landing page draft for you:\n\n\`\`\`html\n<!DOCTYPE html>\n<html lang="en">\n<head>\n  <meta charset="UTF-8">\n  <meta name="viewport" content="width=device-width, initial-scale=1.0">\n  <title>Grengin - AI for Teams</title>\n  <style>\n    * { margin: 0; padding: 0; box-sizing: border-box; }\n    body { font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', sans-serif; color: #1a1a2e; }\n    .hero { background: linear-gradient(135deg, #6366f1 0%, #8b5cf6 50%, #ec4899 100%); color: white; padding: 80px 40px; text-align: center; }\n    .hero h1 { font-size: 3rem; font-weight: 800; margin-bottom: 16px; }\n    .hero p { font-size: 1.25rem; opacity: 0.9; max-width: 600px; margin: 0 auto 32px; }\n    .btn { display: inline-block; padding: 14px 32px; background: white; color: #6366f1; font-weight: 700; border-radius: 12px; text-decoration: none; font-size: 1rem; transition: transform 0.2s; }\n    .btn:hover { transform: translateY(-2px); }\n    .features { display: grid; grid-template-columns: repeat(3, 1fr); gap: 32px; padding: 64px 40px; max-width: 1000px; margin: 0 auto; }\n    .card { padding: 32px; border-radius: 16px; background: #f8f9ff; border: 1px solid #e8e8f0; }\n    .card h3 { color: #6366f1; margin-bottom: 8px; }\n    .card p { color: #555; line-height: 1.6; }\n    .footer { text-align: center; padding: 32px; color: #888; font-size: 0.9rem; }\n  </style>\n</head>\n<body>\n  <div class="hero">\n    <h1>AI That Works With Your Team</h1>\n    <p>Grengin brings powerful AI into every department — with the governance and insights leadership needs.</p>\n    <a href="#" class="btn">Get Started Free</a>\n  </div>\n  <div class="features">\n    <div class="card">\n      <h3>Projects</h3>\n      <p>Shared context stores with instructions, knowledge, and tools — reusable across conversations.</p>\n    </div>\n    <div class="card">\n      <h3>Governance</h3>\n      <p>Department-level controls, tool ceilings, and audit trails — without blocking productivity.</p>\n    </div>\n    <div class="card">\n      <h3>Insights</h3>\n      <p>Per-project cost reporting and adoption analytics for executives and finance teams.</p>\n    </div>\n  </div>\n  <div class="footer">© 2026 Grengin. All rights reserved.</div>\n</body>\n</html>\n\`\`\`\n\nYou can click the **eye icon** above to preview this page, or save it to a project using the **save icon**.`
  }

  if (input.includes('thank')) {
    return `${msgLabel}\n\nYou're welcome! Feel free to ask if you have any other questions. I'm here to help you succeed!`
  }

  // Default response
  return `${msgLabel}\n\nThat's an interesting question! Let me think about this...\n\nBased on my analysis, here are some thoughts:\n\n1. **Context matters** - Understanding the full picture is essential\n2. **Data-driven decisions** - Let's look at the evidence\n3. **Iterative approach** - Start small, learn, and scale\n\nWould you like me to elaborate on any specific aspect? I'm here to help you find the best path forward.`
}

// Generate a title from user input
function generateTitle(input: string): string {
  const words = input.trim().split(' ').slice(0, 6)
  if (words.length === 0) return 'New Conversation'

  // Capitalize first letter and add ellipsis if truncated
  let title = words.join(' ')
  title = title.charAt(0).toUpperCase() + title.slice(1)
  if (input.trim().split(' ').length > 6) {
    title += '...'
  }
  return title
}

export default router
