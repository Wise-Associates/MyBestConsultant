import { redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { afterAuthPath, offerReturnPath } from '@/lib/dashboard-routes'
import { LoginForm } from './login-form'

export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; reason?: string; redirect?: string }>
}) {
  const { error, reason, redirect: returnTo } = await searchParams
  const user = await getCurrentUser()
  if (user) redirect(afterAuthPath(user.role, returnTo))

  return (
    <LoginForm
      googleUrl="/api/auth/oauth/start?provider=google"
      linkedinUrl="/api/auth/oauth/start?provider=linkedin"
      oauthError={error === 'oauth'}
      oauthReason={reason}
      returnTo={offerReturnPath(returnTo)}
    />
  )
}
