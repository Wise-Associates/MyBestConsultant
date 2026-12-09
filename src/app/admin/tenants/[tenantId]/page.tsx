import { notFound } from 'next/navigation'
import { isDocumentId } from '@/lib/ao/access'
import { requireAdmin } from '@/lib/appwrite/auth'
import { isAdminAuditConfigured, listAudit, type AuditEntry } from '@/lib/admin/audit-store'
import { loadOrgAdminView } from '@/lib/admin/org-admin'
import { OrgDetail } from './org-detail'

// Fiche d'une organisation dans l'admin (ADR 0073) : informations, membres, suspension, journal.
export const dynamic = 'force-dynamic'

export default async function AdminTenantPage({ params }: { params: Promise<{ tenantId: string }> }) {
  await requireAdmin()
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
  return <OrgDetail view={view} audit={audit} auditError={auditError} />
}
