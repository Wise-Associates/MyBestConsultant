import { permanentRedirect, redirect } from 'next/navigation'
import { webHref } from '@mbc/core/site-zone'
import { encodePathSegment } from '@mbc/core/zones'

// Pages construites dans l'admin (/<slug>) : servies par www (ADR 0068). Toute page de premier niveau d'app a sa propre
// route, qui passe avant celle-ci ; les autres adresses du site public sont renvoyées par next.config.ts.
// Permanente en production seulement : un navigateur garde une redirection permanente sans limite (localhost compris).
export default async function WebPageRedirect({ params, searchParams }: {
  params: Promise<{ slug: string }>
  searchParams: Promise<Record<string, string | string[] | undefined>>
}) {
  const [{ slug }, query] = await Promise.all([params, searchParams])
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(query)) {
    for (const v of Array.isArray(value) ? value : value === undefined ? [] : [value]) search.append(key, v)
  }
  // Next donne le segment encodé (« caf%C3%A9 ») : ne pas l'encoder une seconde fois.
  const target = webHref(`/${encodePathSegment(slug)}${search.size > 0 ? `?${search}` : ''}`)
  if (process.env.NODE_ENV === 'production') permanentRedirect(target)
  redirect(target)
}
