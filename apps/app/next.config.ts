import path from "node:path";
import type { NextConfig } from "next";
import { crossZoneRedirects, zoneUrlsFromEnv } from "../../packages/core/src/zones";

// Monorepo (ADR 0068) : cette application est dans apps/app ; dépendances, fichiers .env* locaux (chargés par
// scripts/next.mjs avant le démarrage de Next) et appwrite.config.json restent à la racine du dépôt.
const repoRoot = path.join(__dirname, "..", "..");

// app (espaces connectés) et web (www, site public) se renvoient les adresses que l'autre sert
// (packages/core/src/zones.ts). Les deux adresses sont exigées : sans elles, ni build ni démarrage.
const zoneUrls = zoneUrlsFromEnv(process.env);

const nextConfig: NextConfig = {
  // Production sur un VPS (ADR 0027) : le build produit .next/standalone (serveur Node et seulement les modules
  // utilisés), que le Dockerfile copie dans l'image avec public/ et .next/static/. Traçage depuis la racine du dépôt
  // (monorepo) : les modules installés à la racine entrent dans l'image ; le serveur est alors dans apps/app/.
  output: "standalone",
  // En développement, Next affiche chaque appel de Server Action avec ses arguments : les clés API de Config IA
  // (saveLLMConfig), des CV et des coordonnées y apparaissaient en clair (2026-11-26). Désactivé : aucun secret ni
  // donnée personnelle dans les journaux ; les actions journalisent elles-mêmes leurs erreurs.
  logging: {
    serverFunctions: false,
  },
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // Application en cours, pour les liens vers l'autre (packages/core/src/site-zone.ts) ; écrite dans le code au build.
  env: { MBC_ZONE: "app" },
  experimental: {
    // Server Actions default to a 1MB request body limit — uploadFullInterviewRecording
    // (the interview's merged audio/video recording, sent as one multipart blob) blows
    // past that almost immediately for anything beyond a few seconds of audio, let alone
    // video. Every recording upload was failing with a generic "unexpected response from
    // the server" — the request never even reached the action's own code, Next.js was
    // rejecting the oversized body first. Raised to match the Appwrite recordings bucket's
    // own 25MB cap, so that limit (which returns a clear, specific error) is what actually
    // gates upload size instead of this one.
    serverActions: {
      bodySizeLimit: "30mb",
    },
  },
  // Modèles Word de l'export de CV au format ESN, lus sur disque par src/lib/cv-export/templates.ts (modèle Wise
  // Associates par défaut de la plateforme, exemple téléchargeable) : sans cette inclusion, ils ne seraient pas copiés
  // dans les fonctions Vercel de ces routes. Chemins relatifs au dossier de l'application (apps/app).
  outputFileTracingIncludes: {
    "/api/admin/cv-export/*": ["./src/lib/cv-export/templates/**/*"],
    "/api/admin/cv-templates/*": ["./src/lib/cv-export/templates/**/*"],
    // Les recruteurs n'ont que l'exemple (sans le contact commercial du modèle Wise) : seul ce dossier.
    "/api/recruiter/cv-templates/example": ["./src/lib/cv-export/templates/example/**/*"],
    // Affiche des publications sur les réseaux : polices Inter lues sur disque au rendu (lib/social-poster).
    "/api/social/poster/*": ["./src/lib/social-poster/fonts/**/*"],
  },
  async redirects() {
    return [
      // La page AO Offers s'appelle « Candidats » (2026-10-21) : l'ancienne adresse reste valable.
      { source: "/admin/ao-offers", destination: "/admin/candidats", permanent: true },
      { source: "/admin/ao-offers/:path*", destination: "/admin/candidats/:path*", permanent: true },
      // Site public (accueil, blog, entreprises…) : sur www. Pages construites dans l'admin : src/app/[slug]/page.tsx.
      ...crossZoneRedirects("app", zoneUrls, process.env.NODE_ENV === "production"),
    ];
  },
};

export default nextConfig;
