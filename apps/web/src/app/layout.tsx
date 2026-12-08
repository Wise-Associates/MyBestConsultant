import "@mbc/ui/globals.css";
import { SiteRootLayout, siteRootMetadata } from "@mbc/ui/root-layout";

// Rendu à chaque requête, jamais au build : la configuration du site est lue dans Appwrite, et le build de l'image de
// production n'a pas les secrets (ADR 0027). Sans cela, la page 404, générée au build, prendrait le thème par défaut.
// scripts/check-prerendered.mjs fait échouer le build si une page est de nouveau générée au build.
export const dynamic = "force-dynamic";

export const generateMetadata = siteRootMetadata;

export default SiteRootLayout;
