// Confirmation tapée d'une suppression définitive (ADR 0073) : règle pure, sans dépendance serveur, utilisée par les
// fenêtres de confirmation (bouton activé) et revérifiée par les actions. Testée dans deletion-guards.test.ts.

/** Le nom ou l'e-mail tapé pour confirmer correspond (espaces de bord et doublés ignorés, casse comprise). */
export function confirmationMatches(typed: string, expected: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, ' ').trim()
  return norm(expected) !== '' && norm(typed) === norm(expected)
}
