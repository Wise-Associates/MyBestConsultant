'use server'

import { redirect } from 'next/navigation'
import { deleteSession } from './auth'

// Déconnexion, formulaire de la barre du site et du back-office. Rangée avec la session (et non dans les pages de
// connexion) parce que la barre du site est du code partagé (ADR 0068).
export async function logoutAction() {
  await deleteSession()
  redirect('/login')
}
