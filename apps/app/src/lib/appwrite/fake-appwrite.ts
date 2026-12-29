import { createServer } from 'node:http'
import * as nodeModule from 'node:module'
import type { AddressInfo } from 'node:net'

// Appwrite fictif des tests de lecture : un serveur local qui filtre des documents en mémoire comme les requêtes le
// demandent (droits et périmètres compris), pour tester les modules « server-only » tels quels. À démarrer avant de les
// importer (`await import(…)`) : ils lisent les variables d'environnement à leur chargement.

export type FakeDocument = { $id: string } & Record<string, unknown>
interface ParsedQuery { method: string; attribute?: string; values?: unknown[] }

const fold = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

/** Une requête inconnue lève : un filtre ignoré ferait passer un test à tort. */
function accepts(doc: FakeDocument, { method, attribute = '', values = [] }: ParsedQuery): boolean {
  const value = doc[attribute]
  switch (method) {
    case 'equal': return values.includes(value)
    case 'notEqual': return value !== undefined && value !== null && !values.includes(value)
    case 'isNotNull': return value !== undefined && value !== null
    case 'contains': return values.some(v => fold(value).includes(fold(v)))
    case 'or': return (values as ParsedQuery[]).some(query => accepts(doc, query))
    case 'select': case 'limit': case 'orderDesc': return true // appliquées par read
    default: throw new Error(`requête non gérée par l'Appwrite fictif : ${method}`)
  }
}

/** Documents demandés, triés, limités et réduits aux champs de `select` : un champ oublié dans la requête manque au test. */
function read(source: FakeDocument[], queries: ParsedQuery[]): object[] {
  const valuesOf = (method: string) => queries.find(query => query.method === method)?.values
  const order = queries.find(query => query.method === 'orderDesc')?.attribute
  const found = source.filter(doc => queries.every(query => accepts(doc, query)))
  if (order) found.sort((a, b) => String(b[order] ?? '').localeCompare(String(a[order] ?? '')))
  const selected = valuesOf('select')
  return found.slice(0, Number(valuesOf('limit')?.[0] ?? found.length))
    .map(doc => (selected ? Object.fromEntries(Object.entries(doc).filter(([key]) => selected.includes(key))) : doc))
}

type Resolve = (name: string, context: object) => { url: string; format?: string; shortCircuit?: boolean }

/** `collections` : documents par nom de variable (« USERS ») ; `accounts` : comptes de connexion. Modifiables pendant le test. */
export async function startFakeAppwrite(collections: Record<string, FakeDocument[]>, accounts: FakeDocument[]) {
  // `server-only` n'existe que dans le build de Next : remplacé par un module sans effet.
  // registerHooks est dans Node 24, mais pas dans la version de @types/node du projet.
  const { registerHooks } = nodeModule as unknown as { registerHooks: (hooks: { resolve: (name: string, context: object, next: Resolve) => ReturnType<Resolve> }) => void }
  registerHooks({ resolve: (name, context, next) => (name === 'server-only' ? { url: 'node:util', format: 'builtin', shortCircuit: true } : next(name, context)) })

  /** Erreur renvoyée à toute lecture, pour tester une panne. */
  const state: { failure: string | null } = { failure: null }
  const server = createServer((req, res) => {
    const send = (status: number, body: object) => {
      res.writeHead(status, { 'Content-Type': 'application/json' })
      res.end(JSON.stringify(body))
    }
    if (state.failure) return send(400, { message: state.failure, code: 400, type: 'general_query_invalid' })
    const url = new URL(req.url ?? '', 'http://localhost')
    const queries = [...url.searchParams].filter(([key]) => key.startsWith('queries')).map(([, query]) => JSON.parse(query) as ParsedQuery)
    const source = url.pathname.endsWith('/users') ? accounts : collections[/collections\/([^/]+)\/documents$/.exec(url.pathname)?.[1] ?? ''] ?? []
    try {
      const found = read(source, queries)
      send(200, { total: found.length, documents: found, users: found })
    } catch (err) {
      send(500, { message: String(err), code: 500, type: 'general_unknown' })
    }
  })
  await new Promise<void>(resolve => server.listen(0, '127.0.0.1', resolve))
  Object.assign(process.env, {
    APPWRITE_ENDPOINT: `http://127.0.0.1:${(server.address() as AddressInfo).port}/v1`, APPWRITE_PROJECT_ID: 'projet-test',
    APPWRITE_API_KEY: 'cle-fictive', APPWRITE_DB_ID: 'base-test',
    ...Object.fromEntries(Object.keys(collections).map(name => [`APPWRITE_COLLECTION_${name}`, name])),
    NEXT_PUBLIC_WEB_URL: 'https://www.example.test', NEXT_PUBLIC_APP_URL: 'https://app.example.test',
  })
  return { state, close: () => { server.closeAllConnections(); server.close() } }
}
