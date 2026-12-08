import { JobPage, jobPageMetadata } from '@mbc/ui/jobs/job-page'

export async function generateMetadata({ params }: { params: Promise<{ id: string }> }) {
  return jobPageMetadata((await params).id)
}

// Page d'une offre, servie par les deux applications (ADR 0068 ; code dans packages/ui/src/jobs). Sans fenêtre
// « Postuler » ici : le candidat connecté est envoyé vers la même offre sur app.
export default async function JobDetailPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params
  return <JobPage id={id} />
}
