import type { Metadata } from "next";
import Script from "next/script";
import { Suspense } from "react";
import { getSiteConfig, buildCssVars } from "@mbc/core/site-config";
import { NavigationProgress } from "./shared/navigation-progress";
import { SITE_URL } from "@mbc/core/og-logo";

// Google Fonts pour toutes les polices disponibles dans le design system
const GOOGLE_FONTS_URL =
  "https://fonts.googleapis.com/css2?family=Bricolage+Grotesque:wght@300;400;500;600;700;800&family=DM+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;1,400&family=Geist:wght@100;200;300;400;500;600;700;800;900&family=Inter:wght@100;200;300;400;500;600;700;800;900&family=Lora:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Manrope:wght@300;400;500;600;700;800&family=Merriweather:ital,wght@0,300;0,400;0,700;1,300;1,400&family=Outfit:wght@300;400;500;600;700;800&family=Playfair+Display:ital,wght@0,400;0,500;0,600;0,700;1,400&family=Plus+Jakarta+Sans:ital,wght@0,300;0,400;0,500;0,600;0,700;0,800;1,400&family=Poppins:ital,wght@0,300;0,400;0,500;0,600;0,700;0,800;1,400&family=Sora:wght@300;400;500;600;700;800&family=Space+Grotesk:wght@300;400;500;600;700&display=swap";

const DEFAULT_TITLE = "MyBestConsultant.fr — Recrutement AI";
const DEFAULT_DESCRIPTION =
  "Plateforme SaaS de recrutement propulsée par l'IA — screening CV automatique, interview virtuel, backoffice multi-tenant.";

/** Métadonnées par défaut du site (layout racine des deux applications). */
export async function siteRootMetadata(): Promise<Metadata> {
  const config = await getSiteConfig();
  const keywords = config.seoKeywords
    ? config.seoKeywords.split(",").map((k) => k.trim()).filter(Boolean)
    : undefined;

  return {
    // Base des URL absolues des images d'aperçu (opengraph-image.tsx) : LinkedIn ignore une image en URL relative.
    metadataBase: new URL(SITE_URL),
    title: config.seoTitle || DEFAULT_TITLE,
    description: config.seoDescription || DEFAULT_DESCRIPTION,
    ...(keywords && keywords.length > 0 ? { keywords } : {}),
    openGraph: { siteName: config.siteName, locale: "fr_FR", type: "website" },
    twitter: { card: "summary" },
  };
}

/**
 * Document de toutes les pages des deux applications (ADR 0068) : thème lu dans la configuration du site, polices, balise
 * Google et barre de progression. Chaque application l'exporte depuis son src/app/layout.tsx, avec la feuille de style
 * commune et `dynamic = "force-dynamic"` (option de route, qui doit être écrite dans le fichier de la route).
 */
export async function SiteRootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  const config = await getSiteConfig();
  const cssVars = buildCssVars(config);
  const gtagId = config.googleTagId;

  return (
    <html lang="fr" className="h-full antialiased">
      {/* eslint-disable-next-line @next/next/no-head-element -- layout racine de l'App Router (exporté par src/app/layout.tsx des applications) : hors d'un dossier app/, la règle le prend pour une page du Pages Router. */}
      <head>
        <link rel="preconnect" href="https://fonts.googleapis.com" />
        <link rel="preconnect" href="https://fonts.gstatic.com" crossOrigin="anonymous" />
        <link href={GOOGLE_FONTS_URL} rel="stylesheet" />
        <style>{`:root { ${cssVars} }`}</style>
        {gtagId && (
          <>
            <Script src={`https://www.googletagmanager.com/gtag/js?id=${gtagId}`} strategy="afterInteractive" />
            <Script id="gtag-init" strategy="afterInteractive">
              {`
                window.dataLayer = window.dataLayer || [];
                function gtag(){dataLayer.push(arguments);}
                gtag('js', new Date());
                gtag('config', '${gtagId}');
              `}
            </Script>
          </>
        )}
      </head>
      <body
        className="min-h-full flex flex-col bg-[var(--color-background)] text-[var(--color-text)]"
        style={{
          fontFamily: 'var(--font-body)',
          fontSize: 'var(--font-size-base)',
          lineHeight: 'var(--line-height)',
          letterSpacing: 'var(--letter-spacing-body)',
        }}
      >
        {/* useSearchParams needs a Suspense boundary, otherwise static pages fall back to client rendering */}
        <Suspense fallback={null}>
          <NavigationProgress />
        </Suspense>
        {children}
      </body>
    </html>
  );
}
