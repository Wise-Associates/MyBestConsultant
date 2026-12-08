import 'server-only'
import { ImageResponse } from 'next/og'
import { isAllowedLogoUrl, sniffLogoFormat, logoDataUri, MAX_LOGO_BYTES } from '@mbc/core/og-logo'

// Image d'aperçu des liens partagés (LinkedIn, X, Slack, WhatsApp…), produite par le serveur Next.js :
// les réseaux ne vont jamais chercher le logo sur Appwrite eux-mêmes, ils reçoivent un PNG servi par
// www.mybestconsultant.fr (fichiers opengraph-image.tsx des routes).
// Carré et petit : LinkedIn affiche alors l'image en vignette à gauche du titre et du site (demande du
// 2026-11-30) ; une image large (1200 × 630) deviendrait une bannière au-dessus du titre.

export const OG_SIZE = { width: 400, height: 400 }

// Couleur de la marque (AGENTS.md : anthracite). L'image n'est pas une page : les variables CSS
// du thème du site n'y existent pas.
const ANTHRACITE = '#2C2C2E'

const LOGO_TIMEOUT_MS = 5_000

// Le seul logo des aperçus, sur toutes les pages (demande du 2026-12-01 : « only this logo on every publication
// in LinkedIn ») : ni logo d'entreprise, ni couverture de page employeur, ni logo de l'en-tête du site.
// Remplacer le fichier dans Appwrite garde l'adresse ; changer de fichier = changer cette adresse.
const PREVIEW_LOGO_URL =
  'https://appwrite.mybestconsultant.fr/v1/storage/buckets/logos/files/6afeb628c8387366db94/view?project=bestconsultant'
const PREVIEW_NAME = 'MyBestConsultant'

/**
 * Télécharge le logo (Appwrite du site seulement) et le rend dessinable. `null` quand il n'y en a pas,
 * qu'il est refusé ou illisible : l'image écrit alors le nom du site. Un échec est journalisé (adresse
 * du logo seulement, publique) : un logo qui ne s'affiche plus dans les aperçus doit se voir dans les logs.
 */
async function loadLogo(url: string | undefined): Promise<string | null> {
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

/** Logo seul, centré sur fond blanc ; sans logo lisible, le nom écrit à sa place. */
function renderLogo(opts: { logo: string | null; name: string }): ImageResponse {
  return new ImageResponse(
    (
      <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', background: '#FFFFFF', color: ANTHRACITE }}>
        {opts.logo ? (
          // eslint-disable-next-line @next/next/no-img-element -- rendu Satori (ImageResponse), pas une page
          <img src={opts.logo} alt="" width={320} height={320} style={{ objectFit: 'contain' }} />
        ) : (
          <div style={{ display: 'flex', fontSize: 34, lineHeight: 1.2, textAlign: 'center', padding: 24, maxWidth: '100%' }}>{clip(opts.name, 40)}</div>
        )}
      </div>
    ),
    OG_SIZE,
  )
}

/** Image d'aperçu de toutes les pages : le logo de la plateforme, ou son nom s'il est illisible. */
export async function renderPreviewLogo(): Promise<ImageResponse> {
  return renderLogo({ logo: await loadLogo(PREVIEW_LOGO_URL), name: PREVIEW_NAME })
}
