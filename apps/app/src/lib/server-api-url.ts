/**
 * Adresse d'un de nos serveurs appelé avec un jeton, lue dans la variable `variable` ; lève une erreur qui nomme la
 * variable en cause, sans sa valeur. Le jeton part à cette adresse : jamais en clair, sauf vers la machine elle-même (essais).
 */
export function serverApiOrigin(variable: string, value: string | undefined): string {
  let url: URL
  try {
    url = new URL(value ?? '')
  } catch {
    throw new Error(`${variable} : adresse illisible`)
  }
  const local = url.hostname === 'localhost' || url.hostname === '127.0.0.1'
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && local)) throw new Error(`${variable} : https attendu`)
  if (url.pathname !== '/' || url.search || url.hash || url.username || url.password) {
    throw new Error(`${variable} : adresse du serveur seule attendue, sans chemin`)
  }
  return url.origin
}
