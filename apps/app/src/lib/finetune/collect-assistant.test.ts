import { it } from 'node:test'
import assert from 'node:assert/strict'
import { recentTurnsQueries } from './collect-assistant'

it('l\'affinage ne lit que les questions des 30 derniers jours, même dans une discussion enregistrée', () => {
  const [recent] = recentTurnsQueries(new Date('2026-12-28T00:00:00.000Z')).map(q => JSON.parse(q))
  assert.deepEqual(recent, { method: 'greaterThanEqual', attribute: '$createdAt', values: ['2026-11-28T00:00:00.000Z'] })
})
