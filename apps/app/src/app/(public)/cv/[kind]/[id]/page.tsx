import { notFound, redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { loadCvLinkSource } from '@/lib/rag/cv-link-store'
import { cvFileHref } from '@/lib/rag/rag-links'

export const metadata = { title: 'CV | MyBestConsultant', robots: { index: false } }

// Lien d'un CV donné par l'API RAG (`url` de GET /api/rag/cvs) : ouvre le fichier d'origine à un recruteur ou à l'admin
// connecté qui y a droit (cvFileHref). Un CV supprimé, d'une autre organisation ou un lien faux donnent la même page
// (not-found.tsx) : elle ne dit pas si le CV existe.
export default async function CvLinkPage({ params }: { params: Promise<{ kind: string; id: string }> }) {
  const { kind, id } = await params
  // Identifiant Appwrite seulement : le SDK le colle dans l'adresse sans l'encoder (« ../ » lirait une autre collection).
  if ((kind !== 'candidate' && kind !== 'vivier') || !isDocumentId(id)) notFound()

  const user = await getCurrentUser()
  if (!user) redirect(`/login?redirect=/cv/${kind}/${id}`)

  const cv = await loadCvLinkSource(kind, id)
  const href = cv && cvFileHref(user, cv)
  if (!href) notFound()
  redirect(href)
}
