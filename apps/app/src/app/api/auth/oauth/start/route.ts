import { randomBytes } from 'node:crypto'
import { NextResponse, type NextRequest } from 'next/server'
import { getOAuthUrl } from '@/lib/appwrite/oauth'
import { OAUTH_STATE_COOKIE, OAUTH_STATE_MAX_AGE_SECONDS, isOAuthProvider } from '@/lib/oauth-state'

// Départ d'une connexion Google / LinkedIn (boutons des pages de connexion et d'inscription) : valeur tirée au hasard,
// gardée dans un cookie de ce navigateur et mise dans l'adresse de retour (src/lib/oauth-state.ts), puis Appwrite.
const APP_ORIGIN = process.env.NEXT_PUBLIC_APP_URL ?? 'https://mybestconsultant.fr'

export async function GET(request: NextRequest) {
  const provider = request.nextUrl.searchParams.get('provider')
  if (!isOAuthProvider(provider)) return NextResponse.redirect(new URL('/login?error=oauth', APP_ORIGIN))

  const state = randomBytes(32).toString('base64url')
  const response = NextResponse.redirect(getOAuthUrl(provider, APP_ORIGIN, state))
  response.cookies.set(OAUTH_STATE_COOKIE, state, {
    httpOnly: true,
    secure: APP_ORIGIN.startsWith('https:'),
    // Envoyé au retour d'Appwrite (navigation GET de premier niveau) ; nom d'hôte d'app seul ; seulement aux routes OAuth.
    sameSite: 'lax',
    path: '/api/auth/oauth',
    maxAge: OAUTH_STATE_MAX_AGE_SECONDS,
  })
  return response
}
