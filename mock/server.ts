// SPDX-FileCopyrightText: 2026 Perter Technology Solutions Private Limited
// SPDX-License-Identifier: Apache-2.0

import express from 'express'
import cors from 'cors'
import { seedData } from './lib/store.js'
import { emptyWorkspace } from './lib/emptyWorkspace.js'
import authRoutes from './routes/auth.js'
import chatRoutes from './routes/chat.js'
import artifactsRoutes from './routes/artifacts.js'
import filesRoutes from './routes/files.js'
import settingsRoutes from './routes/settings.js'
import userRoutes from './routes/user.js'
import healthRoutes from './routes/health.js'
import modelsRoutes from './routes/models.js'
import adminRoutes from './routes/admin.js'
import analyticsRoutes from './routes/analytics.js'
import onboardingRoutes from './routes/onboarding.js'
import integrationsRoutes from './routes/integrations.js'
import projectsRoutes from './routes/projects.js'
import skillsRoutes from './routes/skills.js'
import mcpServersRoutes from './routes/mcpServers.js'
import rolePromptsRoutes from './routes/rolePrompts.js'
import auditLogsRoutes from './routes/auditLogs.js'
import promptMetricsRoutes from './routes/promptMetrics.js'
import discoveryRoutes from './routes/discovery.js'
import connectorsRoutes from './routes/connectors.js'
import sharesRoutes from './routes/shares.js'

// Seed initial data
seedData()

const app = express()

// Enable CORS
app.use(cors())
app.use(express.json({ limit: '50mb' }))
app.use(express.urlencoded({ limit: '50mb', extended: true }))

// Microsoft sign-in: answer as a brand-new, empty workspace
app.use(emptyWorkspace)

// Mount routes
app.use(authRoutes)
// Shares before chat so /chat/:id/shares is never shadowed by /chat/:id.
app.use(sharesRoutes)
app.use(chatRoutes)
app.use(artifactsRoutes)
app.use(filesRoutes)
app.use(settingsRoutes)
app.use(userRoutes)
app.use(healthRoutes)
app.use(modelsRoutes)
app.use(adminRoutes)
app.use(analyticsRoutes)
app.use(onboardingRoutes)
app.use(integrationsRoutes)
app.use(projectsRoutes)
app.use(skillsRoutes)
app.use(mcpServersRoutes)
app.use(rolePromptsRoutes)
app.use(auditLogsRoutes)
app.use(promptMetricsRoutes)
app.use(discoveryRoutes)
app.use(connectorsRoutes)

// Fallback 404 handler - always returns JSON
app.use((req, res) => {
  res.status(404).json({ detail: 'Not Found' })
})

const PORT = process.env.PORT || 3000
const HOST = process.env.HOST || 'localhost'

app.listen(PORT, () => {
  console.log(`🚀 Grengin Mock API Server v1.2.0`)
  console.log(`   Running at http://${HOST}:${PORT}`)
  console.log('')
  console.log('Auth endpoints:')
  console.log(`  POST /auth/login              - Password login`)
  console.log(`  POST /auth/refresh            - Refresh token`)
  console.log(`  POST /auth/logout             - Logout (auth required)`)
  console.log(`  GET  /auth/:provider          - SSO init (google, azure, keycloak)`)
  console.log(`  *    /auth/:provider/callback - SSO callback (GET/POST)`)
  console.log('')
  console.log('Core endpoints:')
  console.log(`  GET  /health       - Health check`)
  console.log(`  GET  /models       - List AI models`)
  console.log(`  GET  /me           - Current user (auth required)`)
  console.log(`  *    /chat/*       - Chat endpoints (auth required)`)
  console.log(`  *    /files/*      - File endpoints (auth required)`)
  console.log(`  *    /settings     - Settings (auth required)`)
  console.log('')
  console.log('Admin endpoints:')
  console.log(`  *    /admin/ai-engines/*      - AI engine management`)
  console.log(`  *    /admin/departments/*     - Department hierarchy (v1.2)`)
  console.log(`  *    /admin/users/*           - User management`)
  console.log(`  *    /admin/sso-providers/*   - SSO configuration`)
  console.log(`  *    /admin/rate-limits/*     - Rate limit management`)
  console.log(`  *    /admin/budgets/*         - Budget management`)
  console.log(`  *    /admin/role-prompts/*    - Role-based prompt library`)
  console.log(`  *    /admin/audit-logs/*      - Compliance audit log`)
  console.log('')
  console.log('🔑 Demo credentials: admin@grengin.com / Demo123456!@')
  console.log('💡 Use "Bearer <token>" for authentication')
})
