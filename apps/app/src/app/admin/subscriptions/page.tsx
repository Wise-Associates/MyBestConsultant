import { getSubscribers } from './actions'
import { SubscriptionsDashboard } from './subscriptions-dashboard'

export default async function SubscriptionsPage() {
  const { subscribers, offersEnabled, trialSettingEnabled, trialEnforcedSince, error } = await getSubscribers()
  return (
    <SubscriptionsDashboard initialSubscribers={subscribers} offersEnabled={offersEnabled} trialSettingEnabled={trialSettingEnabled}
      trialEnforcedSince={trialEnforcedSince} loadError={error} />
  )
}
