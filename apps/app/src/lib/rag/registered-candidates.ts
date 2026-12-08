import { Query, type Models, type Users } from 'node-appwrite'

// Candidats inscrits par eux-mêmes (ADR 0069) : leur compte de connexion existe, est bien celui du profil (`userId`) et a
// un mot de passe. L'inscription crée toujours un compte avec mot de passe (auth.ts, createUserAccountAndProfile) ;
// « Ajouter dans le funnel » crée, pour le CV du vivier d'une organisation, un compte sans mot de passe et un profil
// candidat qui ne s'en distingue pas autrement (matching-actions.ts, resolveCandidateFromVivier). Mesure sur DEV
// (2026-12-09) : 52 profils candidats sur 181 sans mot de passe. Pas de marqueur « server-only » : chargé aussi par
// scripts/cv-profiles.mts.

const str = (v: unknown) => (typeof v === 'string' ? v : '')

/** Identifiants des profils (`users`) dont le compte de connexion a un mot de passe ; lus par e-mail, 100 à la fois. Une lecture impossible remonte. */
export async function registeredCandidateIds(users: Pick<Users, 'list'>, profiles: Models.Document[]): Promise<Set<string>> {
  const emails = [...new Set(profiles.map(p => str(p.email)).filter(Boolean))]
  const withPassword = new Set<string>()
  for (let i = 0; i < emails.length; i += 100) {
    const found = await users.list([Query.equal('email', emails.slice(i, i + 100)), Query.limit(100)])
    for (const u of found.users) if (u.passwordUpdate) withPassword.add(u.$id)
  }
  return new Set(profiles.filter(p => withPassword.has(str(p.userId))).map(p => p.$id))
}
