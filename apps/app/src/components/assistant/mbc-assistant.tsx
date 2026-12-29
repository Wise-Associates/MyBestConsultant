import { siteUrls } from '@mbc/core/site-zone'
import { ASSISTANT_RETENTION_DAYS, ASSISTANT_SAVED_RETENTION_MONTHS, isAssistantApiOn, isAssistantEnabled } from '@/lib/assistant/host'
import { isPersonSearchConfigured } from '@/lib/rag/rag-auth'
import { MbcAssistantChat } from './mbc-assistant-chat'

/** Aide seule (modèle de Config IA) : questions d'utilisation. */
const WELCOME_HELP = {
  candidate: 'Posez votre question sur l’utilisation de MyBestConsultant : profil, CV, recherche d’offres, candidatures, entretiens, support…',
  recruiter: 'Posez votre question sur l’utilisation de MyBestConsultant : annonces, candidats, pipeline, entretiens, équipe, abonnement…',
} as const

/** API de l'assistant (ADR 0086) : aussi les offres et, pour un recruteur, les CV. */
const WELCOME_SEARCH = {
  candidate: 'Posez votre question sur l’utilisation de MyBestConsultant, ou demandez-moi de chercher des offres : « Quelles offres de data engineer en télétravail ? »',
  recruiter: 'Posez votre question sur l’utilisation de MyBestConsultant, ou demandez-moi de chercher et de compter des CV et des offres : « Combien de CV de développeurs Java en Île-de-France ? »',
} as const

/** Recherche d'un CV par nom (ADR 0091), quand elle est réglée : recruteurs seulement. */
const WELCOME_BY_NAME = ' Vous pouvez aussi nommer une personne : « Que sait faire Marie Exemple ? »'

/**
 * Assistant IA des espaces candidat et recruteur (module src/assistant, branché par src/lib/assistant). Affiché si
 * l'assistant est activé et l'adresse e-mail vérifiée (le bandeau de vérification invite déjà à le faire). Le rôle ne
 * sert qu'au texte d'accueil : les actions et la route revérifient l'utilisateur à chaque appel.
 */
export function MbcAssistant({ role, verified }: { role: keyof typeof WELCOME_HELP; verified: boolean }) {
  if (!verified || !isAssistantEnabled()) return null
  const byName = role === 'recruiter' && isPersonSearchConfigured() ? WELCOME_BY_NAME : ''
  const welcome = isAssistantApiOn() ? WELCOME_SEARCH[role] + byName : WELCOME_HELP[role]
  return (
    <div className="mbc-assistant">
      <MbcAssistantChat welcome={welcome} retentionDays={ASSISTANT_RETENTION_DAYS} savedRetentionMonths={ASSISTANT_SAVED_RETENTION_MONTHS}
        linkOrigins={Object.values(siteUrls())} />
    </div>
  )
}
