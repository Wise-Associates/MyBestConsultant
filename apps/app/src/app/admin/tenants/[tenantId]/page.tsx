import { notFound } from 'next/navigation'
import { isDocumentId } from '@mbc/core/appwrite/document-id'
import { requireAdmin } from '@mbc/core/appwrite/auth'
import { isAdminAuditConfigured, listAudit, pendingOrgDeletion, type AuditEntry } from '@/lib/admin/audit-store'
import { loadOrgAdminView } from '@/lib/admin/org-admin'
import { orgDeletionPreview, type OrgDeletionPreview } from '@/lib/admin/org-deletion'
import { DeletionPanel } from './deletion-panel'
import { OrgDetail } from './org-detail'

// Fiche d'une organisation dans l'admin (ADR 0073) : informations, membres, suspension, suppression définitive, journal.
export const dynamic = 'force-dynamic'

export default async function AdminTenantPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const admin = await requireAdmin()
  const { tenantId } = await params
  if (!isDocumentId(tenantId)) notFound()
  const view = await loadOrgAdminView(tenantId)
  if (!view) notFound()
  let audit: AuditEntry[] | null = null
  let auditError = ''
  if (isAdminAuditConfigured()) {
    try {
      audit = await listAudit({ entityId: tenantId, limit: 30 })
    } catch (err) {
      console.error('[admin] journal de l\'organisation illisible', tenantId, err instanceof Error ? err.message : String(err))
      auditError = 'Journal illisible pour le moment.'
    }
  }
  // Aperçu de la suppression (une trentaine de comptages, Stripe) seulement une fois l'organisation suspendue ou la
  // suppression commencée : il n'a pas d'usage avant.
  let preview: OrgDeletionPreview | null = null
  let previewError = ''
  try {
    if (view.details.suspendedAt !== null || await pendingOrgDeletion(tenantId)) preview = await orgDeletionPreview(admin.userId, tenantId)
  } catch (err) {
    console.error('[admin] aperçu de la suppression illisible', tenantId, err instanceof Error ? err.message : String(err))
    previewError = 'Aperçu de la suppression illisible pour le moment (base ou Stripe injoignable) : rechargez la page.'
  }
  return (
    <OrgDetail view={view} audit={audit} auditError={auditError}
      deletion={<DeletionPanel tenantId={tenantId} suspended={view.details.suspendedAt !== null} preview={preview} previewError={previewError} />} />
  )
}
