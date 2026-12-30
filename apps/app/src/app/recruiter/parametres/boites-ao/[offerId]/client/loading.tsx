import { DossierSkeleton } from '@/components/ao/ao-client-dossier'

export default function Loading() {
  return (
    <div className="admin-light min-h-full px-4 sm:px-8 py-8">
      <div className="@container"><DossierSkeleton /></div>
    </div>
  )
}
