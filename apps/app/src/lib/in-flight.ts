/**
 * Au plus `max` opérations en cours à la fois par clé, dans ce processus : pour une lecture coûteuse en mémoire qu'un
 * appelant pourrait lancer en rafale. Au-delà, `busy` tout de suite : attendre garderait chaque demande en mémoire.
 */
export function inFlightLimit(max: number) {
  const running = new Map<string, number>()
  return async function run<T>(key: string, task: () => Promise<T>): Promise<{ busy: true } | { busy: false; value: T }> {
    const count = running.get(key) ?? 0
    if (count >= max) return { busy: true }
    running.set(key, count + 1)
    try {
      return { busy: false, value: await task() }
    } finally {
      const left = (running.get(key) ?? 1) - 1
      if (left > 0) running.set(key, left)
      else running.delete(key)
    }
  }
}
