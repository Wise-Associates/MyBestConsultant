# packages/ui — `@mbc/ui`

Composants React utilisés par les deux applications ([ADR 0068](../../docs/adr/0068-monorepo-web-et-app.md)) : layout
racine et feuille de style (`src/root-layout.tsx`, `src/globals.css`), barre et pied du site (`src/shared/`), pages des
offres (`src/jobs/`, avec la fenêtre « Postuler » passée par app), variantes de bandeau des pages construites, image
d'aperçu des liens.

## Règles

- Peut importer `@mbc/core`, jamais une application ; imports relatifs à l'intérieur du paquet.
- Liens : `siteHref()` pour toute adresse du site (elle va vers la bonne application), y compris les liens saisis dans
  l'admin.
- Tailwind ne lit que le dossier de l'application qui compile : `src/globals.css` déclare ce paquet (`@source`).
- Seulement ce que les deux applications affichent ; un composant d'une seule application vit dans son `src/components`.
- `npm run typecheck -w @mbc/ui`, `npm run lint -w @mbc/ui`.
