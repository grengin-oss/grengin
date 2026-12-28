// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { Router } from 'express'
import { requireAuth } from '../lib/middleware.js'
import type { User } from '../lib/store.js'
import meExample from '../examples/user/me.response.json' with { type: 'json' }
import rateLimitExample from '../examples/user/rate-limit.response.json' with { type: 'json' }
import budgetExample from '../examples/user/budget.response.json' with { type: 'json' }
import usageExample from '../examples/user/usage.response.json' with { type: 'json' }

const router = Router()

router.get('/me', requireAuth, (req, res) => {
  res.json(meExample)
})

// Per-user metadata (ENGG-447 tour progress), keyed by bearer token: every
// sign-in issues a new token, so each sign-in starts as a first login.
const metadataByToken = new Map<string, { firstLoginAt: string; guidePageCount: number }>()

function tourGuideFor(req: { headers: Record<string, unknown> }) {
  const token = String(req.headers.authorization ?? '')
  let entry = metadataByToken.get(token)
  if (!entry) {
    entry = { firstLoginAt: new Date().toISOString(), guidePageCount: 0 }
    metadataByToken.set(token, entry)
  }
  return entry
}

function metadataResponse(entry: { firstLoginAt: string; guidePageCount: number }) {
  return {
    metadata: {
      tourGuide: {
        firstLogin: true,
        firstLoginAt: entry.firstLoginAt,
        guidePageCount: entry.guidePageCount,
      },
    },
  }
}

router.get('/me/metadata', requireAuth, (req, res) => {
  res.json(metadataResponse(tourGuideFor(req)))
})

router.put('/me/metadata', requireAuth, (req, res) => {
  const count = req.body?.guide_page_count
  if (!Number.isInteger(count) || count < 0) {
    return res.status(400).json({ detail: 'guide_page_count must be a non-negative integer' })
  }
  const entry = tourGuideFor(req)
  entry.guidePageCount = count
  res.json(metadataResponse(entry))
})

router.get('/me/rate-limit', requireAuth, (req, res) => {
  res.json(rateLimitExample)
})

// `GET /me/budget` — the signed-in user's own department budget for the composer's usage meter.
// Dates are recomputed to the current month so "Resets {date}" stays sensible in the running mock.
router.get('/me/budget', requireAuth, (_req, res) => {
  const now = new Date()
  const start = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1))
  const end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1))
  res.json({
    ...budgetExample,
    period_start: start.toISOString(),
    period_end: end.toISOString(),
  })
})

// `POST /me/budget/raise-request` — ping the budget admins. Deduplicated per period on the server;
// the mock always reports a fresh request to two admins.
router.post('/me/budget/raise-request', requireAuth, (_req, res) => {
  res.json({
    department_id: budgetExample.department_id,
    notified: 2,
    already_requested: false,
  })
})

// `GET /me/usage` (doc 05 / PR #169). Any signed-in user sees their own usage.
// Both dates are optional YYYY-MM-DD in UTC; end defaults to today, start to
// end-29d. The range is 0–365 days. A malformed date is refused before the
// handler with a plain-text 400; a bad range is a JSON 400 / code 6307. The
// by_day/by_model figures are generated deterministically for the window so any
// range returns coherent, stable data.
const MS_PER_DAY = 86_400_000
const USAGE_MODELS = usageExample.by_model

function isIsoDate(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false
  const d = new Date(`${s}T00:00:00Z`)
  return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s
}
function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`)
  d.setUTCDate(d.getUTCDate() + days)
  return d.toISOString().slice(0, 10)
}
function usageRichError(code: number, description: string, field: string) {
  return {
    detail: {
      type: 'rich',
      code,
      description,
      solution: '',
      description_key: '',
      solution_key: '',
      params: { field },
      external_code: null,
    },
  }
}
function dayHash(iso: string): number {
  let h = 2166136261
  for (let i = 0; i < iso.length; i++) {
    h ^= iso.charCodeAt(i)
    h = Math.imul(h, 16777619) >>> 0
  }
  return h
}

router.get('/me/usage', requireAuth, (req, res) => {
  const rawStart = req.query.start_date as string | undefined
  const rawEnd = req.query.end_date as string | undefined

  // Malformed dates are rejected before the handler as plain text (not the JSON
  // error body), so the client must validate in the picker.
  if ((rawStart && !isIsoDate(rawStart)) || (rawEnd && !isIsoDate(rawEnd))) {
    return res.status(400).type('text/plain').send('Invalid date format')
  }

  const todayIso = new Date().toISOString().slice(0, 10)
  const endDate = rawEnd ?? todayIso
  const startDate = rawStart ?? addDaysIso(endDate, -29)

  if (endDate > todayIso) {
    return res
      .status(400)
      .json(usageRichError(6307, 'end_date cannot be in the future.', 'end_date'))
  }
  const span = Math.round(
    (Date.parse(`${endDate}T00:00:00Z`) - Date.parse(`${startDate}T00:00:00Z`)) / MS_PER_DAY,
  )
  if (span < 0 || span > 365) {
    return res
      .status(400)
      .json(usageRichError(6307, 'start_date must be on or before end_date and within 365 days.', 'start_date'))
  }

  // Build the charged days (only ~70% of days have charges, deterministically).
  const byDay: Array<{ date: string; total_requests: number; total_tokens: number; total_cost: number }> = []
  let totalRequests = 0
  let totalTokens = 0
  let totalCost = 0
  for (let cur = startDate; cur <= endDate; cur = addDaysIso(cur, 1)) {
    const h = dayHash(cur)
    if (h % 10 >= 7) continue // a quiet day, no charges
    const requests = 3 + (h % 12)
    const tokens = requests * (400 + (h % 800))
    const cost = Math.round((tokens / 1000) * 0.008 * 100) / 100
    byDay.push({ date: cur, total_requests: requests, total_tokens: tokens, total_cost: cost })
    totalRequests += requests
    totalTokens += tokens
    totalCost += cost
  }
  totalCost = Math.round(totalCost * 100) / 100

  // Split the totals across the model catalogue by each model's cost weight,
  // keeping the most expensive first. Empty when there were no charges.
  const weightSum = USAGE_MODELS.reduce((s, m) => s + m.total_cost, 0) || 1
  const byModel =
    totalCost === 0
      ? []
      : USAGE_MODELS.map((m) => {
          const w = m.total_cost / weightSum
          return {
            model_provider: m.model_provider,
            model_name: m.model_name,
            total_requests: Math.round(totalRequests * w),
            total_tokens: Math.round(totalTokens * w),
            total_cost: Math.round(totalCost * w * 100) / 100,
          }
        })

  res.json({
    start_date: startDate,
    end_date: endDate,
    total_requests: totalRequests,
    total_tokens: totalTokens,
    total_cost: totalCost,
    by_model: byModel,
    by_day: byDay,
  })
})

// Effective permissions for the signed-in user. The mock user is the built-in
// super admin, who implicitly holds every scope — so grant all known
// permissions globally ('*'). This includes `system:maintain`, which gates the
// System → Maintenance tab (ENGG-345/346/347); without it that tab renders the
// "access denied" (Forbidden) state locally.
router.get('/me/permissions', requireAuth, (req, res) => {
  const ALL_PERMISSIONS = [
    'analytics:view',
    'departments:view',
    'departments:manage',
    'ai_platform:view',
    'ai_platform:manage',
    'sso_providers:view',
    'sso_providers:manage',
    'users:view',
    'users:manage',
    'roles:view',
    'roles:manage',
    'roles:assign',
    'budget:view',
    'budget:allocate',
    'mcp_servers:view',
    'mcp_servers:manage',
    'mcp_servers:admin',
    'mcp_servers:delegate',
    'audit_logs:view',
    'system:maintain',
    'skills:view',
    'skills:manage',
    'chats:share',
  ]
  // Dev aid: `?perms=a,b` returns only those permissions so the Control Hub
  // access gating (ENGG-525) can be exercised for limited roles.
  const override = (req.query.perms as string | undefined)
    ?.split(',')
    .map((s) => s.trim())
    .filter(Boolean)
  const list = override && override.length ? override : ALL_PERMISSIONS
  const permissions: Record<string, '*'> = {}
  for (const p of list) permissions[p] = '*'
  res.json({ permissions, mcp_access: {}, administered_departments: [] })
})

export default router
