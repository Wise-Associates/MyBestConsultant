import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import path from 'node:path'

// Tâches planifiées du VPS : la crontab, la liste acceptée par mbc-cron.sh et les routes doivent rester d'accord. Une tâche
// oubliée dans l'un des trois échoue en silence chaque nuit (la purge des données d'Apollo manquait en production, 2026-12-16).
// Tests lancés depuis apps/app ; deploy/ est à la racine du dépôt (ADR 0068).
const read = (file: string) => readFileSync(path.join(process.cwd(), '..', '..', file), 'utf8')
const planned = [...read('deploy/crontab').matchAll(/^[^#\n]*mbc-cron\.sh (\S+)$/gm)].map(m => m[1])
const accepted = /case \$job in\n\s*([^)]+)\) ;;/.exec(read('deploy/mbc-cron.sh'))?.[1].split('|').map(j => j.trim()) ?? []

describe('tâches planifiées', () => {
  it('chaque tâche de la crontab est acceptée par mbc-cron.sh et a sa route', () => {
    assert.ok(planned.length > 0 && accepted.length > 0)
    for (const job of planned) {
      assert.ok(accepted.includes(job), `${job} refusée par mbc-cron.sh`)
      assert.ok(existsSync(path.join(process.cwd(), 'src/app/api/cron', job, 'route.ts')), `${job} sans route`)
    }
  })

  it('chaque tâche de vercel.json est aussi planifiée sur le VPS', () => {
    const { crons } = JSON.parse(read('apps/app/vercel.json')) as { crons: { path: string }[] }
    for (const { path: route } of crons) assert.ok(planned.includes(route.replace('/api/cron/', '')), `${route} absente de deploy/crontab`)
  })
})
