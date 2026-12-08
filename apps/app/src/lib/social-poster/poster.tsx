import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { ImageResponse } from 'next/og'
import type { PostImage } from '../social-content'
import type { ReactElement } from 'react'
import { PANEL_TEXT_WIDTH, POSTER_HEIGHT, POSTER_WIDTH, factRows, panelTitleFontSize, posterFacts, titleFontSize, type PosterFactIcon } from './rules'

// Affiche des publications sur les réseaux (ADR 0015), dessinée par la plateforme : textes exacts (accents compris),
// couleurs de la charte. Sans logo ni nom du site : l'offre ne nomme que l'organisation qui la publie (demande du
// 2026-11-26). La scène photo (scene.ts) est facultative : sans elle, l'affiche reste complète.
// Rendu par next/og (Satori) : flexbox et positionnement absolu seulement, pas de grid.

const ANTHRACITE = '#2C2C2E'
const GOLD = '#E8A33D'

// Lues sur disque à la première affiche : next.config.ts les inclut dans la fonction de la route (outputFileTracingIncludes).
const FONT_DIR = path.join(process.cwd(), 'src', 'lib', 'social-poster', 'fonts')

type PosterFonts = NonNullable<NonNullable<ConstructorParameters<typeof ImageResponse>[1]>['fonts']>

let assets: Promise<{ fonts: PosterFonts }> | null = null

function loadAssets() {
  assets ??= (async () => {
    const font = (file: string) => readFile(path.join(FONT_DIR, file)).then(b => b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)
    const [regular, semibold, extrabold, italic] = await Promise.all([
      font('Inter-Regular.ttf'), font('Inter-SemiBold.ttf'), font('Inter-ExtraBold.ttf'), font('Inter-Italic.ttf'),
    ])
    return {
      fonts: [
        { name: 'Inter', data: regular, weight: 400 as const, style: 'normal' as const },
        { name: 'Inter', data: semibold, weight: 600 as const, style: 'normal' as const },
        { name: 'Inter', data: extrabold, weight: 800 as const, style: 'normal' as const },
        { name: 'Inter', data: italic, weight: 400 as const, style: 'italic' as const },
      ],
    }
  })().catch(err => {
    assets = null // nouvel essai à la prochaine affiche plutôt qu'un échec mémorisé
    throw err
  })
  return assets
}

/** Scène photo déjà générée (JPEG ou PNG), en data URI. */
export interface PosterScene { bytes: Uint8Array; mime: 'image/jpeg' | 'image/png' }

function Poster({ image, scene }: { image: PostImage; scene: string | null }) {
  return scene ? <PhotoPoster image={image} scene={scene} /> : <PlainPoster image={image} />
}

// Affiche avec photo (demande du 2026-12-02 : plus de lumière, de sourires, d'énergie et de couleurs attirantes, d'après
// l'affiche de référence de l'utilisateur) : photo chaude sur toute l'affiche, panneau presque noir à droite au bord en
// courbe, vague orange en bas à gauche et coin jaune en bas à droite ; dans le panneau, l'entreprise en deux tons, le
// titre en capitales penchées souligné d'un trait effilé, l'accroche, les conditions en icônes, le profil, le bouton.
// Couleurs relevées sur la référence : panneau, orange et jaune du bouton, orange de la vague, jaune du coin.
const PANEL = '#1B1F22'
const FLAME = '#F88300'
const SUN = '#FDAC03'
const EMBER = '#E9570E'
const CORNER = '#FDB400'
// Bord relevé sur la référence (2026-12-02 : « réduire le haut du panneau, plus de place pour les personnes ») : à 59 %
// de la largeur en haut, 51 % au milieu ; en bas, il s'évase vers la gauche (40 %) par-dessus la vague orange, comme sur
// la référence (« une petite courbe en bas »).
const PANEL_EDGE = 'M 635 0 C 555 300, 560 880, 540 1120 C 528 1255, 490 1325, 430 1350'
// Séparation photo / panneau (2026-12-02, d'après la première affiche de référence) : un croissant orange large en haut,
// qui s'affine jusqu'à mi-hauteur, puis un filet or sur tout le bord, plus épais en bas. Chaque forme est dessinée sous
// le panneau, qui en cache la partie droite : seule la bande entre sa courbe et la suivante reste visible.
const EDGE_CRESCENT = 'M 585 0 C 520 200, 535 450, 552 640 L 700 640 L 700 0 Z'
const EDGE_LINE = 'M 629 0 C 547 300, 548 880, 526 1120 C 512 1255, 474 1322, 414 1350 L 700 1350 L 700 0 Z'
// Texte à droite du bord, là où il est le plus à droite (haut du titre) ; l'entreprise, plus haut, est décalée en plus.
const PANEL_TEXT_LEFT = 624
const COMPANY_INDENT = 26

// Dans un <svg>, Satori ne sait dessiner que des éléments SVG écrits en clair : pas de composant React (le dessin entier
// disparaît sans erreur). Le dégradé est donc écrit dans chaque <svg>.
/** Trait effilé (fin aux bouts, épais au milieu) sous un texte, en dégradé orange → jaune, comme sur la référence. */
function Swoosh({ width }: { width: number }) {
  const id = `swoosh-${width}`
  return (
    <svg width={width} height={20} viewBox={`0 0 ${width} 20`} style={{ display: 'flex' }}>
      <defs>
        <linearGradient id={id} x1="0" y1="0" x2="1" y2="0">
          <stop offset="0%" stopColor={FLAME} />
          <stop offset="100%" stopColor={SUN} />
        </linearGradient>
      </defs>
      <path d={`M 2 17 Q ${width / 2} -6 ${width - 2} 4 Q ${width / 2} 10 2 17 Z`} fill={`url(#${id})`} />
    </svg>
  )
}

// Icônes au trait (grille 24 × 24) des conditions de l'offre, comme la ligne « IA | Recrutement | Innovation ».
const FACT_SHAPES: Record<PosterFactIcon, ReactElement[]> = {
  location: [<path key="p" d="M12 22s-7.5-6.6-7.5-12.2a7.5 7.5 0 0 1 15 0C19.5 15.4 12 22 12 22z" />, <circle key="c" cx="12" cy="9.8" r="2.8" />],
  contract: [<rect key="r" x="3" y="7" width="18" height="13" rx="2" />, <path key="h" d="M8.5 7V5.2a1.7 1.7 0 0 1 1.7-1.7h3.6a1.7 1.7 0 0 1 1.7 1.7V7" />, <path key="l" d="M3 12.5h18" />],
  remote: [<rect key="s" x="4" y="5" width="16" height="11" rx="1.5" />, <path key="b" d="M2 19.5h20" />],
  pay: [<circle key="c" cx="12" cy="12" r="9" />, <path key="e" d="M15.5 8.6a4.6 4.6 0 1 0 0 6.8" />, <path key="l" d="M7 10.6h6.2M7 13.4h6.2" />],
}

function FactIcon({ icon }: { icon: PosterFactIcon }) {
  return (
    <svg width={46} height={46} viewBox="0 0 24 24" fill="none" stroke={FLAME} strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" style={{ display: 'flex' }}>
      {FACT_SHAPES[icon]}
    </svg>
  )
}

function PhotoPoster({ image, scene }: { image: PostImage; scene: string }) {
  // Entreprise en deux tons, comme le nom de la marque sur la référence : le dernier mot en orange.
  const words = image.company.toUpperCase().split(/\s+/).filter(Boolean)
  const accent = words.length > 1 ? words.pop() ?? '' : ''
  const rows = factRows(posterFacts(image))
  const titleSize = panelTitleFontSize(image.title)
  return (
    <div style={{ width: POSTER_WIDTH, height: POSTER_HEIGHT, display: 'flex', position: 'relative', background: PANEL, fontFamily: 'Inter', color: '#FFFFFF' }}>
      {/* eslint-disable-next-line @next/next/no-img-element -- Satori (next/og) ne dessine que des <img>, pas next/image */}
      <img src={scene} alt="" width={POSTER_WIDTH} height={POSTER_HEIGHT} style={{ position: 'absolute', top: 0, left: 0, width: POSTER_WIDTH, height: POSTER_HEIGHT, objectFit: 'cover' }} />
      {/* Lueur orange en bas de la photo, au-dessus de la vague : réchauffe toute photo, même pâle. */}
      <div style={{ position: 'absolute', top: 0, left: 0, width: POSTER_WIDTH, height: POSTER_HEIGHT, display: 'flex', backgroundImage: 'linear-gradient(to top, rgba(233,87,14,0.28) 0%, rgba(233,87,14,0) 32%)' }} />
      <svg width={POSTER_WIDTH} height={POSTER_HEIGHT} viewBox={`0 0 ${POSTER_WIDTH} ${POSTER_HEIGHT}`} style={{ position: 'absolute', top: 0, left: 0 }}>
        <defs>
          <linearGradient id="wave" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor={EMBER} />
            <stop offset="100%" stopColor={FLAME} />
          </linearGradient>
          <linearGradient id="crescent" x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={FLAME} />
            <stop offset="100%" stopColor={EMBER} />
          </linearGradient>
          <linearGradient id="corner" x1="0" y1="1" x2="1" y2="0">
            <stop offset="0%" stopColor={FLAME} />
            <stop offset="100%" stopColor={CORNER} />
          </linearGradient>
        </defs>
        <path d="M 0 1130 C 170 1150, 360 1240, 520 1350 L 0 1350 Z" fill={FLAME} opacity={0.55} />
        <path d="M 0 1180 C 150 1195, 300 1270, 445 1350 L 0 1350 Z" fill="url(#wave)" />
        <path d={EDGE_CRESCENT} fill="url(#crescent)" />
        <path d={EDGE_LINE} fill={CORNER} />
        <path d={`${PANEL_EDGE} L ${POSTER_WIDTH} ${POSTER_HEIGHT} L ${POSTER_WIDTH} 0 Z`} fill={PANEL} />
        <path d="M 870 1350 C 950 1330, 1020 1300, 1080 1262 L 1080 1350 Z" fill="url(#corner)" />
      </svg>

      {/* Blocs répartis sur toute la hauteur du panneau, comme sur la référence (pas de vide sous un titre court). */}
      <div style={{ position: 'absolute', top: 0, left: PANEL_TEXT_LEFT, width: PANEL_TEXT_WIDTH, height: POSTER_HEIGHT, display: 'flex', flexDirection: 'column', justifyContent: 'space-between', padding: '76px 0 96px' }}>
        {words.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column', marginLeft: COMPANY_INDENT }}>
            <div style={{ display: 'flex', flexWrap: 'wrap', fontSize: 30, fontWeight: 800, letterSpacing: 0.5, lineHeight: 1.15 }}>
              <span style={{ marginRight: accent ? 10 : 0 }}>{words.join(' ')}</span>
              {accent && <span style={{ color: FLAME }}>{accent}</span>}
            </div>
            <div style={{ display: 'flex', marginTop: 10, marginLeft: 40 }}><Swoosh width={320} /></div>
          </div>
        )}
        <div style={{ display: 'flex', flexDirection: 'column' }}>
          {/* Capitales penchées (aucune police Inter ExtraBold italique dans le dépôt) : chaque mot incliné de 8°. Incliner
              tout le bloc décalerait chaque ligne d'autant plus vers la gauche qu'elle est basse. */}
          <div style={{ display: 'flex', flexWrap: 'wrap', fontSize: titleSize, fontWeight: 800, lineHeight: 1.04, letterSpacing: -0.5, textTransform: 'uppercase' }}>
            {image.title.split(/\s+/).filter(Boolean).map((word, i) => (
              <div key={i} style={{ display: 'flex', marginRight: Math.round(titleSize * 0.26), transform: 'skewX(-8deg)' }}>{word}</div>
            ))}
          </div>
          <div style={{ display: 'flex', marginTop: 16 }}><Swoosh width={270} /></div>
        </div>
        {image.tagline && <div style={{ display: 'flex', fontSize: 32, lineHeight: 1.28 }}>{image.tagline}</div>}
        {rows.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {rows.map((row, r) => (
              <div key={r} style={{ display: 'flex', alignItems: 'center', marginTop: r ? 20 : 0 }}>
                {row.map((fact, i) => (
                  <div key={fact.label} style={{ display: 'flex', flex: 1, alignItems: 'center' }}>
                    {i > 0 && <div style={{ display: 'flex', width: 2, height: 70, background: 'rgba(255,255,255,0.35)' }} />}
                    <div style={{ display: 'flex', flex: 1, flexDirection: 'column', alignItems: 'center', padding: '0 8px' }}>
                      <FactIcon icon={fact.icon} />
                      <div style={{ display: 'flex', marginTop: 8, fontSize: 24, fontWeight: 600, textAlign: 'center', justifyContent: 'center' }}>{fact.label}</div>
                    </div>
                  </div>
                ))}
              </div>
            ))}
          </div>
        )}
        {image.skills.length > 0 && (
          <div style={{ display: 'flex', flexDirection: 'column' }}>
            {image.skills.map(k => (
              <div key={k} style={{ display: 'flex', alignItems: 'center', marginBottom: 10 }}>
                <div style={{ display: 'flex', fontSize: 28, lineHeight: 1.25 }}>{k}</div>
                <div style={{ display: 'flex', flexShrink: 0, width: 4, height: 30, marginLeft: 12, borderRadius: 2, background: FLAME }} />
              </div>
            ))}
          </div>
        )}
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', padding: '24px 0', borderRadius: 60, backgroundImage: `linear-gradient(90deg, ${FLAME}, ${SUN})`, color: PANEL, fontSize: 32, fontWeight: 800 }}>
          Postulez en ligne
          <svg width={44} height={22} viewBox="0 0 44 22" style={{ display: 'flex', marginLeft: 16 }}>
            <path d="M 2 11 H 38 M 29 3 L 39 11 L 29 19" stroke={PANEL} strokeWidth={3.5} strokeLinecap="round" strokeLinejoin="round" fill="none" />
          </svg>
        </div>
      </div>
    </div>
  )
}

// Affiche sans photo (OpenAI indisponible, quota atteint, exemple) : textes centrés sur l'anthracite, halo or en haut.
function PlainPoster({ image }: { image: PostImage }) {
  const where = [image.company, image.location].filter(Boolean).join(' — ')
  return (
    <div style={{ width: POSTER_WIDTH, height: POSTER_HEIGHT, display: 'flex', flexDirection: 'column', alignItems: 'center', position: 'relative', background: ANTHRACITE, fontFamily: 'Inter', color: '#FFFFFF' }}>
      {/* Fond dans son propre calque : dans Satori, un enfant en position absolue subit encore le centrage du parent. */}
      <div style={{ position: 'absolute', top: 0, left: 0, width: POSTER_WIDTH, height: POSTER_HEIGHT, display: 'flex' }}>
        <div style={{ position: 'absolute', top: -260, left: 140, width: 800, height: 800, display: 'flex', borderRadius: 400, backgroundImage: 'radial-gradient(circle, rgba(232,163,61,0.28) 0%, rgba(232,163,61,0) 70%)' }} />
      </div>

      <div style={{ display: 'flex', width: 120, height: 3, marginTop: 72, background: GOLD }} />

      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', justifyContent: 'center', flexGrow: 1, width: '100%', padding: '0 80px', marginTop: 24 }}>
        <div style={{ display: 'flex', textAlign: 'center', justifyContent: 'center', fontSize: titleFontSize(image.title), fontWeight: 800, lineHeight: 1.08, letterSpacing: -1 }}>{image.title}</div>
        <div style={{ display: 'flex', width: 96, height: 6, marginTop: 26, borderRadius: 3, background: GOLD }} />
        {where && <div style={{ display: 'flex', marginTop: 26, fontSize: 36, fontWeight: 600, color: 'rgba(255,255,255,0.88)', textAlign: 'center' }}>{where}</div>}
        {image.facts.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', marginTop: 30 }}>
            {image.facts.map(f => (
              <div key={f} style={{ display: 'flex', margin: '0 8px 12px', padding: '10px 26px', borderRadius: 40, background: GOLD, color: ANTHRACITE, fontSize: 28, fontWeight: 600 }}>{f}</div>
            ))}
          </div>
        )}
        {image.skills.length > 0 && (
          <div style={{ display: 'flex', flexWrap: 'wrap', justifyContent: 'center', marginTop: 6 }}>
            {image.skills.map(k => (
              <div key={k} style={{ display: 'flex', margin: '0 7px 10px', padding: '7px 20px', borderRadius: 30, border: `2px solid ${GOLD}`, fontSize: 24, fontWeight: 600 }}>{k}</div>
            ))}
          </div>
        )}
        {image.tagline && <div style={{ display: 'flex', marginTop: 22, fontSize: 32, fontStyle: 'italic', textAlign: 'center', justifyContent: 'center', color: 'rgba(255,255,255,0.92)', lineHeight: 1.3 }}>{image.tagline}</div>}
        <div style={{ display: 'flex', marginTop: 36, marginBottom: 40, padding: '20px 46px', borderRadius: 50, background: GOLD, color: ANTHRACITE, fontSize: 30, fontWeight: 800 }}>Postulez en ligne</div>
      </div>
    </div>
  )
}

/** Affiche PNG 1080 × 1350 d'une publication (ou de l'exemple), avec la scène photo si elle existe. */
export async function renderPoster(image: PostImage, scene: PosterScene | null): Promise<Uint8Array> {
  const { fonts } = await loadAssets()
  const sceneUri = scene ? `data:${scene.mime};base64,${Buffer.from(scene.bytes).toString('base64')}` : null
  const response = new ImageResponse(<Poster image={image} scene={sceneUri} />, { width: POSTER_WIDTH, height: POSTER_HEIGHT, fonts })
  return new Uint8Array(await response.arrayBuffer())
}
