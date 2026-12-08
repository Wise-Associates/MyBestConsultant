'use client'

import { useState } from 'react'
import { Check, CheckCircle2, ChevronDown, ChevronUp, Copy, ExternalLink, RefreshCw, XCircle } from 'lucide-react'

// Outils de configuration réservés aux développeurs : affichés seulement en développement local, ou en production
// quand la variable SOCIAL_DEV_TOOLS vaut 1. Les clients ne voient jamais ce bloc (ni son code : il n'est envoyé au
// navigateur que lorsqu'il est affiché).

const card = { background: 'rgba(255,255,255,0.03)', border: '1px solid rgba(255,255,255,0.08)' }
const field = { background: 'rgba(255,255,255,0.07)', border: '1px solid rgba(255,255,255,0.1)', color: 'rgba(255,255,255,0.85)' }

const BUFFER_BODY = `{"query":"mutation Publier($input: CreatePostInput!) { createPost(input: $input) { ... on PostActionSuccess { post { id } } ... on MutationError { message } } }","variables":{"input":{"channelId":"ID_DU_CANAL","text":"{{1.content.escaped.linkedin}}","schedulingType":"automatic","mode":"shareNow","assets":[{"image":{"url":"{{1.content.image.url}}"}}]}}}`
const BUFFER_IG = `"metadata":{"instagram":{"type":"post","shouldShareToFeed":true}}`
const CALLBACK_NET = `{"publicationId":"{{1.publicationId}}","results":[{"network":"linkedin","status":"{{if(BUFFER.data.data.createPost.post.id; "published"; "failed")}}","error":"{{BUFFER.data.data.createPost.message}}"}]}`

export function SocialDevPanel({ env, callbackUrl, posterEnv, zernioEnv }: {
  env: { buffer: boolean; webhook: boolean; secret: boolean; configured: boolean }; callbackUrl: string
  posterEnv: { openai: boolean; scenes: boolean }
  zernioEnv: ZernioEnv
}) {
  const [copied, setCopied] = useState(false)
  const [secret, setSecret] = useState('')
  const [secretCopied, setSecretCopied] = useState(false)
  const [guide, setGuide] = useState(false)

  async function copyUrl() { try { await navigator.clipboard.writeText(callbackUrl); setCopied(true); setTimeout(() => setCopied(false), 1500) } catch { /* presse-papiers indisponible */ } }

  // Mot de passe aléatoire fabriqué dans le navigateur : rien n'est envoyé ni enregistré, on le copie dans les variables d'environnement et dans Make.
  function generateSecret() {
    const b = new Uint8Array(24)
    crypto.getRandomValues(b)
    setSecret(Array.from(b, x => x.toString(16).padStart(2, '0')).join(''))
    setSecretCopied(false)
  }
  async function copySecret() { try { await navigator.clipboard.writeText(secret); setSecretCopied(true); setTimeout(() => setSecretCopied(false), 1500) } catch { /* presse-papiers indisponible */ } }

  const checks = [
    { ok: env.webhook, label: 'Webhook Make', hint: 'Variable MAKE_SOCIAL_WEBHOOK_URL (https)' },
    { ok: env.secret, label: 'Mot de passe partagé', hint: 'Variable SOCIAL_WEBHOOK_SECRET (16 caractères min.)' },
  ]

  return (
    <>
      <ZernioPanel env={zernioEnv} />
      <BufferPanel configured={env.buffer} zernioActive={zernioEnv.active} />
      <section className="rounded-2xl p-5 space-y-4" style={card}>
        <div className="flex items-center justify-between gap-3 flex-wrap">
          <h2 style={{ fontSize: "1rem" }} className="font-semibold text-white">Outils développeur — connexion à Make{zernioEnv.active ? ' (inutilisée : Zernio)' : env.buffer ? ' (inutilisée : Buffer en direct)' : ''}</h2>
          <span className="text-[11px] font-bold px-2.5 py-1 rounded-full" style={{ background: env.configured ? 'rgba(52,211,153,0.15)' : 'rgba(248,113,113,0.15)', color: env.configured ? '#34d399' : '#f87171' }}>{env.configured ? '● Configuré' : '● À configurer'}</span>
        </div>
        <div className="grid sm:grid-cols-2 gap-3">
          {checks.map(c => (
            <div key={c.label} className="flex items-start gap-2.5 rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)' }}>
              {c.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" /> : <XCircle className="h-4 w-4 mt-0.5 text-red-400 shrink-0" />}
              <div><p className="text-sm font-semibold text-white/85">{c.label}</p><p className="text-[11px] text-white/40 mt-0.5">{c.hint}</p></div>
            </div>
          ))}
        </div>
        {!env.secret && (
          <div className="rounded-xl p-3 space-y-2" style={{ background: 'rgba(232,163,61,0.08)', border: '1px solid rgba(232,163,61,0.25)' }}>
            <div className="flex items-center justify-between gap-3 flex-wrap">
              <p className="text-xs" style={{ color: 'rgba(255,255,255,0.65)' }}>Pas encore de mot de passe partagé ? Générez-en un, puis copiez-le dans <code>SOCIAL_WEBHOOK_SECRET</code> et dans Make.</p>
              <button type="button" onClick={generateSecret} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-bold" style={{ background: '#B8860B', color: 'white' }}><RefreshCw className="h-3.5 w-3.5" />{secret ? 'En générer un autre' : 'Générer un mot de passe'}</button>
            </div>
            {secret && (
              <div className="flex items-center gap-2">
                <code className="flex-1 min-w-0 truncate px-3 py-2 rounded-lg text-xs" style={field}>{secret}</code>
                <button type="button" onClick={copySecret} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold" style={{ background: 'rgba(255,255,255,0.1)', color: 'white' }}>{secretCopied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{secretCopied ? 'Copié' : 'Copier'}</button>
              </div>
            )}
            {secret && <p className="text-[11px]" style={{ color: 'rgba(255,255,255,0.4)' }}>Il n’est pas enregistré ici : conservez-le, il faut ensuite redéployer pour que la plateforme le prenne en compte.</p>}
          </div>
        )}
        <div>
          <p className="text-xs mb-1.5" style={{ color: 'rgba(255,255,255,0.45)' }}>URL de rappel (à mettre dans le dernier module HTTP de Make)</p>
          <div className="flex items-center gap-2">
            <code className="flex-1 min-w-0 truncate px-3 py-2 rounded-lg text-xs" style={field}>{callbackUrl}</code>
            <button type="button" onClick={copyUrl} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg text-xs font-semibold" style={{ background: 'rgba(255,255,255,0.1)', color: 'white' }}>{copied ? <Check className="h-3.5 w-3.5" /> : <Copy className="h-3.5 w-3.5" />}{copied ? 'Copié' : 'Copier'}</button>
          </div>
        </div>
        <button type="button" onClick={() => setGuide(g => !g)} className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: '#e8a33d' }}>{guide ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}Guide de configuration du scénario Make</button>
        {guide && <MakeGuide />}
      </section>
      <PosterPanel env={posterEnv} />
    </>
  )
}

// Publication directe par l'API de Buffer (ADR 0056) : quand elle est configurée (et Zernio ne l'est pas), Make n'est plus appelé.
function BufferPanel({ configured, zernioActive }: { configured: boolean; zernioActive: boolean }) {
  return (
    <section className="rounded-2xl p-5 space-y-3" style={card}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 style={{ fontSize: '1rem' }} className="font-semibold text-white">Réseaux via Buffer (secours de Zernio){configured && zernioActive ? ' — inutilisé : Zernio en service' : ''}</h2>
        <span className="text-[11px] font-bold px-2.5 py-1 rounded-full" style={{ background: configured ? 'rgba(52,211,153,0.15)' : 'rgba(248,113,113,0.15)', color: configured ? '#34d399' : '#f87171' }}>{configured ? '● Configuré' : '● À configurer'}</span>
      </div>
      <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
        La plateforme publie elle-même par l’API de Buffer, puis enregistre le résultat : Make n’est plus appelé. Variables <code>BUFFER_API_KEY</code> (Buffer → Settings → API → « Create a new API key ») et <code>BUFFER_LINKEDIN_CHANNEL_ID</code> (obligatoire), puis, pour chaque autre réseau, <code>BUFFER_FACEBOOK_CHANNEL_ID</code>, <code>BUFFER_INSTAGRAM_CHANNEL_ID</code> (compte professionnel) et <code>BUFFER_X_CHANNEL_ID</code> : identifiant dans l’adresse du canal, <code>publish.buffer.com/channels/&lt;identifiant&gt;/…</code>. Un réseau coché sans canal est noté « sauté ». « Envoyer un test » vérifie la clé et chaque canal sans rien publier.
      </p>
    </section>
  )
}

// Affiche dessinée par la plateforme (ADR 0015) : la photo de la scène est facultative, l'affiche part sans elle.
function PosterPanel({ env }: { env: { openai: boolean; scenes: boolean } }) {
  const checks = [
    { ok: env.openai, label: 'Clé OpenAI', hint: 'Config IA (clé OpenAI) ou variable OPENAI_API_KEY — modèle : OPENAI_IMAGE_MODEL, gpt-image-2 par défaut' },
    { ok: env.scenes, label: 'Stockage des photos', hint: 'Variable APPWRITE_STORAGE_SOCIAL_SCENES (bucket créé par npm run schema:push)' },
  ]
  return (
    <section className="rounded-2xl p-5 space-y-4" style={card}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 style={{ fontSize: '1rem' }} className="font-semibold text-white">Affiche des publications</h2>
        <span className="text-[11px] font-bold px-2.5 py-1 rounded-full" style={{ background: env.openai && env.scenes ? 'rgba(52,211,153,0.15)' : 'rgba(232,163,61,0.15)', color: env.openai && env.scenes ? '#34d399' : '#e8a33d' }}>{env.openai && env.scenes ? '● Avec photo' : '● Sans photo'}</span>
      </div>
      <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
        La plateforme dessine l’affiche (textes, charte) ; OpenAI ne génère que la photo de la scène. Sans clé OpenAI ou sans stockage, ou si OpenAI échoue (crédits, délai), l’affiche part sans photo et la raison s’affiche sur la publication.
      </p>
      <div className="grid sm:grid-cols-2 gap-3">
        {checks.map(c => (
          <div key={c.label} className="flex items-start gap-2.5 rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)' }}>
            {c.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" /> : <XCircle className="h-4 w-4 mt-0.5 text-red-400 shrink-0" />}
            <div><p className="text-sm font-semibold text-white/85">{c.label}</p><p className="text-[11px] text-white/40 mt-0.5">{c.hint}</p></div>
          </div>
        ))}
      </div>
      <a href="/api/social/poster/exemple.png" target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-1.5 text-xs font-semibold" style={{ color: '#e8a33d' }}><ExternalLink className="h-3.5 w-3.5" />Voir l’affiche d’exemple (sans photo)</a>
    </section>
  )
}

export interface ZernioEnv { active: boolean; key: boolean; linkedin: boolean; organization: boolean; facebook: boolean; instagram: boolean; x: boolean }

// Publication par l'API de Zernio (ADR 0064) : prioritaire sur Buffer et Make quand la clé, le compte LinkedIn et la page
// entreprise sont renseignés ; les autres réseaux s'ajoutent chacun avec son compte.
function ZernioPanel({ env }: { env: ZernioEnv }) {
  const checks = [
    { ok: env.key, label: 'Clé API', hint: 'ZERNIO_API_KEY (zernio.com → API keys)' },
    { ok: env.linkedin && env.organization, label: 'LinkedIn (obligatoire)', hint: 'ZERNIO_LINKEDIN_ACCOUNT_ID et ZERNIO_LINKEDIN_ORGANIZATION_URN (urn:li:organization:…, la page entreprise)' },
    { ok: env.facebook, label: 'Facebook (facultatif)', hint: 'ZERNIO_FACEBOOK_ACCOUNT_ID, et ZERNIO_FACEBOOK_PAGE_ID pour une autre page que celle choisie à la connexion' },
    { ok: env.instagram, label: 'Instagram (facultatif)', hint: 'ZERNIO_INSTAGRAM_ACCOUNT_ID (compte professionnel ou créateur)' },
    { ok: env.x, label: 'X (facultatif)', hint: 'ZERNIO_X_ACCOUNT_ID (facturé à chaque post sur le solde Zernio)' },
  ]
  return (
    <section className="rounded-2xl p-5 space-y-4" style={card}>
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <h2 style={{ fontSize: '1rem' }} className="font-semibold text-white">Réseaux via Zernio</h2>
        <span className="text-[11px] font-bold px-2.5 py-1 rounded-full" style={{ background: env.active ? 'rgba(52,211,153,0.15)' : 'rgba(248,113,113,0.15)', color: env.active ? '#34d399' : '#f87171' }}>{env.active ? '● En service' : '● À configurer'}</span>
      </div>
      <p className="text-xs" style={{ color: 'rgba(255,255,255,0.5)' }}>
        La plateforme publie elle-même par l’API de Zernio et enregistre l’adresse de chaque post publié. Comptes à connecter sur zernio.com, puis identifiant de chaque compte (<code>GET /v1/accounts</code>) dans sa variable ; la page LinkedIn se lit par <code>GET /v1/accounts/&lt;compte&gt;/linkedin-organizations</code>. Un réseau coché sans compte est noté « sauté ». « Envoyer un test » vérifie la clé et chaque compte sans rien publier. Zernio télécharge l’affiche à son adresse publique : pas de publication depuis un poste local.
      </p>
      <div className="grid sm:grid-cols-2 gap-3">
        {checks.map(c => (
          <div key={c.label} className="flex items-start gap-2.5 rounded-xl p-3" style={{ background: 'rgba(255,255,255,0.04)' }}>
            {c.ok ? <CheckCircle2 className="h-4 w-4 mt-0.5 text-emerald-400 shrink-0" /> : <XCircle className="h-4 w-4 mt-0.5 text-red-400 shrink-0" />}
            <div><p className="text-sm font-semibold text-white/85">{c.label}</p><p className="text-[11px] text-white/40 mt-0.5">{c.hint}</p></div>
          </div>
        ))}
      </div>
    </section>
  )
}

function Code({ children }: { children: string }) {
  return <pre className="text-[11px] leading-relaxed rounded-lg p-2.5 mt-1.5 overflow-x-auto whitespace-pre-wrap break-all" style={{ background: 'rgba(0,0,0,0.3)', color: '#fcd9a0', fontFamily: 'ui-monospace, monospace' }}>{children}</pre>
}

// Le scénario Make à construire, module par module.
function MakeGuide() {
  const step = (n: number, title: string, body: React.ReactNode) => (
    <li className="flex gap-3">
      <span className="h-6 w-6 rounded-full shrink-0 flex items-center justify-center text-[11px] font-bold" style={{ background: 'rgba(232,163,61,0.18)', color: '#e8a33d' }}>{n}</span>
      <div className="min-w-0 flex-1"><p className="text-[13px] font-semibold text-white/90">{title}</p><div className="text-xs leading-relaxed mt-1" style={{ color: 'rgba(255,255,255,0.6)' }}>{body}</div></div>
    </li>
  )
  return (
    <ol className="space-y-4 pt-1 list-none p-0">
      {step(1, 'Webhooks › Custom webhook', <>Créez le webhook, activez « Get request headers », copiez son URL dans <code>MAKE_SOCIAL_WEBHOOK_URL</code>. Cliquez sur « Run once » dans Make puis sur « Envoyer un test » sur cette page : Make apprend la structure d’un exemple complet. Ajoutez un filtre sur la flèche suivante : <code>event</code> égal à <code>job.published</code> ET l’en-tête <code>x-mbc-secret</code> égal à votre mot de passe partagé. Le test est ainsi stoppé : rien n’est publié.</>)}
      {step(2, 'Router — 4 routes, une par réseau', <>LinkedIn, Instagram, Facebook, X. Filtre de chaque route : <code>{'{{1.networks.linkedin}}'}</code> (puis <code>instagram</code>, <code>facebook</code>, <code>x</code>) égal à <code>true</code>. Un réseau désactivé dans les réglages est ainsi sauté. L’affiche est déjà prête : son adresse est <code>{'{{1.content.image.url}}'}</code>, la plateforme la dessine (aucun module de génération d’image dans Make).</>)}
      {step(3, 'LinkedIn, Instagram, X : HTTP › Buffer', <>Réutilisez le module Buffer qui fonctionne déjà ailleurs et changez seulement deux valeurs : <code>channelId</code> et le texte (<code>{'{{1.content.escaped.linkedin}}'}</code>, puis <code>instagram</code>, <code>x</code>). L’image est <code>{'{{1.content.image.url}}'}</code>. Modèle de corps :<Code>{BUFFER_BODY}</Code>Pour <strong>Instagram</strong>, ajoutez aussi dans <code>input</code> :<Code>{BUFFER_IG}</Code></>)}
      {step(4, 'Facebook : module natif « Facebook Pages › Create a Photo »', <>Pas besoin de Buffer. Choisissez la Page, source de la photo « URL » = <code>{'{{1.content.image.url}}'}</code>, message = <code>{'{{1.content.captions.facebook}}'}</code> (ici le texte NON protégé, pas <code>escaped</code>).</>)}
      {step(5, 'Dans chaque route : HTTP › rappel du résultat', <>POST <code>{'{{1.callbackUrl}}'}</code>, en-tête <code>Authorization: Bearer VOTRE_MOT_DE_PASSE</code>, corps (adaptez <code>network</code>) :<Code>{CALLBACK_NET}</Code>Pour Facebook, sans module Buffer : <code>{'{"publicationId":"{{1.publicationId}}","results":[{"network":"facebook","status":"published"}]}'}</code>. Quand les réseaux activés ont répondu, la publication passe à « Publié », « Partiel » ou « Échec ».</>)}
      {step(6, 'Ancien scénario (avec kie.ai) : à simplifier', <>Supprimez les modules kie.ai (création de l’image, pause de 90 s, récupération), le routeur « image prête / échec », la lecture JSON et le rappel « visuels prêts ». Reliez le webhook directement au routeur des réseaux, et remplacez l’ancienne URL d’image par <code>{'{{1.content.image.url}}'}</code> dans les modules Buffer et Facebook. Videz la file du webhook avant de réactiver le scénario : sinon les anciennes demandes seraient publiées d’un coup.</>)}
    </ol>
  )
}
