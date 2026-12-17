'use client'

import { useActionState } from 'react'
import { lookupRagIdsAction, type RagLookupState } from './actions'

const SOURCE_LABEL = { candidat: 'Base candidats', chasseur: 'Profil de chasseur', vivier: 'Vivier' } as const

export function RagLookupForm() {
  const [state, action, pending] = useActionState<RagLookupState, FormData>(lookupRagIdsAction, {})
  const results = state.results ?? []
  const missing = results.filter(r => 'notFound' in r).length

  return (
    <div className="flex flex-col gap-5">
      <form action={action} className="flex flex-col gap-3 rounded-xl border border-admin-line bg-admin-panel p-4">
        <label htmlFor="rag-ids" className="text-[13px] font-semibold text-admin-fg">Identifiants RAG</label>
        <textarea id="rag-ids" name="ids" rows={6} required spellCheck={false} autoComplete="off"
          placeholder={'cv6520512f5f88d539634c9b284bd6e2c9\ncv8fd76760f50a98a89d08c82dd543c3c9'}
          className="w-full rounded-lg border border-admin-line-strong bg-admin-panel px-3 py-2 font-mono text-[13px] text-admin-fg placeholder:text-admin-fg-subtle focus-visible:outline-2 focus-visible:outline-admin-fg" />
        <div className="flex flex-wrap items-center gap-3">
          <button type="submit" disabled={pending} aria-busy={pending}
            className="h-9 px-4 rounded-lg text-[13px] font-semibold bg-admin-fg text-admin-panel cursor-pointer disabled:opacity-60 disabled:cursor-wait focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-admin-fg">
            {pending ? 'Recherche…' : 'Retrouver les CV'}
          </button>
          {state.error && <p role="alert" className="text-[13px] font-medium" style={{ color: '#b91c1c' }}>{state.error}</p>}
        </div>
      </form>

      {results.length > 0 && (
        <section aria-labelledby="rag-results" className="rounded-xl border border-admin-line bg-admin-panel overflow-hidden">
          <h2 id="rag-results" className="px-4 py-3 text-[13px] font-semibold text-admin-fg border-b border-admin-line">
            {results.length - missing} CV retrouvés sur {results.length}{missing > 0 && ` · ${missing} introuvables (CV supprimé, ou identifiant d'une autre clé)`}
          </h2>
          <div className="overflow-x-auto">
            <table className="w-full text-[13px]">
              <thead>
                <tr className="text-left text-admin-fg-muted border-b border-admin-line">
                  <th scope="col" className="px-4 py-2 font-medium">#</th>
                  <th scope="col" className="px-4 py-2 font-medium">Identifiant</th>
                  <th scope="col" className="px-4 py-2 font-medium">Personne</th>
                  <th scope="col" className="px-4 py-2 font-medium">Origine</th>
                  <th scope="col" className="px-4 py-2 font-medium">CV</th>
                </tr>
              </thead>
              <tbody>
                {results.map((r, i) => (
                  <tr key={r.ragId} className="border-b border-admin-line last:border-0 align-top">
                    <td className="px-4 py-2 text-admin-fg-muted">{i + 1}</td>
                    <td className="px-4 py-2 font-mono text-admin-fg-muted whitespace-nowrap">{r.ragId}</td>
                    {'notFound' in r ? (
                      <td colSpan={3} className="px-4 py-2 text-admin-fg-muted">Introuvable</td>
                    ) : (<>
                      <td className="px-4 py-2 text-admin-fg font-medium">{[r.firstName, r.lastName].filter(Boolean).join(' ') || 'Sans nom'}</td>
                      <td className="px-4 py-2 text-admin-fg">
                        {SOURCE_LABEL[r.source]}
                        {r.organisation && <> · {r.organisationHref
                          ? <a href={r.organisationHref} className="underline">{r.organisation}</a>
                          : r.organisation}</>}
                      </td>
                      <td className="px-4 py-2">
                        {r.cvHref
                          ? <a href={r.cvHref} target="_blank" rel="noopener noreferrer" className="underline text-admin-fg">Ouvrir le CV</a>
                          : <span className="text-admin-fg-muted">—</span>}
                      </td>
                    </>)}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </div>
  )
}
