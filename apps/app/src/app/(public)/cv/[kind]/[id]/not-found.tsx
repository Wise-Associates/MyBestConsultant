import { AlertCircle } from 'lucide-react'

export default function CvLinkNotFound() {
  return (
    <div className="min-h-[60vh] flex items-center justify-center px-4 py-24" style={{ background: 'var(--color-background)' }}>
      <div className="max-w-md text-center">
        <AlertCircle aria-hidden className="h-10 w-10 mx-auto mb-4" style={{ color: 'var(--color-text-muted)' }} />
        <h1 className="text-2xl font-light" style={{ color: 'var(--color-text)', fontFamily: 'var(--font-heading)' }}>
          Ce CV n’est pas accessible
        </h1>
        <p className="mt-3 text-sm" style={{ color: 'var(--color-text-muted)' }}>
          Il a peut-être été supprimé, ou votre compte n’y a pas accès : le CV d’un vivier n’est visible que des recruteurs de son
          organisation. Vérifiez que vous êtes connecté avec le bon compte.
        </p>
      </div>
    </div>
  )
}
