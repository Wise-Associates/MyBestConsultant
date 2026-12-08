import path from "node:path";
import type { NextConfig } from "next";
import { crossZoneRedirects, zoneUrlsFromEnv } from "../../packages/core/src/zones";

// Site public (www), ADR 0068 : accueil, pages construites dans l'admin, blog, entreprises, offres, MBC Agency, contact,
// mentions, formules. Les espaces connectés, la connexion et l'API sont dans apps/app ; le code commun dans packages/.
// Dépendances et fichiers .env* locaux (chargés par scripts/next.mjs avant le démarrage de Next) à la racine du dépôt.
const repoRoot = path.join(__dirname, "..", "..");

// web et app se renvoient les adresses que l'autre sert (packages/core/src/zones.ts). Les deux adresses sont exigées :
// sans elles, ni build ni démarrage.
const zoneUrls = zoneUrlsFromEnv(process.env);

const nextConfig: NextConfig = {
  // Image Docker (ADR 0027, comme apps/app) : serveur autonome dans .next/standalone, tracé depuis la racine du dépôt.
  output: "standalone",
  outputFileTracingRoot: repoRoot,
  turbopack: { root: repoRoot },
  // Application en cours, pour les liens vers l'autre (packages/core/src/site-zone.ts) ; écrite dans le code au build.
  env: { MBC_ZONE: "web" },
  async redirects() {
    // Connexion, espaces, API et liens des e-mails : sur app (anciens liens www compris).
    return crossZoneRedirects("web", zoneUrls, process.env.NODE_ENV === "production");
  },
};

export default nextConfig;
