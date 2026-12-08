import { JobPage, jobPageMetadata } from '@mbc/ui/jobs/job-page'
import { ApplyModal } from './apply-modal'

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return jobPageMetadata((await params).id)
}

// Page d'une offre, servie par les deux applications (ADR 0068 ; code dans packages/ui/src/jobs). Ici seulement, la
// fenêtre « Postuler », ouverte d'emblée quand la page de l'offre sur www y envoie un candidat connecté (?postuler=1).
export default async function JobDetailPage({ params, searchParams }: {
  params: Promise<{ id: string }>
  searchParams: Promise<{ postuler?: string }>
}) {
  const [{ id }, { postuler }] = await Promise.all([params, searchParams])
  return <JobPage id={id} applyWindow={props => <ApplyModal {...props} defaultOpen={postuler === '1'} />} />
}
