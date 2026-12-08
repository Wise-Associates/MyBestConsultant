import { NextResponse, type NextRequest } from 'next/server'
import { ROLE_COOKIE, SESSION_COOKIE } from '@mbc/core/session-cookies'

// Ménage des cookies de session posés par www avant la séparation (ADR 0068, phase 4). Depuis, la session reste sur app
// (www ne lit que le cookie d'identité) : un cookie de session reçu ici est un ancien, encore porteur d'un secret de
// session ; il est effacé (attribut Domain absent : seul le cookie de ce nom d'hôte). Seulement quand
// IDENTITY_COOKIE_DOMAIN est définie (production) : en local, localhost vaut pour tous les ports et ce cookie est celui
// d'app. Les sessions elles-mêmes sont fermées côté Appwrite à la mise en ligne (ADR, phase 5).
// À retirer 30 jours après la mise en ligne de la séparation (durée de vie des anciens cookies).
export function proxy(request: NextRequest) {
  const response = NextResponse.next()
  if (!process.env.IDENTITY_COOKIE_DOMAIN) return response
  for (const name of [SESSION_COOKIE, ROLE_COOKIE]) {
    if (request.cookies.has(name)) response.cookies.delete(name)
  }
  return response
}

export const config = {
  // Pages et actions ; ni fichiers statiques de Next ni fichiers de public/ (un point dans le dernier segment).
  matcher: ['/((?!_next/static|_next/image|.*\\.[a-zA-Z0-9]+$).*)'],
}
