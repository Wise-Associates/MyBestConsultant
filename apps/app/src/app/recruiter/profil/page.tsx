import Link from 'next/link'
import { redirect } from 'next/navigation'
import { UserRound } from 'lucide-react'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { readTenantDetails } from '@mbc/core/appwrite/tenant-details'
import { isEmailSenderConfigured, readEmailSender, type EmailSenderView } from '@/lib/ao/email-sender'
import { ProfileForm } from './profile-form'
import { PasswordForm } from './password-form'
import { EmailSenderForm } from './email-sender-form'
import { PAGE_WIDTH } from '@/components/recruiter/page-width'

export const metadata = { title: 'Mon profil' }

// « Mon profil » du recruteur (demande du 2026-12-08) : ouvert depuis le menu du profil de la barre du site
// (« Modifier mon profil ») ; le mot de passe se change ici. Même présentation que la page Organisation.

const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const
const sectionTitle = { color: 'var(--color-text)', fontSize: '1rem', fontWeight: 600, lineHeight: 1.4 } as const

export default async function ProfilePage() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter') redirect('/login')
  // Boîte d'envoi des e-mails aux clients des AO (ADR 0080) : pour une organisation à qui l'admin a ouvert la fiche du
  // client, ou pour retirer une boîte enregistrée avant sa fermeture. Lue à part : son échec n'empêche pas le reste.
  let emailSender: { enabled: boolean; sender: EmailSenderView | null } | 'error' | null = null
  if (isEmailSenderConfigured() && user.tenantId) {
    try {
      const [details, sender] = await Promise.all([readTenantDetails(user.tenantId), readEmailSender(user.userId, user.tenantId)])
      if (details.aoClientLookup || sender) emailSender = { enabled: details.aoClientLookup, sender }
    } catch (err) {
      console.error('[profil] boîte d’envoi illisible', err instanceof Error ? err.message : String(err))
      emailSender = 'error'
    }
  }

  return (
    <div className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-surface)' }}>
      <header className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <UserRound className="h-5 w-5 shrink-0" style={{ color: 'var(--color-brand-orange)' }} aria-hidden />
        {/* Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes. */}
        <h1 style={{ color: 'var(--color-text)', fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.4 }}>Mon profil</h1>
      </header>

      <div className={`${PAGE_WIDTH} py-6 grid gap-5 lg:grid-cols-2 items-start`}>
        <section className="rounded-2xl p-5 sm:p-6" style={surface} aria-labelledby="profil-infos">
          <h2 id="profil-infos" className="mb-1" style={sectionTitle}>Informations personnelles</h2>
          <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
            Votre adresse e-mail sert à vous connecter : pour la changer, faites une demande au{' '}
            <Link href="/recruiter/support" className="underline" style={{ color: 'var(--color-text)' }}>support</Link>.
          </p>
          <ProfileForm email={user.email} initial={{ firstName: user.firstName, lastName: user.lastName, phone: user.phone ?? '' }} />
        </section>

        <section className="rounded-2xl p-5 sm:p-6" style={surface} aria-labelledby="profil-mot-de-passe">
          <h2 id="profil-mot-de-passe" className="mb-1" style={sectionTitle}>Changer le mot de passe</h2>
          <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
            Saisissez votre mot de passe actuel, puis le nouveau (8 caractères au moins).
          </p>
          <PasswordForm />
        </section>

        {emailSender && (
          <section id="envoi-ao" className="rounded-2xl p-5 sm:p-6 lg:col-span-2 scroll-mt-24" style={surface} aria-labelledby="profil-envoi-ao">
            <h2 id="profil-envoi-ao" className="mb-1" style={sectionTitle}>Envoi des e-mails aux clients des appels d’offres</h2>
            <p className="text-sm mb-4 max-w-3xl" style={{ color: 'var(--color-text-muted)' }}>
              Depuis la page d’un appel d’offres, l’e-mail proposé au client part de votre boîte, à votre nom, sans passer par votre
              messagerie ; une copie est déposée dans vos messages envoyés. Les réponses du client vous arrivent directement.
            </p>
            {emailSender === 'error'
              ? <p role="alert" className="text-sm" style={{ color: '#b91c1c' }}>Boîte d’envoi illisible pour le moment : rechargez la page dans quelques instants.</p>
              : <EmailSenderForm initial={emailSender.sender} defaultAddress={user.email} enabled={emailSender.enabled} />}
          </section>
        )}
      </div>
    </div>
  )
}
