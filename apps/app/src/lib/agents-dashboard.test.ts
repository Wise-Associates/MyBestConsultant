import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'crypto'
import { agentsDashboardLink } from './agents-dashboard'

const secret = 's'.repeat(32)
const now = new Date('2026-12-14T09:00:00Z')

describe('lien du tableau de bord des agents IA (serveur Wise)', () => {
  it('signe un lien d\'une heure pour MBC, au format que vérifie le serveur Wise', () => {
    const link = agentsDashboardLink({ WISE_AGENTS_URL: 'https://agents.exemple.test', WISE_DASHBOARD_SECRET_MBC: secret }, now)
    assert.ok(link.ok)
    const url = new URL(link.url)
    assert.equal(url.origin + url.pathname, 'https://agents.exemple.test/dashboard')
    const [payload, signature] = url.searchParams.get('t')!.split('.')
    assert.deepEqual(JSON.parse(Buffer.from(payload!, 'base64url').toString('utf8')), {
      aud: 'dashboard',
      product: 'mbc',
      expiresAt: now.getTime() / 1000 + 3600,
    })
    assert.equal(signature, createHmac('sha256', secret).update(`dashboard.${payload}`).digest('base64url'))
    assert.equal(link.expiresAt.toISOString(), '2026-12-14T10:00:00.000Z')
  })

  it('ne fait aucun lien sans réglage, avec un secret court ou une adresse non https', () => {
    const reason = (env: Parameters<typeof agentsDashboardLink>[0]) => {
      const link = agentsDashboardLink(env, now)
      return link.ok ? 'ok' : link.reason
    }
    assert.equal(reason({}), 'not_configured')
    assert.equal(reason({ WISE_AGENTS_URL: 'https://agents.exemple.test' }), 'not_configured')
    assert.equal(reason({ WISE_AGENTS_URL: 'https://agents.exemple.test', WISE_DASHBOARD_SECRET_MBC: 'court' }), 'short_secret')
    assert.equal(reason({ WISE_AGENTS_URL: 'http://agents.exemple.test', WISE_DASHBOARD_SECRET_MBC: secret }), 'invalid_url')
    assert.equal(reason({ WISE_AGENTS_URL: 'https://agents.exemple.test/mcp', WISE_DASHBOARD_SECRET_MBC: secret }), 'invalid_url')
    assert.equal(reason({ WISE_AGENTS_URL: 'pas une adresse', WISE_DASHBOARD_SECRET_MBC: secret }), 'invalid_url')
    assert.equal(reason({ WISE_AGENTS_URL: 'http://127.0.0.1:8787', WISE_DASHBOARD_SECRET_MBC: secret }), 'ok')
  })
})
