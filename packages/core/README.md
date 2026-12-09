# packages/core — `@mbc/core`

Code sans composant React utilisé par les deux applications ([ADR 0068](../../docs/adr/0068-monorepo-web-et-app.md)) :
accès à Appwrite (`src/appwrite/` : client, session, offres, entreprises), configuration et thème du site, formules,
types, et les règles qui relient les deux applications.

## Fichiers à connaître

- `src/zones.ts` : quelle application sert quelle adresse, redirections de l'une vers l'autre (`next.config.ts`).
- `src/site-zone.ts` : `siteHref`, `appHref`, `webHref`, liens vers la bonne application.
- `src/session-cookies.ts`, `src/identity-cookie.ts`, `src/appwrite/auth.ts` : cookies de session (app seulement) et
  cookie d'identité signé (pour www) ; `getCurrentUser()` pour autoriser, `getViewer()` pour afficher.
- `src/og-logo.ts` : `SITE_URL`, adresse de www (plan du site, adresses canoniques, liens des offres envoyés).

## Règles

- Seulement ce que **les deux** applications utilisent ; le reste vit dans l'application qui s'en sert.
- Jamais d'import d'une application (`@/…`) ; imports relatifs à l'intérieur du paquet. Importé par les applications
  comme `@mbc/core/<chemin>` (`paths` de leur `tsconfig.json`, sans étape de build).
- Règles pures testées à côté du code (`*.test.ts`) : `npm test -w @mbc/core` ; `npm run typecheck -w @mbc/core`.
