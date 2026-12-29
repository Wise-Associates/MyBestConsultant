import { after, before, describe, it } from 'node:test'
import assert from 'node:assert/strict'
import type { ClassifiedKind } from '@/lib/appwrite/cv-classifications'
import { startFakeAppwrite, type FakeDocument } from '@/lib/appwrite/fake-appwrite'

// Fiches relues en base : droits du recruteur au moment de l'affichage. Noms et organisations fictifs.

const link = (kind: string, id: string) => `[CV 1](https://app.example.test/cv/${kind}/${id})`

describe('loadCvCards', () => {
  let appwrite: Awaited<ReturnType<typeof startFakeAppwrite>>
  let store: typeof import('./cv-cards-store')

  before(async () => {
    const rows: FakeDocument[] = []
    appwrite = await startFakeAppwrite({
      USERS: [
        { $id: 'c1', role: 'candidate', firstName: 'Marie', lastName: 'Exemple', cvFileId: 'f1' },
        { $id: 'c2', role: 'candidate', firstName: 'Refus', lastName: 'Exemple', cvFileId: 'f2', optedOutOfOutreach: true },
      ],
      VIVIER_CVS: [
        { $id: 'v1', tenantId: 'org1', candidateName: 'Zoé Test', cvFileId: 'f3' },
        { $id: 'v2', tenantId: 'org1', candidateName: '', fileName: 'cv.pdf', cvFileId: 'f4-nouveau' },
        { $id: 'v3', tenantId: 'org2', candidateName: 'Autre Organisation', cvFileId: 'f5' },
      ],
      CV_CLASSIFICATIONS: rows,
    }, [])
    const { classificationId } = await import('@/lib/appwrite/cv-classifications')
    const classify = (kind: ClassifiedKind, sourceId: string, fileId: string, summary: string) =>
      rows.push({ $id: classificationId(kind, sourceId), sourceKey: `f:${fileId}`, data: JSON.stringify({ roles: ['Data engineer'], summary }) })
    classify('candidate', 'c1', 'f1', 'Résumé de Marie.')
    classify('vivier', 'v1', 'f3', 'Résumé de Zoé.')
    classify('vivier', 'v2', 'f4', 'Ancien CV.')
    store = await import('./cv-cards-store')
  })
  after(() => appwrite.close())

  const titles = async (viewer: { role: string; tenantId?: string }, ...answers: string[]) =>
    (await store.loadCvCards(viewer, answers)).map(cards => cards.map(card => [card.title, card.details?.text]))

  it('donne les fiches de chaque réponse ; le résumé d\'un fichier remplacé n\'est pas repris', async () => {
    assert.deepEqual(await titles({ role: 'recruiter', tenantId: 'org1' }, `${link('vivier', 'v1')} ${link('candidate', 'c1')}`, 'Aucun CV.', link('vivier', 'v2')), [
      [['Zoé Test', 'Résumé de Zoé.'], ['Marie Exemple', 'Résumé de Marie.']],
      [],
      [['cv.pdf', 'Pas encore disponible pour ce CV.']],
    ])
  })

  it('tait un CV d\'une autre organisation, supprimé, ou d\'un candidat qui refuse le contact', async () => {
    const answers = [link('vivier', 'v3'), link('vivier', 'supprime'), link('candidate', 'c2')]
    assert.deepEqual(await titles({ role: 'recruiter', tenantId: 'org1' }, ...answers), [[], [], []])
  })

  it('un recruteur sans organisation ne voit que la base candidats ; un candidat, rien', async () => {
    const answers = [link('vivier', 'v1'), link('candidate', 'c1')]
    assert.deepEqual((await titles({ role: 'recruiter' }, ...answers)).map(cards => cards.length), [0, 1])
    assert.deepEqual(await titles({ role: 'candidate', tenantId: 'org1' }, ...answers), [[], []])
  })

  it('base illisible : lève, pour que la fenêtre le dise', async () => {
    appwrite.state.failure = 'panne'
    await assert.rejects(store.loadCvCards({ role: 'recruiter', tenantId: 'org1' }, [link('candidate', 'c1')]))
    appwrite.state.failure = null
  })
})
