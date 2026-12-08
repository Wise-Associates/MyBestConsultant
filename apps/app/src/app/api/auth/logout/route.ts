import { NextResponse, type NextRequest } from 'next/server'
import { createSessionClient } from '@mbc/core/appwrite/client'
import { sessionCookieDeletionsFor } from '@mbc/core/appwrite/auth'
import { SESSION_COOKIE } from '@mbc/core/session-cookies'
import { originOf } from '@mbc/core/zones'

// Déconnexion, depuis app et depuis www (barre du site, back-office ; ADR 0068, phase 4) : www n'a pas la session et ne
// peut pas la révoquer, d'où une route d'app que les deux appellent par un formulaire POST. Révoque la session Appwrite,
// efface session, rôle et cookie d'identité (chacun avec son domaine), puis mène à la connexion.
export async function POST(request: NextRequest) {
  // Formulaires des deux applications seulement : une autre page (autre site, autre sous-domaine) ne déconnecte personne.
  const allowed = [process.env.NEXT_PUBLIC_APP_URL, process.env.NEXT_PUBLIC_WEB_URL].filter((url): url is string => !!url).map(originOf)
  const origin = request.headers.get('origin')
  if (!origin || !allowed.includes(origin)) return new NextResponse('Origine refusée', { status: 403 })

  const token = request.cookies.get(SESSION_COOKIE)?.value
  if (token) {
    try {
      await createSessionClient(token).account.deleteSession('current')
    } catch (err) {
      // Session déjà expirée ou révoquée, ou Appwrite injoignable : les cookies sont effacés quand même.
      console.warn('[auth] déconnexion : session Appwrite non révoquée :', err instanceof Error ? err.message : err)
    }
  }

  // 303 : la page de connexion est demandée en GET après le POST du formulaire.
  const response = NextResponse.redirect(new URL('/login', process.env.NEXT_PUBLIC_APP_URL), 303)
  for (const { name, value, options } of sessionCookieDeletionsFor()) response.cookies.set(name, value, options)
  return response
}
