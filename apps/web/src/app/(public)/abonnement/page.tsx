import { getViewer } from '@mbc/core/appwrite/auth'
import { Pricing } from './pricing'

export const metadata = { title: 'Abonnements — MyBestConsultant' }

export default async function PricingPage() {
  const user = await getViewer()
  return <Pricing userRole={user?.role ?? null} />
}
