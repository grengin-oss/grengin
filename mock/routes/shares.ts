// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { Router } from 'express'
import { faker } from '@faker-js/faker'
import { requireAuth } from '../lib/middleware.js'
import { conversations } from '../lib/store.js'

const router = Router()

type ShareAccess = 'organization' | 'department'

interface ChatShare {
  id: string
  conversation_id: string
  access: ShareAccess
  department_ids: string[]
  share_url: string
  expires_at: string | null
  revoked_at: string | null
  created_at: string
  updated_at: string
}

const MAX_SHARES_PER_CHAT = 100

// conversationId -> list of shares (newest first)
const sharesByChat = new Map<string, ChatShare[]>()

function getList(conversationId: string): ChatShare[] {
  return sharesByChat.get(conversationId) ?? []
}

function makeShareUrl(): string {
  // A token-bearing URL, like the real API. Never logged by the client.
  return `https://share.grengin.local/share/${faker.string.alphanumeric(32)}`
}

function richError(code: number, description: string, solution = '') {
  return {
    detail: {
      type: 'rich',
      code,
      description,
      solution,
      description_key: '',
      solution_key: '',
      params: {},
      external_code: null,
    },
  }
}

// List share links for a conversation (owner only), newest first.
router.get('/chat/:chatId/shares', requireAuth, (req, res) => {
  if (!conversations.has(req.params.chatId)) {
    return res.status(404).json(richError(6404, 'Conversation not found'))
  }
  res.json(getList(req.params.chatId))
})

// Create a share link.
router.post('/chat/:chatId/shares', requireAuth, (req, res) => {
  const { chatId } = req.params
  if (!conversations.has(chatId)) {
    return res.status(404).json(richError(6404, 'Conversation not found'))
  }

  const list = getList(chatId)
  if (list.length >= MAX_SHARES_PER_CHAT) {
    return res
      .status(409)
      .json(richError(6409, `This chat has reached the maximum of ${MAX_SHARES_PER_CHAT} links.`))
  }

  const access: ShareAccess = req.body?.access === 'department' ? 'department' : 'organization'
  const departmentIds: string[] = Array.isArray(req.body?.department_ids)
    ? req.body.department_ids
    : []

  if (access === 'department' && departmentIds.length === 0) {
    return res
      .status(400)
      .json(richError(6400, 'Department scope requires at least one department.'))
  }

  const now = new Date().toISOString()
  const share: ChatShare = {
    id: faker.string.uuid(),
    conversation_id: chatId,
    access,
    department_ids: access === 'department' ? departmentIds : [],
    share_url: makeShareUrl(),
    expires_at: typeof req.body?.expires_at === 'string' ? req.body.expires_at : null,
    revoked_at: null,
    created_at: now,
    updated_at: now,
  }

  sharesByChat.set(chatId, [share, ...list])
  res.status(201).json(share)
})

// Update a share link (keeps the same URL).
router.put('/chat/:chatId/shares/:shareId', requireAuth, (req, res) => {
  const { chatId, shareId } = req.params
  const list = getList(chatId)
  const share = list.find((s) => s.id === shareId)
  if (!share) {
    return res.status(404).json(richError(6404, 'Share link not found'))
  }
  if (share.revoked_at) {
    return res.status(409).json(richError(6409, 'Revoked links cannot be reopened.'))
  }

  const { access, department_ids, clear_expiry, expires_at } = req.body ?? {}

  if (clear_expiry === true && typeof expires_at === 'string') {
    return res
      .status(400)
      .json(richError(6400, 'clear_expiry and expires_at cannot be combined.'))
  }

  if (access === 'organization' || access === 'department') {
    share.access = access
  }
  if (Array.isArray(department_ids)) {
    share.department_ids = share.access === 'department' ? department_ids : []
  }
  if (clear_expiry === true) {
    share.expires_at = null
  } else if (typeof expires_at === 'string') {
    share.expires_at = expires_at
  }
  // refresh_snapshot / notify are accepted but have no observable effect in the
  // mock; they do not change the stored link.
  share.updated_at = new Date().toISOString()

  sharesByChat.set(chatId, list)
  res.json(share)
})

// Revoke a share link (idempotent).
router.delete('/chat/:chatId/shares/:shareId', requireAuth, (req, res) => {
  const { chatId, shareId } = req.params
  const list = getList(chatId)
  const share = list.find((s) => s.id === shareId)
  if (share && !share.revoked_at) {
    share.revoked_at = new Date().toISOString()
    share.updated_at = share.revoked_at
    sharesByChat.set(chatId, list)
  }
  // Idempotent: 204 whether or not it existed / was already revoked.
  res.status(204).end()
})

// ---------------------------------------------------------------------------
// Viewer-side endpoints
// ---------------------------------------------------------------------------

// Resolve a share link from a chat.shared notification.
router.get('/me/shared-chats/:conversationId/link', requireAuth, (req, res) => {
  const list = getList(req.params.conversationId).filter((s) => !s.revoked_at)
  const share = list[0]
  if (!share) {
    return res.status(404).json(richError(6404, 'Share link not found'))
  }
  res.json({ share_id: share.id, share_url: share.share_url })
})

function findShareById(shareId: string): ChatShare | undefined {
  for (const list of sharesByChat.values()) {
    const found = list.find((s) => s.id === shareId)
    if (found) return found
  }
  return undefined
}

// Read the shared snapshot.
router.get('/share/:shareId', requireAuth, (req, res) => {
  const share = findShareById(req.params.shareId)
  if (!share || share.revoked_at) {
    return res.status(404).json(richError(6404, 'Share link not found'))
  }
  const conversation = conversations.get(share.conversation_id)
  res.json({
    share_id: share.id,
    access: share.access,
    chat: {
      title: conversation?.title ?? 'Shared conversation',
      model_name: null,
      model_provider: null,
      messages: [],
    },
    created_at: share.created_at,
    updated_at: share.updated_at,
    expires_at: share.expires_at,
  })
})

// Fork a shared chat into a new private conversation.
router.post('/share/:shareId/fork', requireAuth, (req, res) => {
  const share = findShareById(req.params.shareId)
  if (!share || share.revoked_at) {
    return res.status(404).json(richError(6404, 'Share link not found'))
  }
  res.status(201).json({ conversation_id: faker.string.uuid() })
})

export default router
