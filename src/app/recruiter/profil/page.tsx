import Link from 'next/link'
import { redirect } from 'next/navigation'
import { UserRound } from 'lucide-react'
import { getCurrentUser } from '@/lib/appwrite/auth'
import { ProfileForm } from './profile-form'
import { PasswordForm } from './password-form'

export const metadata = { title: 'Mon profil' }

// « Mon profil » du recruteur (demande du 2026-12-08) : ouvert depuis le menu du profil de la barre du site
// (« Modifier mon profil », « Changer le mot de passe » → #mot-de-passe). Même présentation que la page Organisation.

const surface = { background: 'var(--color-surface)', border: '1px solid var(--color-border)' } as const
const sectionTitle = { color: 'var(--color-text)', fontSize: '1rem', fontWeight: 600, lineHeight: 1.4 } as const

export default async function ProfilePage() {
  const user = await getCurrentUser()
  if (!user || user.role !== 'recruiter') redirect('/login')

  return (
    <div className="min-h-[calc(100vh-68px)]" style={{ background: 'var(--color-surface)' }}>
      <header className="flex items-center gap-3 min-h-16 px-4 sm:px-6 py-3" style={{ borderBottom: '1px solid var(--color-border)' }}>
        <UserRound className="h-5 w-5 shrink-0" style={{ color: 'var(--color-brand-orange)' }} aria-hidden />
        {/* Taille écrite ici : la règle globale des titres (globals.css, modèle du site) l'emporte sur les classes. */}
        <h1 style={{ color: 'var(--color-text)', fontSize: '1.125rem', fontWeight: 600, lineHeight: 1.4 }}>Mon profil</h1>
      </header>

      <div className="max-w-6xl mx-auto px-4 sm:px-6 py-6 grid gap-5 lg:grid-cols-2 items-start">
        <section className="rounded-2xl p-5 sm:p-6" style={surface} aria-labelledby="profil-infos">
          <h2 id="profil-infos" className="mb-1" style={sectionTitle}>Informations personnelles</h2>
          <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
            Votre adresse e-mail sert à vous connecter : pour la changer, faites une demande au{' '}
            <Link href="/recruiter/support" className="underline" style={{ color: 'var(--color-text)' }}>support</Link>.
          </p>
          <ProfileForm email={user.email} initial={{ firstName: user.firstName, lastName: user.lastName, phone: user.phone ?? '' }} />
        </section>

        {/* scroll-mt : la barre du site (68 px, fixe) ne recouvre pas le titre quand le menu ouvre #mot-de-passe. */}
        <section id="mot-de-passe" className="rounded-2xl p-5 sm:p-6 scroll-mt-24" style={surface} aria-labelledby="profil-mot-de-passe">
          <h2 id="profil-mot-de-passe" className="mb-1" style={sectionTitle}>Changer le mot de passe</h2>
          <p className="text-sm mb-4" style={{ color: 'var(--color-text-muted)' }}>
            Saisissez votre mot de passe actuel, puis le nouveau (8 caractères au moins).
          </p>
          <PasswordForm />
        </section>
      </div>
    </div>
  )
}
