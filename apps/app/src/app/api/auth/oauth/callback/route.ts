import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@mbc/core/appwrite/client'
import { getOrCreateUserProfile, sessionCookieWritesFor } from '@mbc/core/appwrite/auth'
import { enrichCandidateFromProvider, type OAuthProvider } from '@/lib/appwrite/oauth'
import { OAUTH_STATE_COOKIE, OAUTH_STATE_PARAM, oauthStateMatches } from '@/lib/oauth-state'
import { DASHBOARD_BY_ROLE } from '@/lib/dashboard-routes'
import type { UserRole } from '@mbc/core/types'

// Landing point after a Google/LinkedIn OAuth2 token flow (see getOAuthUrl). Appwrite
// appends userId+secret on success; we exchange them for a real session server-side —
// same pattern as email/password login — so mbc-session/mbc-role get set consistently.
// Redirections construites sur l'adresse publique du site (celle que la page de connexion donne à Appwrite comme
// retour), jamais sur req.url : derrière Caddy, le serveur standalone écoute sur HOSTNAME=0.0.0.0 (Dockerfile) et
// req.url vaut http://0.0.0.0:3000/… — après une inscription Google, compte et session étaient créés mais le
// navigateur partait vers 0.0.0.0 (retour d'un utilisateur du 2026-11-14).
const APP_ORIGIN = process.env.NEXT_PUBLIC_APP_URL ?? 'https://mybestconsultant.fr'

export async function GET(req: NextRequest) {
  const userId = req.nextUrl.searchParams.get('userId')
  const secret = req.nextUrl.searchParams.get('secret')
  if (!userId || !secret) {
    return NextResponse.redirect(new URL('/login?error=oauth', APP_ORIGIN))
  }
  // Retour d'une connexion lancée depuis ce navigateur (src/lib/oauth-state.ts) ; sinon, lien préparé par un tiers.
  if (!oauthStateMatches(req.nextUrl.searchParams.get(OAUTH_STATE_PARAM), req.cookies.get(OAUTH_STATE_COOKIE)?.value)) {
    console.warn('[auth] retour OAuth refusé : état absent ou différent de celui du départ')
    const refused = new URL('/login', APP_ORIGIN)
    refused.searchParams.set('error', 'oauth')
    refused.searchParams.set('reason', 'Connexion expirée ou commencée dans un autre navigateur : recommencez.')
    return NextResponse.redirect(refused)
  }

  try {
    // Must use an API-key client: per Appwrite's Session model docs, the `secret`
    // field — the only reason we call this endpoint — is only ever populated
    // "if the request was made with an API key". The guest client used here
    // originally always got secret: "", so the cookie was set but empty.
    const { account } = createAdminClient()
    const session = await account.createSession(userId, secret)
    const profile = await getOrCreateUserProfile(session.userId)
    const role = (profile.role as UserRole) ?? 'candidate'

    let enrichDiag: string | null = null
    if (role === 'candidate' && (session.provider === 'google' || session.provider === 'linkedin')) {
      enrichDiag = await enrichCandidateFromProvider(session.provider as OAuthProvider, profile.$id, session.providerAccessToken)
    }

    // Set cookies directly on the redirect response rather than via next/headers'
    // cookies() — that draft doesn't reliably attach to a manually-built
    // NextResponse.redirect() in a Route Handler, which was silently dropping the
    // session cookie (login "succeeded" but the very next request came back
    // unauthenticated).
    const dashboardUrl = new URL(DASHBOARD_BY_ROLE[role] ?? '/candidate/dashboard', APP_ORIGIN)
    // Temporary: shows exactly why the LinkedIn/Google photo import did or didn't
    // run, visible right in the address bar after login — remove once confirmed.
    if (enrichDiag) dashboardUrl.searchParams.set('_enrich', enrichDiag)
    const response = NextResponse.redirect(dashboardUrl)
    // Mêmes cookies que la connexion par mot de passe (portée partagée par www et app : ADR 0068).
    for (const { name, value, options } of sessionCookieWritesFor(session, role)) response.cookies.set(name, value, options)
    response.cookies.set(OAUTH_STATE_COOKIE, '', { path: '/api/auth/oauth', maxAge: 0 })
    return response
  } catch (err) {
    // Temporary: surface the real reason in the redirect so we can tell apart a
    // rejected token exchange from a profile/cookie failure during live testing.
    const reason = err instanceof Error ? err.message : 'unknown'
    const failUrl = new URL('/login', APP_ORIGIN)
    failUrl.searchParams.set('error', 'oauth')
    failUrl.searchParams.set('reason', reason.slice(0, 200))
    return NextResponse.redirect(failUrl)
  }
}
