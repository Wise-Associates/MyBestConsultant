import { Suspense } from 'react'
import { redirect } from 'next/navigation'
import { getCurrentUser } from '@mbc/core/appwrite/auth'
import { isTenantDetailsConfigured } from '@mbc/core/appwrite/tenant-details'
import { afterSignUpPath } from '@/lib/dashboard-routes'
import { RegisterForm } from './register-form'

export default async function RegisterPage({ searchParams }: { searchParams: Promise<{ redirect?: string }> }) {
  const user = await getCurrentUser()
  if (user) redirect(afterSignUpPath(user.role, (await searchParams).redirect))

  return (
    <Suspense>
      <RegisterForm googleUrl="/api/auth/oauth/start?provider=google" linkedinUrl="/api/auth/oauth/start?provider=linkedin" siretEnabled={isTenantDetailsConfigured()} />
    </Suspense>
  )
}
