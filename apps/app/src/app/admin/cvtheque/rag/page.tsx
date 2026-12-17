import { redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import { RAG_LOOKUP_MAX } from '@/lib/rag/rag-id-lookup'
import { RagLookupForm } from './rag-lookup-form'

// Identifiants RAG → CV, pour l'admin seulement (ADR 0069, addendum du 2026-12-17). La recherche elle-même revérifie
// l'appelant (Server Action) ; le layout et cette page ne protègent que l'affichage.
export default async function AdminRagLookupPage() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'admin') redirect('/login')
  return (
    <div className="admin-light min-h-full bg-admin-bg">
      <AdminPageHeader title="CV Thèque · Identifiants RAG" description="Retrouver le CV d'un résultat du matching RAG"
        back={{ href: '/admin/cvtheque', label: 'CV Thèque' }} />
      <main className="max-w-5xl mx-auto px-4 sm:px-8 py-6 flex flex-col gap-5">
        <p className="text-sm text-admin-fg-muted max-w-3xl">
          Le système de matching ne connaît les CV que par un identifiant anonyme (« cv » suivi de 32 caractères). Collez-en
          jusqu&apos;à {RAG_LOOKUP_MAX}, un par ligne ou séparés par des espaces : la page donne le nom de la personne et
          l&apos;origine du CV. Ces noms ne doivent pas repartir vers le système de matching.
        </p>
        <RagLookupForm />
      </main>
    </div>
  )
}
