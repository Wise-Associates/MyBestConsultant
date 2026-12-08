import type { Metadata } from "next";
import "@mbc/ui/globals.css";
import { SiteRootLayout, siteRootMetadata } from "@mbc/ui/root-layout";

// Rendu à chaque requête, jamais au build : la configuration du site est lue dans Appwrite, et le build de l'image de
// production n'a pas les secrets (ADR 0027). Sans cela, la page 404, générée au build, prendrait le thème par défaut.
// scripts/check-prerendered.mjs fait échouer le build si une page est de nouveau générée au build.
export const dynamic = "force-dynamic";

// Espaces connectés : hors des moteurs de recherche (ADR 0068 ; robots.ts refuse aussi l'exploration). Les offres, aussi
// servies par www, y désignent www comme adresse canonique.
export async function generateMetadata(): Promise<Metadata> {
  return { ...(await siteRootMetadata()), robots: { index: false, follow: false } };
}

export default SiteRootLayout;
