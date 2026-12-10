import { SectionPageSkeleton } from '@/components/recruiter/page-skeletons'

// Vivier d'une offre : sa page garde le bandeau et la liste des rubriques (le loading.tsx du dossier parent dessine
// celle de /recruiter/vivier, qui n'en a plus).
export default function Loading() {
  return <SectionPageSkeleton />
}
