import 'server-only'
import { ImageResponse } from 'next/og'
import { isAllowedLogoUrl, sniffLogoFormat, logoDataUri, MAX_LOGO_BYTES, SITE_URL } from './og-logo'

// Image d'aperçu des liens partagés (LinkedIn, X, Slack, WhatsApp…), produite par le serveur Next.js :
// les réseaux ne vont jamais chercher le logo sur Appwrite eux-mêmes, ils reçoivent un PNG 1200 × 630
// servi par www.mybestconsultant.fr (fichiers opengraph-image.tsx des routes).

export const OG_SIZE = { width: 1200, height: 630 }

// Couleurs de la marque (AGENTS.md : anthracite + orange). L'image n'est pas une page : les variables CSS
// du thème du site n'y existent pas.
const ANTHRACITE = '#2C2C2E'
const ORANGE = '#F97316'
const MUTED = '#6B6B70'
const HAIRLINE = '#E5E5E7'

const LOGO_TIMEOUT_MS = 5_000

/**
 * Télécharge le logo (Appwrite du site seulement) et le rend dessinable. `null` quand il n'y en a pas,
 * qu'il est refusé ou illisible : l'image écrit alors le nom du site. Un échec est journalisé (adresse
 * du logo seulement, publique) : un logo qui ne s'affiche plus dans les aperçus doit se voir dans les logs.
 */
export async function loadLogo(url: string | undefined): Promise<string | null> {
  if (!url) return null
  if (!isAllowedLogoUrl(url, process.env.APPWRITE_ENDPOINT)) {
    console.warn(`[og-image] logo ignoré (hors de l'Appwrite du site) : ${url}`)
    return null
  }
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(LOGO_TIMEOUT_MS), next: { revalidate: 3600 } })
    if (!res.ok) throw new Error(`HTTP ${res.status}`)
    const announced = Number(res.headers.get('content-length') ?? 0)
    if (announced > MAX_LOGO_BYTES) throw new Error(`trop lourd (${announced} octets)`)
    const bytes = new Uint8Array(await res.arrayBuffer())
    if (bytes.byteLength > MAX_LOGO_BYTES) throw new Error(`trop lourd (${bytes.byteLength} octets)`)
    const format = sniffLogoFormat(bytes)
    if (!format) throw new Error('format non pris en charge (PNG, JPEG, GIF ou SVG attendu)')
    return logoDataUri(bytes, format)
  } catch (err) {
    console.warn(`[og-image] logo illisible, nom du site affiché à la place : ${url} — ${err instanceof Error ? err.message : String(err)}`)
    return null
  }
}

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, ' ').trim()
  return clean.length > max ? clean.slice(0, max - 1).trimEnd() + '…' : clean
}

export function renderPreview(opts: {
  logo: string | null
  /** Écrit à la place du logo quand il manque. */
  name: string
  title: string
  subtitle?: string
}): ImageResponse {
  const domain = new URL(SITE_URL).host.replace(/^www\./, '')
  const title = clip(opts.title, 110)
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', flexDirection: 'column', background: '#FFFFFF', color: ANTHRACITE }}>
        <div style={{ height: 10, width: '100%', background: ORANGE, display: 'flex' }} />
        <div style={{ flex: 1, display: 'flex', flexDirection: 'column', padding: '56px 80px 48px' }}>
          <div style={{ height: 140, display: 'flex', alignItems: 'center' }}>
            {opts.logo ? (
              // eslint-disable-next-line @next/next/no-img-element -- rendu Satori (ImageResponse), pas une page
              <img src={opts.logo} alt="" width={460} height={140} style={{ objectFit: 'contain', objectPosition: 'left center' }} />
            ) : (
              <div style={{ fontSize: 52, letterSpacing: -1, display: 'flex' }}>{clip(opts.name, 40)}</div>
            )}
          </div>
          <div style={{ flex: 1, display: 'flex', flexDirection: 'column', justifyContent: 'center' }}>
            <div style={{ fontSize: title.length > 60 ? 52 : 64, lineHeight: 1.15, display: 'flex' }}>{title}</div>
            {opts.subtitle ? (
              <div style={{ fontSize: 30, color: MUTED, marginTop: 20, display: 'flex' }}>{clip(opts.subtitle, 90)}</div>
            ) : null}
          </div>
          <div style={{ display: 'flex', alignItems: 'center', borderTop: `1px solid ${HAIRLINE}`, paddingTop: 24, fontSize: 26, color: MUTED }}>
            <div style={{ width: 12, height: 12, borderRadius: 6, background: ORANGE, marginRight: 14, display: 'flex' }} />
            {domain}
          </div>
        </div>
      </div>
    ),
    OG_SIZE,
  )
}
