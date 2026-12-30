// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import { Router } from 'express'
import { requireAuth } from '../lib/middleware.js'
import {
  aiEngines,
  createdUsers,
  departments,
  ssoSession,
  workspace,
  type AIEngineDetail,
  type AIEngineModelsResponse,
  type Department,
  type DepartmentTree,
  type DepartmentBudgetStatus,
} from '../lib/store.js'
import { PRICE_FOR_SPECIALTY, specialtyFor } from './models.js'
import dashboardExample from '../examples/admin/dashboard.response.json' with { type: 'json' }
import usersListExample from '../examples/admin/users-list.response.json' with { type: 'json' }
import rolesListExample from '../examples/admin/roles-list.response.json' with { type: 'json' }
import permissionsListExample from '../examples/admin/permissions-list.response.json' with { type: 'json' }
import organizationExample from '../examples/admin/organization.response.json' with { type: 'json' }

const router = Router()

// --- Custom LLM plugin flow (doc 05) ---------------------------------------
// Ids reserved for built-in engines; a custom manifest can't claim them.
const RESERVED_ENGINE_IDS = new Set([
  'openai',
  'anthropic',
  'mistral',
  'gemini',
  'grengin',
])
// Manifest kept per installed custom engine, so the test endpoint can report
// model_list vs. configuration mode. Lives only for the server's lifetime.
const customManifests = new Map<string, Record<string, unknown>>()

/** Normalize a manifest's `capabilities` into the validate-response shape. */
function summarizeCapabilities(manifest: Record<string, unknown>) {
  const caps = (manifest.capabilities ?? {}) as Record<string, any>
  const chat = caps.chat
  return {
    chat:
      chat && typeof chat === 'object'
        ? {
            streaming: Boolean(chat.streaming),
            tools: Boolean(chat.tools),
            vision: Boolean(chat.vision),
            reasoning: Boolean(chat.reasoning),
          }
        : chat === true
          ? { streaming: false, tools: false, vision: false, reasoning: false }
          : false,
    embeddings: Boolean(caps.embeddings),
    imageGeneration: Boolean(caps.imageGeneration),
    modelListing: Boolean(caps.modelListing),
  }
}

/** Models a manifest surfaces: its static list, else a sample when it lists live. */
function manifestModels(
  manifest: Record<string, unknown>,
): Array<{ key: string; name: string }> {
  const list = manifest.models
  if (Array.isArray(list) && list.length) {
    return list
      .map((m: any) => ({
        key: String(m?.key ?? m?.id ?? ''),
        name: String(m?.name ?? m?.key ?? m?.id ?? ''),
      }))
      .filter((m) => m.key)
  }
  const caps = (manifest.capabilities ?? {}) as Record<string, any>
  if (caps.modelListing) {
    return [
      { key: 'acme-large', name: 'Acme Large' },
      { key: 'acme-mini', name: 'Acme Mini' },
    ]
  }
  return []
}

// Dashboard
router.get('/admin/dashboard', requireAuth, (req, res) => {
  res.json(dashboardExample)
})

// Users
router.get('/admin/users', requireAuth, (req, res) => {
  // Handle sorting via query params
  const { sort, ascending } = req.query
  let result = { ...usersListExample }
  if (ssoSession.creator) {
    result = {
      ...result,
      users: [ssoSession.creator, ...result.users] as typeof result.users,
      total: result.total + 1,
    }
  }
  // Users added this session (POST /admin/users) show up at the top of the list.
  if (createdUsers.length) {
    result = {
      ...result,
      users: [...createdUsers, ...result.users] as typeof result.users,
      total: result.total + createdUsers.length,
    }
  }

  if (sort && ['name', 'email', 'created_at'].includes(sort as string)) {
    const users = [...result.users]
    const isAscending = ascending === 'true' || ascending === undefined
    users.sort((a, b) => {
      let aVal: string | number
      let bVal: string | number
      
      if (sort === 'name') {
        aVal = (a.name || '').toLowerCase()
        bVal = (b.name || '').toLowerCase()
      } else if (sort === 'email') {
        aVal = (a.email || '').toLowerCase()
        bVal = (b.email || '').toLowerCase()
      } else if (sort === 'created_at') {
        aVal = new Date(a.created_at || 0).getTime()
        bVal = new Date(b.created_at || 0).getTime()
      } else {
        return 0
      }
      
      if (aVal < bVal) return isAscending ? -1 : 1
      if (aVal > bVal) return isAscending ? 1 : -1
      return 0
    })
    
    result = { ...result, users }
  }
  
  // RolesTab lists the users of one role, paginated — so role_id/limit/offset
  // have to be honoured or every role shows the same full list.
  const { role_id, limit, offset } = req.query
  if (role_id) {
    const role = roles.find((r) => r.id === role_id)
    const wanted = role?.user_count ?? 0
    const pool = result.users
    const users = Array.from({ length: wanted }, (_, i) => {
      const base = pool[i % pool.length]
      return {
        ...base,
        id: `${role_id}-u${i + 1}`,
        name: `${base.name} ${i + 1}`,
        email: base.email.replace('@', `+${role_id}${i + 1}@`),
      }
    })
    const start = Number(offset ?? 0)
    const size = Number(limit ?? users.length)
    return res.json({
      users: users.slice(start, start + size),
      total: users.length,
    })
  }

  // grengin-api 0.9.14: `limit` is clamped to 1–100 (0 → default 30). A client
  // asking for more than 100 at once gets 100 and must page with `offset`.
  const rawLimit = Number(limit ?? 0)
  const pageSize = !Number.isFinite(rawLimit) || rawLimit === 0 ? 30 : Math.min(Math.max(Math.trunc(rawLimit), 1), 100)
  const start = Math.max(0, Number(offset ?? 0) || 0)
  res.json({
    ...result,
    users: result.users.slice(start, start + pageSize),
    total: result.total,
  })
})

/**
 * Keep department head-counts in step with user↔department membership, the way
 * the real API does. Moving a user adjusts the direct `member_count` of the
 * old/new department and the `total_member_count` of that department and every
 * ancestor, so the Teams tab badge and the details "Members (N)" tab stay
 * correct after a user is created, edited or removed.
 */
function adjustDepartmentMembership(
  oldDeptId: string | null | undefined,
  newDeptId: string | null | undefined,
) {
  const from = oldDeptId || null
  const to = newDeptId || null
  if (from === to) return

  const bump = (deptId: string | null, delta: number) => {
    const dept = deptId ? departments.get(deptId) : undefined
    if (!dept) return
    const now = new Date().toISOString()
    departments.set(dept.id, {
      ...dept,
      member_count: Math.max(0, dept.member_count + delta),
      total_member_count: Math.max(0, dept.total_member_count + delta),
      updated_at: now,
    })
    // The total rolls up through every ancestor.
    let parentId = dept.parent_id
    while (parentId) {
      const parent = departments.get(parentId)
      if (!parent) break
      departments.set(parent.id, {
        ...parent,
        total_member_count: Math.max(0, parent.total_member_count + delta),
        updated_at: now,
      })
      parentId = parent.parent_id
    }
  }

  bump(from, -1)
  bump(to, +1)
}

router.post('/admin/users', requireAuth, (req, res) => {
  const user = {
    id: crypto.randomUUID(),
    status: 'active',
    is_super_admin: false,
    roles: [],
    ...req.body,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  // Empty-workspace sessions persist via the emptyWorkspace middleware; keep
  // normal-session creations here so they survive a list refresh.
  if (!workspace.empty) createdUsers.push(user)
  adjustDepartmentMembership(null, user.department_id)
  res.status(201).json(user)
})

/** A fixture user or one added this session. */
function findUser(userId: string): Record<string, unknown> | undefined {
  return (
    createdUsers.find((u) => u.id === userId) ??
    usersListExample.users.find((u) => u.id === userId)
  )
}

router.get('/admin/users/:userId', requireAuth, (req, res) => {
  const user = findUser(req.params.userId)
  if (!user) {
    return res.status(404).json({ detail: 'User not found' })
  }
  res.json(user)
})

router.put('/admin/users/:userId', requireAuth, (req, res) => {
  const user = findUser(req.params.userId)
  if (!user) {
    return res.status(404).json({ detail: 'User not found' })
  }
  const updated = { ...user, ...req.body, updated_at: new Date().toISOString() }
  // Persist edits to users added this session.
  const idx = createdUsers.findIndex((u) => u.id === req.params.userId)
  if (idx !== -1) createdUsers[idx] = updated
  // An edit may move the user between teams — keep the counts honest.
  adjustDepartmentMembership(
    (user as Record<string, unknown>).department_id as string | null,
    (updated as Record<string, unknown>).department_id as string | null,
  )
  res.json(updated)
})

router.delete('/admin/users/:userId', requireAuth, (req, res) => {
  const removed = findUser(req.params.userId)
  const idx = createdUsers.findIndex((u) => u.id === req.params.userId)
  if (idx !== -1) createdUsers.splice(idx, 1)
  // Drop the user from their department's head-count.
  if (removed) {
    adjustDepartmentMembership(
      (removed as Record<string, unknown>).department_id as string | null,
      null,
    )
  }
  res.status(204).send()
})

router.patch('/admin/users/:userId/status', requireAuth, (req, res) => {
  const user = findUser(req.params.userId)
  if (!user) {
    return res.status(404).json({ detail: 'User not found' })
  }
  const { status } = req.body
  if (!status || !['active', 'inactive', 'pending'].includes(status)) {
    return res.status(400).json({ detail: 'Invalid status value' })
  }
  const updated = { ...user, status, updated_at: new Date().toISOString() }
  const idx = createdUsers.findIndex((u) => u.id === req.params.userId)
  if (idx !== -1) createdUsers[idx] = updated
  res.json(updated)
})

router.get('/admin/users/:userId/usage', requireAuth, (req, res) => {
  res.json(dashboardExample.costs)
})

// Departments - v1.2 hierarchical departments API

// Helper: Build tree from flat departments
function buildDepartmentTree(depts: Department[], parentId: string | null = null, maxDepth: number = 10, currentDepth: number = 0): DepartmentTree[] {
  if (currentDepth >= maxDepth) return []

  return depts
    .filter(d => d.parent_id === parentId)
    .map(dept => ({
      ...dept,
      children: buildDepartmentTree(depts, dept.id, maxDepth, currentDepth + 1),
    }))
}

// Helper: Generate path from parent
function generatePath(parentId: string | null, name: string): string {
  if (!parentId) {
    return '/' + name.toLowerCase().replace(/\s+/g, '-')
  }
  const parent = departments.get(parentId)
  if (!parent) return '/' + name.toLowerCase().replace(/\s+/g, '-')
  return parent.path + '/' + name.toLowerCase().replace(/\s+/g, '-')
}

// Helper: Get depth from parent
function getDepth(parentId: string | null): number {
  if (!parentId) return 0
  const parent = departments.get(parentId)
  return parent ? parent.depth + 1 : 0
}

// List departments
router.get('/admin/departments', requireAuth, (req, res) => {
  const { parent_id, include_children } = req.query
  let result = Array.from(departments.values())

  if (parent_id === 'root') {
    result = result.filter(d => d.parent_id === null)
  } else if (parent_id) {
    result = result.filter(d => d.parent_id === parent_id)
    if (include_children === 'true') {
      // Include all descendants
      const getAllDescendants = (parentId: string): Department[] => {
        const children = Array.from(departments.values()).filter(d => d.parent_id === parentId)
        return children.concat(children.flatMap(c => getAllDescendants(c.id)))
      }
      result = result.concat(getAllDescendants(parent_id as string))
    }
  }

  res.json({ departments: result, total: result.length })
})

// Create department
router.post('/admin/departments', requireAuth, (req, res) => {
  const { name, description, parent_id, admin_ids } = req.body

  if (!name) {
    return res.status(400).json({ detail: 'Name is required' })
  }

  // Check parent exists if provided
  if (parent_id && !departments.get(parent_id)) {
    return res.status(400).json({ detail: 'Parent department not found' })
  }

  const id = crypto.randomUUID()
  const now = new Date().toISOString()

  const newDept: Department = {
    id,
    name,
    description: description || null,
    parent_id: parent_id || null,
    path: generatePath(parent_id, name),
    depth: getDepth(parent_id),
    admin_ids: admin_ids || [],
    member_count: 0,
    total_member_count: 0,
    child_count: 0,
    budget_allocated: null,
    budget_distributed: 0,
    budget_available: 0,
    budget_used: 0,
    budget_period: 'monthly',
    created_at: now,
    updated_at: now,
  }

  departments.set(id, newDept)

  // Update parent's child_count
  if (parent_id) {
    const parent = departments.get(parent_id)
    if (parent) {
      departments.set(parent_id, { ...parent, child_count: parent.child_count + 1, updated_at: now })
    }
  }

  res.status(201).json(newDept)
})

// Get department tree
router.get('/admin/departments/tree', requireAuth, (req, res) => {
  const { root_id, max_depth } = req.query
  const depth = Math.min(Math.max(parseInt(max_depth as string) || 10, 1), 10)

  const allDepts = Array.from(departments.values())

  if (root_id) {
    const root = departments.get(root_id as string)
    if (!root) {
      return res.status(404).json({ detail: 'Department not found' })
    }
    const tree = buildDepartmentTree(allDepts, root_id as string, depth)
    res.json({ tree: [{ ...root, children: tree }] })
  } else {
    const tree = buildDepartmentTree(allDepts, null, depth)
    res.json({ tree })
  }
})

// Get department by ID
router.get('/admin/departments/:departmentId', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }
  res.json(dept)
})

// --- "My administered departments" aliases -------------------------------
// The frontend reads the department tree/list and scoped users through the
// /me/administered-departments* endpoints. In the mock these mirror the full
// data set (the mock user is a super admin who administers everything).
router.get('/me/administered-departments/tree', requireAuth, (_req, res) => {
  const allDepts = Array.from(departments.values())
  res.json({ tree: buildDepartmentTree(allDepts, null, 10) })
})

router.get('/me/administered-departments/users', requireAuth, (_req, res) => {
  res.json(usersListExample)
})

router.get('/me/administered-departments', requireAuth, (_req, res) => {
  const result = Array.from(departments.values())
  res.json({ departments: result, total: result.length })
})

// Update department
router.put('/admin/departments/:departmentId', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  const { name, description, admin_ids } = req.body
  const now = new Date().toISOString()

  const updated: Department = {
    ...dept,
    ...(name !== undefined && { name, path: generatePath(dept.parent_id, name) }),
    ...(description !== undefined && { description }),
    ...(admin_ids !== undefined && { admin_ids }),
    updated_at: now,
  }

  departments.set(req.params.departmentId, updated)
  res.json(updated)
})

// Delete department
router.delete('/admin/departments/:departmentId', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  const { force } = req.query

  // Check if has children
  const hasChildren = Array.from(departments.values()).some(d => d.parent_id === req.params.departmentId)
  if (hasChildren && force !== 'true') {
    return res.status(400).json({ detail: 'Cannot delete department with children. Use force=true to reassign.' })
  }

  // Check if has members (in mock, we skip this check for simplicity)
  if (dept.member_count > 0 && force !== 'true') {
    return res.status(400).json({ detail: 'Cannot delete department with members. Use force=true to reassign.' })
  }

  // If force, reassign children to parent
  if (force === 'true' && hasChildren) {
    Array.from(departments.values())
      .filter(d => d.parent_id === req.params.departmentId)
      .forEach(child => {
        const updatedChild: Department = {
          ...child,
          parent_id: dept.parent_id,
          path: generatePath(dept.parent_id, child.name),
          depth: getDepth(dept.parent_id),
          updated_at: new Date().toISOString(),
        }
        departments.set(child.id, updatedChild)
      })
  }

  // Update parent's child_count
  if (dept.parent_id) {
    const parent = departments.get(dept.parent_id)
    if (parent) {
      departments.set(dept.parent_id, {
        ...parent,
        child_count: Math.max(0, parent.child_count - 1),
        updated_at: new Date().toISOString(),
      })
    }
  }

  departments.delete(req.params.departmentId)
  res.status(204).send()
})

// Move department
router.post('/admin/departments/:departmentId/move', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  const { new_parent_id } = req.body

  // Check for circular reference
  if (new_parent_id) {
    let current = departments.get(new_parent_id)
    while (current) {
      if (current.id === req.params.departmentId) {
        return res.status(400).json({ detail: 'Cannot move department to its own descendant' })
      }
      current = current.parent_id ? departments.get(current.parent_id) : undefined
    }

    // Check new parent exists
    if (!departments.get(new_parent_id)) {
      return res.status(404).json({ detail: 'New parent department not found' })
    }
  }

  const now = new Date().toISOString()

  // Update old parent's child_count
  if (dept.parent_id) {
    const oldParent = departments.get(dept.parent_id)
    if (oldParent) {
      departments.set(dept.parent_id, {
        ...oldParent,
        child_count: Math.max(0, oldParent.child_count - 1),
        updated_at: now,
      })
    }
  }

  // Update new parent's child_count
  if (new_parent_id) {
    const newParent = departments.get(new_parent_id)
    if (newParent) {
      departments.set(new_parent_id, {
        ...newParent,
        child_count: newParent.child_count + 1,
        updated_at: now,
      })
    }
  }

  // Update the department
  const updated: Department = {
    ...dept,
    parent_id: new_parent_id || null,
    path: generatePath(new_parent_id, dept.name),
    depth: getDepth(new_parent_id),
    updated_at: now,
  }

  departments.set(req.params.departmentId, updated)

  // Update all descendants' paths and depths
  const updateDescendants = (parentId: string, parentPath: string, parentDepth: number) => {
    Array.from(departments.values())
      .filter(d => d.parent_id === parentId)
      .forEach(child => {
        const updatedChild: Department = {
          ...child,
          path: parentPath + '/' + child.name.toLowerCase().replace(/\s+/g, '-'),
          depth: parentDepth + 1,
          updated_at: now,
        }
        departments.set(child.id, updatedChild)
        updateDescendants(child.id, updatedChild.path, updatedChild.depth)
      })
  }
  updateDescendants(req.params.departmentId, updated.path, updated.depth)

  res.json(updated)
})

// Get department budget
router.get('/admin/departments/:departmentId/budget', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  // Get sub-department budgets
  const subDepts = Array.from(departments.values()).filter(d => d.parent_id === req.params.departmentId)

  const budgetStatus: DepartmentBudgetStatus = {
    department_id: dept.id,
    budget_allocated: dept.budget_allocated || 0,
    budget_distributed: dept.budget_distributed,
    budget_available: dept.budget_available,
    budget_used: dept.budget_used,
    budget_used_total: dept.budget_used + subDepts.reduce((sum, d) => sum + d.budget_used, 0),
    period: dept.budget_period,
    period_start: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString(),
    period_end: new Date(new Date().getFullYear(), new Date().getMonth() + 1, 0).toISOString(),
    sub_department_budgets: subDepts.map(d => ({
      department_id: d.id,
      name: d.name,
      allocated: d.budget_allocated || 0,
      used: d.budget_used,
    })),
  }

  res.json(budgetStatus)
})

// Set department budget
router.put('/admin/departments/:departmentId/budget', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  const { budget_allocated, budget_period, action_on_exceed } = req.body

  // Check parent's available budget
  if (dept.parent_id && budget_allocated !== undefined) {
    const parent = departments.get(dept.parent_id)
    if (parent) {
      const oldAllocation = dept.budget_allocated || 0
      const newAllocation = budget_allocated
      const parentAvailable = parent.budget_available + oldAllocation

      if (newAllocation > parentAvailable) {
        return res.status(400).json({ detail: `Budget exceeds parent's available budget (${parentAvailable})` })
      }

      // Update parent's distributed and available
      departments.set(dept.parent_id, {
        ...parent,
        budget_distributed: parent.budget_distributed - oldAllocation + newAllocation,
        budget_available: parent.budget_available + oldAllocation - newAllocation,
        updated_at: new Date().toISOString(),
      })
    }
  }

  const now = new Date().toISOString()
  const updated: Department = {
    ...dept,
    ...(budget_allocated !== undefined && {
      budget_allocated,
      budget_available: budget_allocated - dept.budget_distributed,
    }),
    ...(budget_period !== undefined && { budget_period }),
    updated_at: now,
  }

  departments.set(req.params.departmentId, updated)
  res.json(updated)
})

// List department members
router.get('/admin/departments/:departmentId/members', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  const { include_sub_departments } = req.query

  // The live user population: the empty workspace keeps its people in
  // `workspace.users` (plus the signed-in creator); a normal session is the
  // fixtures plus anyone added this session. Filtering this — not the fixtures
  // alone — means a just-created user shows up under their team.
  const pool = (
    workspace.empty
      ? [...(ssoSession.creator ? [ssoSession.creator] : []), ...workspace.users]
      : [...usersListExample.users, ...createdUsers]
  ) as Array<Record<string, unknown>>

  // Filter users by department_id
  let members = pool.filter(u => u.department_id === req.params.departmentId)

  if (include_sub_departments === 'true') {
    // Get all descendant department IDs
    const getDescendantIds = (parentId: string): string[] => {
      const children = Array.from(departments.values()).filter(d => d.parent_id === parentId)
      return children.map(c => c.id).concat(children.flatMap(c => getDescendantIds(c.id)))
    }
    const descendantIds = getDescendantIds(req.params.departmentId)
    const subMembers = pool.filter(u => descendantIds.includes(u.department_id as string))
    members = members.concat(subMembers)
  }

  res.json({ members, total: members.length })
})

// Add members to department
router.post('/admin/departments/:departmentId/members', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  const { user_ids } = req.body
  if (!user_ids || !Array.isArray(user_ids) || user_ids.length === 0) {
    return res.status(400).json({ detail: 'user_ids array is required' })
  }

  // In a real implementation, we'd update the users' department_id
  // For mock, just increment the member count
  const now = new Date().toISOString()
  const updated: Department = {
    ...dept,
    member_count: dept.member_count + user_ids.length,
    total_member_count: dept.total_member_count + user_ids.length,
    updated_at: now,
  }

  departments.set(req.params.departmentId, updated)
  res.json(updated)
})

// Remove members from department
router.delete('/admin/departments/:departmentId/members', requireAuth, (req, res) => {
  const dept = departments.get(req.params.departmentId)
  if (!dept) {
    return res.status(404).json({ detail: 'Department not found' })
  }

  const { user_ids } = req.body
  if (!user_ids || !Array.isArray(user_ids) || user_ids.length === 0) {
    return res.status(400).json({ detail: 'user_ids array is required' })
  }

  // In a real implementation, we'd update the users' department_id to null
  // For mock, just decrement the member count
  const now = new Date().toISOString()
  const updated: Department = {
    ...dept,
    member_count: Math.max(0, dept.member_count - user_ids.length),
    total_member_count: Math.max(0, dept.total_member_count - user_ids.length),
    updated_at: now,
  }

  departments.set(req.params.departmentId, updated)
  res.json(updated)
})

// Organization
// ===== Access Control: roles + permissions =====
// Kept in a module-level array so create/update/delete are visible to the next
// GET, which is what the page does after every mutation.
const roles = [...rolesListExample.roles]

router.get('/admin/permissions', requireAuth, (_req, res) => {
  res.json(permissionsListExample)
})

router.get('/admin/roles', requireAuth, (_req, res) => {
  res.json({ roles })
})

router.get('/admin/role/:roleId', requireAuth, (req, res) => {
  const role = roles.find((r) => r.id === req.params.roleId)
  if (!role) return res.status(404).json({ detail: 'Role not found' })
  res.json(role)
})

router.post('/admin/roles', requireAuth, (req, res) => {
  const role = {
    id: `r-${crypto.randomUUID().slice(0, 8)}`,
    name: req.body?.name ?? 'New role',
    is_system: false,
    user_count: 0,
    permissions: req.body?.permissions ?? [],
  }
  roles.unshift(role)
  res.status(201).json(role)
})

router.put('/admin/roles/:roleId', requireAuth, (req, res) => {
  const index = roles.findIndex((r) => r.id === req.params.roleId)
  if (index === -1) return res.status(404).json({ detail: 'Role not found' })
  roles[index] = {
    ...roles[index],
    name: req.body?.name ?? roles[index].name,
    permissions: req.body?.permissions ?? roles[index].permissions,
  }
  res.json(roles[index])
})

router.delete('/admin/roles/:roleId', requireAuth, (req, res) => {
  const index = roles.findIndex((r) => r.id === req.params.roleId)
  if (index === -1) return res.status(404).json({ detail: 'Role not found' })
  // Mirrors the UI's own rule (see canDeleteRole): everything except Super Admin
  // is deletable. The blanket system-role refusal here was an assumption, and it
  // made the newly enabled buttons untestable locally.
  if (roles[index].name === 'Super Admin') {
    return res.status(403).json({ detail: 'Super Admin cannot be deleted' })
  }
  roles.splice(index, 1)
  res.status(204).send()
})

// In-memory user → role-assignment store so the department scoping modal
// (ENGG-564) can be exercised end to end: GET lists a user's assignments, the
// single add/remove mutate them, and the batch endpoint (API 1.0.4, PR #172)
// applies several changes atomically.
interface UserRoleAssignment {
  id: string
  role_id: string
  role_name: string
  scope_department_id: string | null
  assigned_by: string
  created_at: string
}
const userRoleAssignments: Record<string, UserRoleAssignment[]> = {}

function roleName(roleId: string): string {
  return roles.find((r) => r.id === roleId)?.name ?? ''
}

function listAssignments(userId: string): UserRoleAssignment[] {
  return (userRoleAssignments[userId] ??= [])
}

function addAssignment(
  userId: string,
  roleId: string,
  scope: string | null,
): UserRoleAssignment {
  const list = listAssignments(userId)
  // Same role + scope already present → no-op (mirrors the real batch).
  const existing = list.find(
    (a) => a.role_id === roleId && (a.scope_department_id ?? null) === (scope ?? null),
  )
  if (existing) return existing
  const assignment: UserRoleAssignment = {
    id: `ura-${crypto.randomUUID().slice(0, 8)}`,
    role_id: roleId,
    role_name: roleName(roleId),
    scope_department_id: scope ?? null,
    assigned_by: 'mock',
    created_at: new Date().toISOString(),
  }
  list.push(assignment)
  return assignment
}

router.get('/admin/users/:userId/roles', requireAuth, (req, res) => {
  res.json({ assignments: listAssignments(req.params.userId) })
})

router.post('/admin/users/:userId/roles', requireAuth, (req, res) => {
  const { role_id, scope_department_id } = req.body ?? {}
  if (!role_id) return res.status(400).json({ detail: 'role_id required' })
  addAssignment(req.params.userId, role_id, scope_department_id ?? null)
  res.status(204).send()
})

router.delete('/admin/users/:userId/roles/:assignmentId', requireAuth, (req, res) => {
  const list = listAssignments(req.params.userId)
  const index = list.findIndex((a) => a.id === req.params.assignmentId)
  if (index !== -1) list.splice(index, 1)
  res.status(204).send()
})

// Atomic batch: adds first, then removes, then returns the full list.
router.post('/admin/users/:userId/roles/batch', requireAuth, (req, res) => {
  const userId = req.params.userId
  const add: { role_id: string; scope_department_id?: string | null }[] = Array.isArray(
    req.body?.add,
  )
    ? req.body.add
    : []
  const remove: string[] = Array.isArray(req.body?.remove) ? req.body.remove : []
  const list = listAssignments(userId)

  // Enforce the "All departments vs specific departments" rule the real batch
  // checks, so the editor's failure path (marked change + reason) is exercisable.
  // Simulate the post-change state (removes + adds) and reject if a role the
  // batch adds would be held for both at once.
  const simulated = list
    .filter((a) => !remove.includes(a.id))
    .map((a) => ({ role_id: a.role_id, scope_department_id: a.scope_department_id ?? null }))
  for (const change of add) {
    const scope = change.scope_department_id ?? null
    if (
      !simulated.some(
        (a) => a.role_id === change.role_id && a.scope_department_id === scope,
      )
    ) {
      simulated.push({ role_id: change.role_id, scope_department_id: scope })
    }
  }
  for (const change of add) {
    const forRole = simulated.filter((a) => a.role_id === change.role_id)
    const hasAll = forRole.some((a) => a.scope_department_id === null)
    const hasSpecific = forRole.some((a) => a.scope_department_id !== null)
    if (hasAll && hasSpecific) {
      return res.status(409).json({
        detail: {
          type: 'rich',
          code: 5002,
          description: 'This role would be held for All departments and specific departments at once.',
          solution: 'Choose either All departments or specific departments.',
          description_key: 'error.db.conflict.description',
          solution_key: 'error.db.conflict.solution',
          params: {},
          external_code: null,
        },
        failed_operation: {
          type: 'add',
          role_id: change.role_id,
          scope_department_id: change.scope_department_id ?? null,
          reason: 'scope_conflict',
        },
      })
    }
  }

  const added = add.map((change) =>
    addAssignment(userId, change.role_id, change.scope_department_id ?? null),
  )
  const removed: string[] = []
  for (const id of remove) {
    const index = list.findIndex((a) => a.id === id)
    if (index !== -1) {
      list.splice(index, 1)
      removed.push(id)
    }
  }
  res.json({ assignments: list, added, removed })
})

router.get('/admin/organization', requireAuth, (req, res) => {
  res.json(organizationExample)
})

router.put('/admin/organization', requireAuth, (req, res) => {
  res.json({ ...organizationExample, ...req.body, updated_at: new Date().toISOString() })
})

// Branding carries the org-wide defaults the AI Engines page reads and writes:
// `settings.default_engine` / `settings.default_model` are what the "set as
// system default engine" checkbox toggles. Kept in memory so the round-trip works.
let branding = {
  ...organizationExample,
  settings: {
    ...organizationExample.settings,
    default_engine: 'openai',
    default_model: 'gpt-4o',
  },
}

router.get('/admin/branding', requireAuth, (_req, res) => {
  res.json(branding)
})

router.put('/admin/branding', requireAuth, (req, res) => {
  branding = {
    ...branding,
    ...req.body,
    settings: { ...branding.settings, ...(req.body?.settings ?? {}) },
    updated_at: new Date().toISOString(),
  }
  res.json(branding)
})

// AI Engines
router.get('/admin/ai-engines', requireAuth, (req, res) => {
  res.json(Array.from(aiEngines.values()))
})

// Grengin workspace status — backs the Overview "Credit balance" card
// (ENGG-570). A connected workspace with a real balance so the card renders;
// amounts are microdollars (1e-6 USD). Mirrors the design: $44.84 of $50.00.
// Declared before the `/admin/ai-engines/:engineKey` routes so the literal path
// is matched first.
router.get('/admin/ai-engines/grengin/status', requireAuth, (_req, res) => {
  res.json({
    installed: true,
    local_enabled: true,
    connection_state: 'connected',
    engine_state: 'on',
    balance_microdollars: 50_000_000, // $50.00 purchased
    available_microdollars: 44_840_000, // $44.84 spendable
    low_balance_microdollars: 5_000_000, // $5.00 low-balance threshold
    balance_url: 'https://grengin.com/workspace/billing',
    top_up_url: 'https://grengin.com/workspace/billing/top-up',
    observed_at: new Date().toISOString(),
    stale: false,
    error_code: null,
  })
})

// Monthly department-budget summary — backs the Overview "This month's
// department budget" card (ENGG-570). Monthly budgets only. Mirrors the design:
// $5.16 used of $30.00 across 3 departments, resetting Jan 1.
router.get('/admin/budgets/monthly-summary', requireAuth, (_req, res) => {
  const now = new Date()
  const periodStart = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1),
  )
  const periodEnd = new Date(
    Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1),
  )
  res.json({
    total_allocated: 30.0,
    total_used: 5.16,
    used_ratio: 0.172,
    department_count: 3,
    period_start: periodStart.toISOString(),
    period_end: periodEnd.toISOString(),
  })
})

// Create an engine. Two shapes hit this one endpoint:
//   • Connect a known provider — { engine_key, api_key } from "Browse Providers".
//   • Add a custom engine — { display_name, base_url, plugin_config, api_key? }.
router.post('/admin/ai-engines', requireAuth, (req, res) => {
  const {
    engine_key,
    api_key,
    display_name,
    plugin_config,
    is_enabled,
    whitelisted_models,
    default_model,
  } = req.body ?? {}

  // --- Custom engine (no engine_key, carries display_name) ---
  // Doc 05, §3: the manifest lives in plugin_config.manifest and the endpoint in
  // plugin_config.baseUrlOverride; there is no top-level base_url. The engine
  // key comes from the manifest id, and the engine installs disabled.
  if (!engine_key && display_name) {
    if (!plugin_config || typeof plugin_config !== 'object') {
      return res.status(400).json({ detail: 'plugin_config is required' })
    }
    const manifest = (plugin_config as Record<string, unknown>).manifest
    if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
      return res.status(400).json({
        detail: 'plugin_config.manifest must be an object',
        params: { field: 'plugin_config' },
      })
    }
    const manifestId = (manifest as Record<string, unknown>).id
    if (RESERVED_ENGINE_IDS.has(String(manifestId).toLowerCase())) {
      return res.status(400).json({
        detail: 'This id belongs to a built-in engine. Choose another id.',
        params: { field: 'plugin_config.manifest.id' },
      })
    }
    const key =
      (typeof manifestId === 'string' &&
        manifestId
          .toLowerCase()
          .trim()
          .replace(/[^a-z0-9]+/g, '-')
          .replace(/^-+|-+$/g, '')) ||
      String(display_name)
        .toLowerCase()
        .trim()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '') ||
      `custom-${Date.now()}`
    if (aiEngines.has(key)) {
      return res
        .status(409)
        .json({ detail: 'An engine with this id already exists' })
    }
    const engine: AIEngineDetail = {
      engine_key: key,
      display_name: String(display_name),
      // Installs disabled regardless of the key — the admin tests then enables.
      is_enabled: Boolean(is_enabled),
      api_key_configured: Boolean(api_key),
      api_key_status: api_key ? 'not_validated' : 'not_configured',
      api_key_preview: api_key ? '...' + String(api_key).slice(-4) : null,
      api_key_last_validated_at: null,
      whitelisted_models: Array.isArray(whitelisted_models)
        ? whitelisted_models
        : [],
      default_model: default_model ?? null,
      is_default: false,
      updated_at: new Date().toISOString(),
    }
    aiEngines.set(key, engine)
    // Remember the manifest so the test endpoint can report model_list vs.
    // configuration mode and a live model count.
    customManifests.set(key, manifest as Record<string, unknown>)
    return res.status(201).json(engine)
  }

  // --- Connect a known provider by key ---
  if (!engine_key) {
    return res.status(400).json({ detail: 'engine_key is required' })
  }
  if (!api_key) {
    return res.status(400).json({ detail: 'API key is required' })
  }

  const existing = aiEngines.get(engine_key)
  const engine: AIEngineDetail = {
    engine_key,
    display_name: existing?.display_name ?? engine_key,
    ...(existing?.icon ? { icon: existing.icon } : {}),
    is_enabled: true,
    api_key_configured: true,
    api_key_status: 'not_validated',
    api_key_preview: '...' + String(api_key).slice(-4),
    api_key_last_validated_at: null,
    whitelisted_models: existing?.whitelisted_models ?? [],
    default_model: existing?.default_model ?? null,
    is_default: existing?.is_default ?? false,
    updated_at: new Date().toISOString(),
  }
  aiEngines.set(engine_key, engine)
  res.status(201).json(engine)
})

// Step 1 "Format": the manifest JSON Schema. Registered before the
// `:engineKey` route so "plugin-schema" isn't read as an engine key (doc 05 §1).
router.get('/admin/ai-engines/plugin-schema', requireAuth, (_req, res) => {
  res.json({
    $schema: 'https://json-schema.org/draft/2020-12/schema',
    title: 'Provider manifest',
    type: 'object',
    additionalProperties: false,
    required: [
      'manifestVersion',
      'id',
      'version',
      'name',
      'baseUrl',
      'capabilities',
      'operations',
    ],
    properties: {
      manifestVersion: { const: '1.0' },
      id: { type: 'string' },
      version: { type: 'string' },
      name: { type: 'string' },
      baseUrl: { type: 'string', format: 'uri' },
      credentialRequired: { type: 'boolean' },
      capabilities: { type: 'object' },
      operations: { type: 'object' },
      models: { type: 'array' },
      configurationSchema: { type: 'object' },
    },
  })
})

// Step 2 "Validate": full server-side check + compile; always HTTP 200, with
// `valid`/`error` in the body — never contacts the provider (doc 05, §2).
router.post('/admin/ai-engines/plugin-validate', requireAuth, (req, res) => {
  const pc = (req.body?.plugin_config ?? {}) as Record<string, any>
  const manifest = pc.manifest
  const invalid = (error: string) =>
    res.json({
      valid: false,
      engine_key: null,
      version: null,
      name: null,
      destination: null,
      capabilities: null,
      credential_required: false,
      models: [],
      error,
    })

  if (!manifest || typeof manifest !== 'object' || Array.isArray(manifest)) {
    return invalid('manifest must be a JSON object')
  }
  const required = [
    'manifestVersion',
    'id',
    'version',
    'name',
    'baseUrl',
    'capabilities',
    'operations',
  ]
  const missing = required.filter((k) => manifest[k] === undefined)
  if (missing.length) {
    return invalid(`manifest is missing required keys: ${missing.join(', ')}`)
  }
  const id = String(manifest.id).toLowerCase()
  if (RESERVED_ENGINE_IDS.has(id)) {
    return invalid(
      `id "${manifest.id}" is reserved for a built-in engine — choose another id`,
    )
  }
  const destination = (pc.baseUrlOverride || manifest.baseUrl) as string
  if (/^http:\/\//i.test(destination) && !pc.allowInsecureHttp) {
    return invalid('destination uses http:// — enable "Allow plain http" to use it')
  }

  res.json({
    valid: true,
    engine_key: id.replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''),
    version: String(manifest.version),
    name: String(manifest.name),
    destination,
    capabilities: summarizeCapabilities(manifest),
    credential_required: manifest.credentialRequired !== false,
    models: manifestModels(manifest),
    error: null,
  })
})

router.get('/admin/ai-engines/:engineKey', requireAuth, (req, res) => {
  const engine = aiEngines.get(req.params.engineKey)
  if (!engine) {
    return res.status(404).json({ detail: 'AI engine not found' })
  }
  res.json(engine)
})

router.put('/admin/ai-engines/:engineKey', requireAuth, (req, res) => {
  const engine = aiEngines.get(req.params.engineKey)
  if (!engine) {
    return res.status(404).json({ detail: 'AI engine not found' })
  }

  // Validate that default_model is in whitelisted_models
  const defaultModel = req.body.default_model !== undefined ? req.body.default_model : engine.default_model
  const whitelistedModels = req.body.whitelisted_models !== undefined ? req.body.whitelisted_models : engine.whitelisted_models
  
  if (defaultModel && whitelistedModels && !whitelistedModels.includes(defaultModel)) {
    return res.status(400).json({
      detail: 'The default model must be included in the whitelisted models.'
    })
  }

  // If setting this engine as the default engine (is_default: true),
  // unset all other engines as default
  if (req.body.is_default === true) {
    aiEngines.forEach((otherEngine, key) => {
      if (key !== req.params.engineKey && otherEngine.is_default) {
        aiEngines.set(key, {
          ...otherEngine,
          is_default: false,
          updated_at: new Date().toISOString(),
        })
      }
    })
  }

  const updated: AIEngineDetail = {
    ...engine,
    ...(req.body.is_enabled !== undefined && { is_enabled: req.body.is_enabled }),
    ...(req.body.whitelisted_models !== undefined && { whitelisted_models: req.body.whitelisted_models }),
    ...(req.body.default_model !== undefined && { default_model: req.body.default_model }),
    ...(req.body.is_default !== undefined && { is_default: req.body.is_default }),
    updated_at: new Date().toISOString(),
  }

  if (req.body.api_key) {
    updated.api_key_configured = true
    updated.api_key_status = 'not_validated'
    updated.api_key_preview = '...' + req.body.api_key.slice(-4)
  }

  aiEngines.set(req.params.engineKey, updated)
  res.json(updated)
})

router.post('/admin/ai-engines/:engineKey/validate', requireAuth, (req, res) => {
  const engine = aiEngines.get(req.params.engineKey)
  if (!engine) {
    return res.status(404).json({ detail: 'AI engine not found' })
  }

  if (!engine.api_key_configured) {
    return res.status(400).json({ detail: 'No API key configured for this engine' })
  }

  const updated: AIEngineDetail = {
    ...engine,
    api_key_status: 'valid',
    api_key_last_validated_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  aiEngines.set(req.params.engineKey, updated)

  res.json({
    valid: true,
    message: 'API key validated successfully',
    models_available: 15,
  })
})

// Step 4 "Test": call the provider with the saved key and endpoint, and record
// the result as the engine's key status (doc 05, §4).
router.post('/admin/ai-engines/:engineKey/test', requireAuth, (req, res) => {
  const engine = aiEngines.get(req.params.engineKey)
  if (!engine) {
    return res.status(404).json({ detail: 'AI engine not found' })
  }

  const manifest = customManifests.get(req.params.engineKey)
  const caps = (manifest?.capabilities ?? {}) as Record<string, any>
  const listsModels = Boolean(caps.modelListing)

  // Record the key status, mirroring the key-validate endpoint.
  aiEngines.set(req.params.engineKey, {
    ...engine,
    api_key_status: 'valid',
    api_key_last_validated_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })

  if (listsModels) {
    const count =
      (engine.whitelisted_models?.length || 0) > 0
        ? engine.whitelisted_models!.length
        : manifestModels(manifest ?? {}).length || 2
    return res.json({
      valid: true,
      mode: 'model_list',
      models_available: count,
      error_class: null,
    })
  }

  // No model-list operation — only the configuration was checked.
  res.json({
    valid: true,
    mode: 'configuration',
    models_available: null,
    error_class: null,
  })
})

router.get('/admin/ai-engines/:engineKey/models', requireAuth, (req, res) => {
  const engine = aiEngines.get(req.params.engineKey)
  if (!engine) {
    return res.status(404).json({ detail: 'AI engine not found' })
  }

  const modelsByEngine: Record<string, AIEngineModelsResponse['models']> = {
    openai: [
      { model_id: 'gpt-5', display_name: 'GPT 5', is_whitelisted: true, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'gpt-5-mini', display_name: 'GPT 5 Mini', is_whitelisted: true, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'gpt-4.1', display_name: 'GPT 4.1', is_whitelisted: true, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'gpt-4o-mini-search-preview', display_name: 'GPT 4o with Web Search', is_whitelisted: false, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'o3', display_name: 'O3', is_whitelisted: false, model_type: 'text_generator', capabilities: { vision: false, function_calling: true, streaming: true } },
      { model_id: 'gpt-image-2', display_name: 'GPT Image 2', is_whitelisted: true, model_type: 'image_generator', capabilities: { vision: false, function_calling: false, streaming: false } },
    ],
    anthropic: [
      { model_id: 'claude-sonnet-4-20250514', display_name: 'Claude Sonnet 4', is_whitelisted: true, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'claude-opus-4-20250514', display_name: 'Claude Opus 4', is_whitelisted: false, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'claude-3-haiku-20240307', display_name: 'Claude 3 Haiku', is_whitelisted: true, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
    ],
    google: [
      { model_id: 'gemini-2.0-flash', display_name: 'Gemini 2.0 Flash', is_whitelisted: true, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'gemini-1.5-pro', display_name: 'Gemini 1.5 Pro', is_whitelisted: true, model_type: 'text_generator', capabilities: { vision: true, function_calling: true, streaming: true } },
      { model_id: 'gemini-3-pro-image', display_name: 'Gemini 3 Pro Image (Nano Banana)', is_whitelisted: true, model_type: 'image_generator', capabilities: { vision: false, function_calling: false, streaming: false } },
      { model_id: 'gemini-3.1-flash-image', display_name: 'Gemini 3.1 Flash Image', is_whitelisted: false, model_type: 'image_generator', capabilities: { vision: false, function_calling: false, streaming: false } },
    ],
    groq: [
      { model_id: 'llama-3.3-70b-versatile', display_name: 'Llama 3.3 70B', is_whitelisted: false, capabilities: { vision: false, function_calling: true, streaming: true } },
      { model_id: 'mixtral-8x7b-32768', display_name: 'Mixtral 8x7B', is_whitelisted: false, capabilities: { vision: false, function_calling: true, streaming: true } },
    ],
    cohere: [
      { model_id: 'command-a-03-2025', display_name: 'Command A', is_whitelisted: false, model_type: 'text_generator', capabilities: { vision: false, function_calling: true, streaming: true } },
      { model_id: 'command-r-plus', display_name: 'Command R+', is_whitelisted: false, model_type: 'text_generator', capabilities: { vision: false, function_calling: true, streaming: true } },
      { model_id: 'embed-v4.0', display_name: 'Embed v4.0', is_whitelisted: false, model_type: 'text_embedder', capabilities: { vision: false, function_calling: false, streaming: false } },
    ],
  }

  res.json({
    // Every model carries its picker badges, whitelisted or not.
    models: (modelsByEngine[req.params.engineKey] || []).map((model) => {
      const specialty = specialtyFor({ ...model, key: model.model_id, name: model.display_name })
      return { ...model, specialty, price_tier: PRICE_FOR_SPECIALTY[specialty] ?? 'moderate' }
    }),
  })
})

router.put('/admin/ai-engines/:engineKey/api-key', requireAuth, (req, res) => {
  const engine = aiEngines.get(req.params.engineKey)
  if (!engine) {
    return res.status(404).json({ detail: 'AI engine not found' })
  }

  const { api_key } = req.body
  if (!api_key) {
    return res.status(400).json({ detail: 'API key is required' })
  }

  const updated: AIEngineDetail = {
    ...engine,
    api_key_configured: true,
    api_key_status: 'not_validated',
    api_key_preview: '...' + api_key.slice(-4),
    api_key_last_validated_at: null,
    updated_at: new Date().toISOString(),
  }
  aiEngines.set(req.params.engineKey, updated)
  res.json(updated)
})

router.delete('/admin/ai-engines/:engineKey/api-key', requireAuth, (req, res) => {
  const engine = aiEngines.get(req.params.engineKey)
  if (!engine) {
    return res.status(404).json({ detail: 'AI engine not found' })
  }

  const updated: AIEngineDetail = {
    ...engine,
    is_enabled: false,
    api_key_configured: false,
    api_key_status: 'not_configured',
    api_key_preview: null,
    api_key_last_validated_at: null,
    updated_at: new Date().toISOString(),
  }
  aiEngines.set(req.params.engineKey, updated)
  res.json(updated)
})

// SSO Providers
import ssoProvidersExample from '../examples/admin/sso-providers-list.response.json' with { type: 'json' }

// Mutable, in-memory copy of the fixture so create/update/delete persist for the
// life of the server session (the fixture itself stays untouched).
const ssoProviders: Record<string, unknown>[] = JSON.parse(JSON.stringify(ssoProvidersExample))

// doc 01 status + missing_fields, derived from a stored provider's config so the
// list cards and the detail dialog agree on draft / "Ready to enable" / active.
function ssoStatusFields(p: Record<string, unknown>): {
  status: 'draft' | 'configured' | 'active'
  missing_fields: string[]
} {
  const onProxy = Boolean(p.use_grengin_proxy)
  const providerKey = String(p.provider ?? p.provider_type ?? p.type ?? 'google')
  const issuerManaged = onProxy || providerKey === 'google' || providerKey === 'azure'
  const clientId = String(p.client_id ?? '')
  const hasClientId = Boolean(clientId) && clientId !== '<empty>'
  const missing_fields = [
    ...(hasClientId || onProxy ? [] : ['client_id']),
    ...(Boolean(p.client_secret) || onProxy ? [] : ['client_secret']),
    ...(!issuerManaged && !p.issuer_url ? ['issuer_url'] : []),
  ]
  const complete = missing_fields.length === 0
  return {
    status: p.is_enabled ? 'active' : complete ? 'configured' : 'draft',
    missing_fields,
  }
}

router.get('/admin/sso-providers', requireAuth, (req, res) => {
  // Attach computed status/missing_fields unless the fixture already carries them.
  const list = ssoProviders.map((p) => {
    if (p.status !== undefined) return p
    return { ...p, ...ssoStatusFields(p) }
  })
  res.json(list)
})

// Catalog that drives the Browse providers modal (API 1.0.4, doc 01). Must be
// declared before `/admin/sso-providers/:providerId` so "catalog" isn't read as
// an id. `provider_id` is filled in from what's already saved.
router.get('/admin/sso-providers/catalog', requireAuth, (_req, res) => {
  const savedId = (provider: string, onProxy: boolean) =>
    (ssoProviders.find(
      (p) =>
        String((p as Record<string, unknown>).provider) === provider &&
        Boolean((p as Record<string, unknown>).use_grengin_proxy) === onProxy,
    ) as Record<string, unknown> | undefined)?.id as string | undefined
  const entry = (
    provider: string,
    name: string,
    group: 'via_grengin' | 'direct',
    description: string,
    opts: { coming_soon?: boolean; required_fields?: string[] } = {},
  ) => ({
    provider,
    name,
    group,
    description,
    coming_soon: opts.coming_soon ?? false,
    required_fields: opts.required_fields ?? ['client_id', 'client_secret', 'issuer_url'],
    provider_id: savedId(provider, group === 'via_grengin'),
  })
  res.json({
    deployment_type: 'cloud',
    grengin_proxy_available: true,
    providers: [
      entry('google', 'Google', 'via_grengin', 'Google accounts', { required_fields: [] }),
      entry('azure', 'Microsoft', 'via_grengin', 'Work or school accounts', { required_fields: [] }),
      entry('google', 'Google', 'direct', 'Google Workspace OAuth app', { required_fields: ['client_id', 'client_secret'] }),
      entry('azure', 'Microsoft Entra ID', 'direct', 'Your Azure app registration'),
      entry('okta', 'Okta', 'direct', 'Okta OIDC app'),
      entry('keycloak', 'Keycloak', 'direct', 'Self-hosted Keycloak realm'),
      entry('oidc', 'OpenID Connect', 'direct', 'Any OIDC provider'),
      entry('saml', 'SAML 2.0', 'direct', 'Any SAML identity provider', { coming_soon: true, required_fields: [] }),
    ],
  })
})

// The redirect/callback URL to register at the identity provider (doc 01).
router.get('/admin/sso-providers/callback-url', requireAuth, (req, res) => {
  const provider = String(req.query.provider ?? 'oidc')
  const origin = String(req.query.frontend_hosted_url ?? 'https://chat.example.com')
  res.json({ redirect_url: `${origin}/auth/${provider}/callback` })
})

router.post('/admin/sso-providers', requireAuth, (req, res) => {
  // The real API's create deserializer has no `use_grengin_proxy` field and
  // returns 422 when it's sent (doc 01). A via-Grengin provider is created as a
  // draft, then switched onto the proxy with a follow-up PUT. Mirror that here
  // so the webapp can't regress to sending the flag on create.
  if ('use_grengin_proxy' in (req.body ?? {})) {
    return res.status(422).json({
      detail:
        'Failed to deserialize the JSON body into the target type: ' +
        'use_grengin_proxy: unknown field `use_grengin_proxy`, expected one of ' +
        '`provider`, `name`, `client_id`, `client_secret`, `issuer_url`, ' +
        '`redirect_url`, `frontend_hosted_url`, `tenant_id`, `allowed_domains`, ' +
        '`jit_provisioning`, `configuration`, `save_as_draft`, `use_pkce`, ' +
        '`link_by_verified_email`, `client_secret_expires_at`',
    })
  }
  const provider = {
    id: crypto.randomUUID(),
    ...req.body,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  }
  ssoProviders.push(provider)
  res.status(201).json(provider)
})

router.get('/admin/sso-providers/:providerId', requireAuth, (req, res) => {
  const provider = ssoProviders.find((p) => p.id === req.params.providerId)
  if (!provider) {
    return res.status(404).json({ detail: 'SSO provider not found' })
  }
  // Shape the stored (list-shaped) provider into the SSOProviderDetails the edit
  // modal expects: string fields wrapped as { editable, value }, plus the real
  // `jit_provisioning` flag the API returns (ENGG-525 item 7).
  const field = (value: unknown, editable = true) => ({ editable, value: String(value ?? '') })
  const p = provider as Record<string, unknown>
  const providerKey = String(p.provider ?? p.provider_type ?? p.type ?? 'google')
  const onProxy = (p.use_grengin_proxy as boolean | undefined) ?? false
  const isAzure = providerKey === 'azure'
  // The issuer is the admin's to enter for direct Keycloak/Okta/OIDC, but fixed
  // (non-editable) for Google/Microsoft and while on the proxy (doc 01).
  const issuerManaged = onProxy || providerKey === 'google' || providerKey === 'azure'
  // doc 01 status + missing_fields, derived from the stored config so the draft
  // badge and "Ready to enable" state can be exercised locally.
  const { status, missing_fields } = ssoStatusFields(p)
  res.json({
    id: p.id,
    provider: field(providerKey, false),
    name: field(p.name, !onProxy),
    client_id: field(p.client_id),
    client_secret_preview: field('••••••••', false),
    issuer_url: field(p.issuer_url ?? (issuerManaged ? 'https://accounts.google.com' : ''), !issuerManaged),
    redirect_url: field(p.redirect_url ?? 'https://chat.example.com/auth/google/callback', false),
    // Azure carries a tenant. While on the proxy it's Microsoft's `common`
    // endpoint and the API marks it non-editable (doc 08 / ENGG-556).
    ...(isAzure
      ? { tenant_id: field(onProxy ? 'common' : (p.tenant_id ?? ''), !onProxy) }
      : {}),
    allowed_domains: (p.allowed_domains as string[]) ?? [],
    is_enabled: p.is_enabled ?? true,
    jit_provisioning: (p.jit_provisioning as boolean | undefined) ?? true,
    use_grengin_proxy: onProxy,
    status,
    missing_fields,
    created_at: p.created_at ?? new Date().toISOString(),
    updated_at: p.updated_at ?? new Date().toISOString(),
  })
})

// A rich error body in the shape src/lib/api/client.ts parses (ApiError).
function richError(code: number, description: string, field?: string) {
  return {
    detail: {
      type: 'rich',
      code,
      description,
      solution: '',
      description_key: '',
      solution_key: '',
      params: field ? { field } : {},
      external_code: null,
    },
  }
}

router.put('/admin/sso-providers/:providerId', requireAuth, (req, res) => {
  const idx = ssoProviders.findIndex((p) => p.id === req.params.providerId)
  if (idx === -1) {
    return res.status(404).json({ detail: 'SSO provider not found' })
  }
  const current = ssoProviders[idx] as Record<string, unknown>
  const body = (req.body ?? {}) as Record<string, unknown>
  const providerKey = String(current.provider ?? current.provider_type ?? current.type ?? 'google')

  // ---- Grengin SSO proxy mode switch (doc 08 / ENGG-556) ----
  if (typeof body.use_grengin_proxy === 'boolean') {
    // Test hooks so the toggle's 409/503 branches can be exercised locally.
    const domains = (body.allowed_domains as string[] | undefined) ?? (current.allowed_domains as string[] | undefined) ?? []
    if (domains.includes('fail-503')) {
      return res.status(503).json(
        richError(6000, "The Grengin SSO proxy couldn't be verified. Try again shortly."),
      )
    }
    if (domains.includes('fail-409')) {
      return res.status(409).json(
        richError(6403, 'This change would leave no administrator able to sign in. Sign in with another provider first.'),
      )
    }

    if (body.use_grengin_proxy === true) {
      if (providerKey !== 'google' && providerKey !== 'azure') {
        return res.status(400).json(
          richError(6200, 'The Grengin proxy is only available for Google and Microsoft.'),
        )
      }
      const updated = {
        ...current,
        ...body,
        use_grengin_proxy: true,
        client_id: 'managed-by-grengin-proxy',
        is_enabled: body.is_enabled === false ? false : true,
        redirect_url: `https://chat.example.com/auth/${providerKey}/callback`,
        ...(providerKey === 'azure' ? { tenant_id: 'common' } : {}),
        updated_at: new Date().toISOString(),
      }
      ssoProviders[idx] = updated
      return res.json(updated)
    }

    // Turning the proxy off: can't also enable in the same call.
    if (body.is_enabled === true) {
      return res.status(400).json(
        richError(6307, 'A disabled provider with no client cannot be enabled.', 'client_id'),
      )
    }
    const updated = {
      ...current,
      ...body,
      use_grengin_proxy: false,
      client_id: '<empty>',
      is_enabled: false,
      updated_at: new Date().toISOString(),
    }
    ssoProviders[idx] = updated
    return res.json(updated)
  }

  // ---- Ordinary update. While on the proxy, the client can't be changed. ----
  if (current.use_grengin_proxy === true) {
    const incomingClientId = body.client_id as string | undefined
    if (
      typeof incomingClientId === 'string' &&
      incomingClientId !== current.client_id &&
      !body.client_secret
    ) {
      return res.status(400).json(
        richError(6307, 'Switching to your own app needs both a client ID and secret.', 'client_secret'),
      )
    }
  }

  const updated = { ...current, ...body, updated_at: new Date().toISOString() }
  ssoProviders[idx] = updated
  res.json(updated)
})

router.delete('/admin/sso-providers/:providerId', requireAuth, (req, res) => {
  const idx = ssoProviders.findIndex((p) => p.id === req.params.providerId)
  if (idx !== -1) ssoProviders.splice(idx, 1)
  res.status(204).send()
})

// Validate a direct provider's configuration before it's enabled (doc 01). The
// webapp calls this whenever a direct provider is about to be enabled and sends
// the resulting `validation_token` in the enabling PUT. Returns the shape
// ValidateSSOProviderResponse expects.
router.post('/admin/sso-providers/:providerId/validate', requireAuth, (req, res) => {
  const provider = ssoProviders.find((p) => p.id === req.params.providerId) as
    | Record<string, unknown>
    | undefined
  if (!provider) {
    return res.status(404).json({ detail: 'SSO provider not found' })
  }
  const body = (req.body ?? {}) as Record<string, unknown>
  const providerKey = String(
    provider.provider ?? provider.provider_type ?? provider.type ?? 'google',
  )
  const redirect_url =
    (body.redirect_url as string | undefined) ??
    (provider.redirect_url as string | undefined) ??
    `https://chat.example.com/auth/${providerKey}/callback`

  // Test hook: a client_id of "invalid" (or empty) fails validation so the
  // webapp's failure path can be exercised locally; no token is returned.
  const clientId = String(body.client_id ?? provider.client_id ?? '')
  if (!clientId || clientId === 'invalid') {
    return res.json({
      valid: false,
      message: 'The provider rejected the client ID or secret.',
      redirect_url,
    })
  }

  res.json({
    valid: true,
    message: 'Connection verified.',
    redirect_url,
    validation_token: crypto.randomUUID(),
    validation_token_expires_at: new Date(Date.now() + 10 * 60_000).toISOString(),
  })
})

router.post('/admin/sso-providers/:providerId/test', requireAuth, (req, res) => {
  res.json({
    success: true,
    message: 'SSO provider test successful',
    discovery_url: 'https://example.com/.well-known/openid-configuration',
    endpoints_found: {
      authorization: true,
      token: true,
      userinfo: true,
      jwks: true,
    },
  })
})

// Rate Limits
import rateLimitsExample from '../examples/admin/rate-limits-list.response.json' with { type: 'json' }

router.get('/admin/rate-limits', requireAuth, (req, res) => {
  res.json(rateLimitsExample)
})

router.post('/admin/rate-limits', requireAuth, (req, res) => {
  res.status(201).json({
    id: crypto.randomUUID(),
    ...req.body,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
})

router.put('/admin/rate-limits/:limitId', requireAuth, (req, res) => {
  res.json({
    id: req.params.limitId,
    ...req.body,
    updated_at: new Date().toISOString(),
  })
})

router.delete('/admin/rate-limits/:limitId', requireAuth, (req, res) => {
  res.status(204).send()
})

// Budgets
import budgetsExample from '../examples/admin/budgets-list.response.json' with { type: 'json' }

router.get('/admin/budgets', requireAuth, (req, res) => {
  res.json(budgetsExample)
})

router.post('/admin/budgets', requireAuth, (req, res) => {
  res.status(201).json({
    id: crypto.randomUUID(),
    ...req.body,
    created_at: new Date().toISOString(),
    updated_at: new Date().toISOString(),
  })
})

router.put('/admin/budgets/:budgetId', requireAuth, (req, res) => {
  res.json({
    id: req.params.budgetId,
    ...req.body,
    updated_at: new Date().toISOString(),
  })
})

router.delete('/admin/budgets/:budgetId', requireAuth, (req, res) => {
  res.status(204).send()
})

// Bulk user import
router.post('/admin/users/bulk', requireAuth, (req, res) => {
  res.json({
    total: 5,
    successful: 4,
    failed: 1,
    errors: [
      { row: 3, email: 'invalid@', error: 'Invalid email format' },
    ],
  })
})

// ---------------------------------------------------------------------------
// Host reconfiguration (ENGG-345) — gated on `system:maintain` in the real API.
// Mock handlers return realistic shapes for the System → Maintenance tab.
// ---------------------------------------------------------------------------

// Preflight — whether each reconfigure script exists, is executable, and can run.
router.get('/admin/reconfigure/available', requireAuth, (req, res) => {
  res.json({
    success: true,
    message: 'Reconfigure scripts inspected',
    running_as_root: false,
    sudo_available: true,
    domain: {
      script_path: '/opt/grengin/scripts/reconfigure-domain.sh',
      exists: true,
      executable: true,
      requested_use_sudo: false,
      effective_use_sudo: true,
      available: true,
      reason: null,
    },
    binaries: {
      script_path: '/opt/grengin/scripts/update-binaries.sh',
      exists: true,
      executable: true,
      requested_use_sudo: false,
      effective_use_sudo: true,
      available: true,
      reason: null,
    },
  })
})

// Change the serving domain and (re)issue TLS. Synchronous.
router.post('/admin/reconfigure/domain', requireAuth, (req, res) => {
  const { domain, ssl_mode = 'letsencrypt' } = req.body ?? {}

  if (!domain || typeof domain !== 'string') {
    return res.status(400).json({ detail: 'domain is required' })
  }

  res.json({
    success: true,
    message: `Domain reconfigured to ${domain}`,
    domain,
    ssl_mode,
    redirect_url: `https://${domain}`,
    script_path: '/opt/grengin/scripts/reconfigure-domain.sh',
    output: [
      `==> Reconfiguring domain to ${domain}`,
      `==> SSL mode: ${ssl_mode}`,
      '==> Reloading proxy configuration',
      '==> Done',
    ],
  })
})

// Pull and install new binaries. Synchronous.
router.post('/admin/reconfigure/binaries', requireAuth, (req, res) => {
  const {
    version = 'latest',
    release_base_url = null,
    arch = 'x86_64',
    update_api = true,
    update_webapp = true,
    update_installer = false,
    verify_checksums = true,
  } = req.body ?? {}

  res.json({
    success: true,
    message: `Binaries updated to ${version}`,
    version,
    release_base_url,
    arch,
    update_api,
    update_webapp,
    update_installer,
    verify_checksums,
    script_path: '/opt/grengin/scripts/update-binaries.sh',
    output: [
      `==> Fetching ${version} (${arch})`,
      '==> Verifying checksums',
      '==> Installing binaries',
      '==> Restarting services',
      '==> Done',
    ],
  })
})

export default router
