import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

// Points de signal au moteur de matching (ADR 0090) : tout fichier qui écrit un CV, une offre ou un appel d'offres le signale
// (signalMatching), ou figure ici avec la raison. Un nouveau point d'écriture sans signal ne serait connu du moteur qu'à sa
// synchronisation complète. Le test compte, il ne lit pas le code : il ne voit pas une écriture dont la collection est passée
// en paramètre (purges d'org-deletion.ts et de repo.ts), ni un signal du mauvais document (matching-signal-calls.test.ts).
const ROOT = fileURLToPath(new URL('../../../../', import.meta.url))
const SOURCES = ['apps/app/src', 'apps/web/src', 'packages/core/src', 'packages/ui/src']
const WRITE = /\.(?:create|update|upsert|delete)Documents?\(\s*DB_ID,\s*COLLECTIONS\.(?:USERS|VIVIER_CVS|CV_CLASSIFICATIONS|JOBS|AO_OFFERS|AO_OFFER_DETAILS)\b/g
const SIGNAL = /\bsignalMatching\(/g

/** Écritures et signaux de chaque fichier. Moins de signaux que d'écritures : les autres ne changent rien de ce que l'API RAG expose. */
const WITH_SIGNAL: Record<string, { writes: number; signals: number }> = {
  'apps/app/src/app/(public)/desabonnement/actions.ts': { writes: 1, signals: 1 },
  'apps/app/src/app/admin/cvtheque/actions.ts': { writes: 1, signals: 1 },
  'apps/app/src/app/admin/jobs/actions.ts': { writes: 2, signals: 2 },
  'apps/app/src/app/admin/linkedin/actions.ts': { writes: 3, signals: 3 },
  'apps/app/src/app/api/cron/deactivate-expired-jobs/route.ts': { writes: 1, signals: 1 },
  'apps/app/src/app/candidate/dashboard/actions.ts': { writes: 3, signals: 2 }, // CV déposé : un seul signal, une fois classé
  'apps/app/src/app/recruiter/import/actions.ts': { writes: 2, signals: 2 },
  'apps/app/src/lib/admin-job.ts': { writes: 1, signals: 1 },
  'apps/app/src/lib/admin/account-admin.ts': { writes: 1, signals: 1 },
  'apps/app/src/lib/admin/org-deletion.ts': { writes: 3, signals: 2 },
  'apps/app/src/lib/ao/repo.ts': { writes: 11, signals: 6 }, // non exposés : nombre de sources, affectation, sourcing
  'apps/app/src/lib/ao/sync.ts': { writes: 0, signals: 1 }, // e-mail repris : ses clients cités et sa date limite
  'apps/app/src/lib/appwrite/cv-classifications.ts': { writes: 4, signals: 2 }, // création ou remplacement : un seul signal
  'apps/app/src/lib/vivier-profile.ts': { writes: 1, signals: 1 },
  'packages/core/src/appwrite/jobs.ts': { writes: 4, signals: 4 },
}

const SCORES = 'scores seulement, que l\'API RAG n\'expose pas'
const BY_CLASSIFICATION = 'signalé par la classification du CV (saveClassification, deleteClassification)'
const NOT_A_CV = 'compte sans CV exposé : recruteur, membre d\'une équipe ou profil tout juste créé'
const WITHOUT_SIGNAL: Record<string, string> = {
  'apps/app/src/app/admin/linkedin-posts/actions.ts': 'date de publication LinkedIn, non exposée',
  'apps/app/src/lib/linkedin-publish.ts': 'date de publication LinkedIn, non exposée',
  'apps/app/src/lib/recruiter-assignment.ts': 'recruteur affecté, non exposé',
  'apps/app/src/lib/criteria-rescore.ts': SCORES,
  'apps/app/src/lib/matching-core.ts': SCORES,
  'apps/app/src/lib/vivier-offer-scoring.ts': SCORES,
  'apps/app/src/lib/appwrite/vivier-offer-matches.ts': SCORES,
  'apps/app/src/lib/vivier-profile-queue-store.ts': 'état de la file des profils, non exposé',
  'apps/app/src/lib/candidate-vivier-store.ts': BY_CLASSIFICATION,
  'apps/app/src/app/recruiter/vivier/actions.ts': BY_CLASSIFICATION,
  'apps/app/src/lib/admin/account-deletion.ts': BY_CLASSIFICATION,
  'apps/app/src/app/api/apply/route.ts': 'CV du profil remplacé sans être classé : l\'API RAG ne l\'expose plus, le signaler retirerait le candidat plus tôt',
  'apps/app/src/lib/hunter.ts': 'profils de chasseurs, jamais exposés',
  'apps/app/src/app/hunter/actions.ts': 'coordonnées d\'un chasseur, jamais exposées',
  'apps/app/src/app/recruiter/pipeline/[jobId]/matching-actions.ts': 'compte sans mot de passe créé depuis un vivier, non exposé',
  'apps/app/src/app/recruiter/profil/actions.ts': NOT_A_CV,
  'apps/app/src/lib/team.ts': NOT_A_CV,
  'apps/app/src/lib/appwrite/oauth.ts': NOT_A_CV,
  'packages/core/src/appwrite/auth.ts': NOT_A_CV,
}

const count = (source: string, pattern: RegExp) => source.match(pattern)?.length ?? 0
const found = SOURCES.flatMap(dir => readdirSync(join(ROOT, dir), { recursive: true, encoding: 'utf8' }).map(file => join(ROOT, dir, file)))
  .filter(file => /\.tsx?$/.test(file) && !/\.test\.tsx?$/.test(file) && !file.endsWith(join('src', 'matching-signal.ts')))
  .map(file => {
    const source = readFileSync(file, 'utf8')
    return { file: relative(ROOT, file).split(sep).join('/'), writes: count(source, WRITE), signals: count(source, SIGNAL) }
  })
  .filter(({ writes, signals }) => writes || signals)

describe('points de signal au moteur de matching', () => {
  it('tout fichier qui écrit un CV, une offre ou un appel d\'offres le signale, ou dit pourquoi non', () => {
    const silent = found.filter(({ file, signals }) => !signals && !(file in WITHOUT_SIGNAL)).map(f => f.file)
    assert.deepEqual(silent, [], 'ajoutez signalMatching (packages/core/src/matching-signal.ts) après l\'écriture, ou une raison dans WITHOUT_SIGNAL')
  })

  it('aucune écriture ajoutée ni aucun signal retiré sans vérification', () => {
    const signalling = Object.fromEntries(found.filter(f => f.signals).map(({ file, writes, signals }) => [file, { writes, signals }]))
    assert.deepEqual(signalling, WITH_SIGNAL, 'vérifiez que chaque écriture exposée par l\'API RAG est signalée, puis mettez WITH_SIGNAL à jour')
  })

  it('les exceptions écrivent encore ces documents', () => {
    const writing = new Set(found.filter(f => f.writes).map(f => f.file))
    assert.deepEqual(Object.keys(WITHOUT_SIGNAL).filter(file => !writing.has(file) || file in WITH_SIGNAL), [])
  })
})
