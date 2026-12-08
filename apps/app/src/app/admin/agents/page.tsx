import { redirect } from 'next/navigation'
import { ExternalLink, Images, Mail, MailCheck, PenLine, Send, ShieldCheck, Target, Telescope, TriangleAlert } from 'lucide-react'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { AdminPageHeader } from '@/components/admin/admin-page-header'
import { AGENTS_LINK_MINUTES, agentsDashboardLink } from '@/lib/agents-dashboard'

// Le lien est signé à chaque affichage et ne vaut qu'une heure : jamais mis en cache.
export const dynamic = 'force-dynamic'

// Couleurs du back-office sombre écrites dans la page, comme les autres pages admin (ia-consommation/usage-view.tsx).
const CARD = { background: 'rgba(255,255,255,0.04)', border: '1px solid rgba(255,255,255,0.08)' }
const MUTED = 'rgba(255,255,255,0.65)'
const ICON = 'rgba(147,197,253,0.9)'
// Taille écrite en style : la règle globale `h2` de globals.css (hors couche) l'emporte sur les classes Tailwind.
const H2 = { fontSize: '0.875rem', lineHeight: '1.25rem', fontWeight: 600 }

const STEPS = [
  { icon: PenLine, title: 'Les agents préparent', text: 'Étude, plan, contenus et brouillons de publication.' },
  { icon: MailCheck, title: 'Un responsable valide', text: 'Il reçoit chaque publication par e-mail et la valide ou la refuse.' },
  { icon: Send, title: 'La publication part', text: 'À l’heure prévue, seulement si elle a été validée.' },
]

const AGENTS = [
  { icon: Telescope, title: 'Analyse concurrentielle', text: 'Concurrents, forces, faiblesses et façons de se démarquer.' },
  { icon: Target, title: 'Marketing', text: 'Plan d’actions sur 90 jours, revu chaque mois avec les chiffres.' },
  { icon: Images, title: 'Création de contenu', text: 'Carrousels, vidéos et textes aux couleurs de MyBestConsultant.' },
  { icon: ShieldCheck, title: 'Publication validée', text: 'Rien ne part sur les réseaux sans validation.' },
  { icon: Mail, title: 'Prospection', text: 'Campagnes d’e-mails préparées ; l’envoi reste humain.' },
]

const NOT_READY: Record<'not_configured' | 'invalid_url' | 'short_secret', string> = {
  not_configured: 'Le tableau de bord n’est pas encore relié : WISE_AGENTS_URL et WISE_DASHBOARD_SECRET_MBC manquent dans les réglages du serveur.',
  invalid_url: 'WISE_AGENTS_URL doit être l’adresse https du serveur Wise, sans chemin (exemple : https://agents.wise-associates.fr).',
  short_secret: 'WISE_DASHBOARD_SECRET_MBC est trop court (32 caractères au moins) : le serveur Wise refuserait le lien.',
}

export default async function AdminAgentsPage() {
  // Le layout vérifie déjà le rôle ; la page le vérifie aussi, car elle signe un accès au tableau de bord.
  const user = await getCurrentUser()
  if (!user || user.role !== 'admin') redirect('/login')

  const link = agentsDashboardLink(
    { WISE_AGENTS_URL: process.env.WISE_AGENTS_URL, WISE_DASHBOARD_SECRET_MBC: process.env.WISE_DASHBOARD_SECRET_MBC },
    new Date(),
  )

  return (
    <div className="min-h-full p-4 md:p-8 space-y-6 max-w-5xl" style={{ color: 'rgba(255,255,255,0.87)' }}>
      <AdminPageHeader title="Agents IA" description="Études, plan, contenus et publications préparés par les agents de Wise" />

      <section className="rounded-2xl p-5 md:p-6 flex flex-col md:flex-row md:items-center gap-5"
        style={{ background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.14)' }} aria-labelledby="agents-board">
        <div className="flex-1 min-w-0">
          <h2 id="agents-board" className="text-white" style={{ fontSize: '1.125rem', lineHeight: '1.6rem', fontWeight: 600 }}>
            Tableau de bord des agents
          </h2>
          <p className="text-sm mt-1" style={{ color: MUTED }}>
            Ce qui attend une décision, les chiffres des réseaux, le plan en cours et les publications prévues.
          </p>
        </div>
        {link.ok ? (
          <div className="flex flex-col items-start md:items-end gap-2 shrink-0">
            <a href={link.url} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold no-underline transition-opacity hover:opacity-90 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-white"
              style={{ background: 'white', color: '#0B1D51' }}>
              Ouvrir le tableau de bord
              <ExternalLink className="h-4 w-4" aria-hidden />
            </a>
            <span className="text-xs" style={{ color: MUTED }}>Lien personnel valable {AGENTS_LINK_MINUTES} minutes</span>
          </div>
        ) : (
          <p role="status" className="flex gap-2 items-start text-sm rounded-xl px-4 py-3 md:max-w-md"
            style={{ color: '#fde68a', background: 'rgba(253,230,138,0.08)', border: '1px solid rgba(253,230,138,0.3)' }}>
            <TriangleAlert className="h-4 w-4 shrink-0 mt-0.5" aria-hidden />
            {NOT_READY[link.reason]}
          </p>
        )}
      </section>

      <section aria-labelledby="agents-flow">
        <h2 id="agents-flow" className="text-white mb-3" style={H2}>Comment ça marche</h2>
        <ol className="grid grid-cols-1 md:grid-cols-3 gap-3 list-none p-0">
          {STEPS.map(({ icon: Icon, title, text }, i) => (
            <li key={title} className="rounded-2xl p-4 flex gap-3" style={CARD}>
              <span className="w-8 h-8 shrink-0 rounded-full flex items-center justify-center text-xs font-bold tabular-nums"
                style={{ background: 'rgba(147,197,253,0.15)', color: ICON }} aria-hidden>{i + 1}</span>
              <div className="min-w-0">
                <p className="text-sm font-semibold text-white flex items-center gap-2">
                  <Icon className="h-4 w-4" style={{ color: ICON }} aria-hidden />{title}
                </p>
                <p className="text-xs mt-1" style={{ color: MUTED }}>{text}</p>
              </div>
            </li>
          ))}
        </ol>
      </section>

      <section aria-labelledby="agents-list">
        <h2 id="agents-list" className="text-white mb-3" style={H2}>Les agents</h2>
        <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 list-none p-0">
          {AGENTS.map(({ icon: Icon, title, text }) => (
            <li key={title} className="rounded-2xl p-4" style={CARD}>
              <p className="text-sm font-semibold text-white flex items-center gap-2">
                <Icon className="h-4 w-4" style={{ color: ICON }} aria-hidden />{title}
              </p>
              <p className="text-xs mt-1" style={{ color: MUTED }}>{text}</p>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}
