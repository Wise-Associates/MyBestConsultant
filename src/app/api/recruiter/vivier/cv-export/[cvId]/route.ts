import { NextRequest } from 'next/server'
import { downloadSavedVivierExport, generateVivierExport, recruiterGenerationScope, sessionRecruiter } from '@/lib/cv-export/http'

// Export d'un CV du vivier au format de l'ESN (ADR 0016) : mêmes conditions que la CV Thèque recruteur (modèle de
// l'organisation, abonnement actif, adresse e-mail vérifiée, quota du jour partagé) ; tout recruteur de l'organisation
// exporte un CV de ses viviers ou retélécharge ses versions, comme il le voit dans les viviers partagés (ADR 0066).
export const maxDuration = 300

export async function POST(req: NextRequest, { params }: { params: Promise<{ cvId: string }> }) {
  const startedAt = Date.now()
  const current = await sessionRecruiter()
  if ('denied' in current) return current.denied
  const generation = await recruiterGenerationScope(current)
  if ('denied' in generation) return generation.denied
  return generateVivierExport(req, (await params).cvId, current.tenantId, generation.scope, startedAt)
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ cvId: string }> }) {
  const current = await sessionRecruiter()
  if ('denied' in current) return current.denied
  return downloadSavedVivierExport(req, (await params).cvId, current.tenantId)
}
