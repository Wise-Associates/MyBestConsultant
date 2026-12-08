import { z } from 'zod'

// Formulaire de contact du site (revue de sécurité du 2026-12-08) : le texte du visiteur était inséré tel quel dans le
// HTML de l'e-mail envoyé aux administrateurs (balises, faux liens, images de suivi). Saisie vérifiée et bornée, tout
// texte échappé avant d'entrer dans le HTML. Testé (contact-message.test.ts).

const escapeHtml = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
/** Objet d'un e-mail : une ligne, sans caractère de contrôle. */
const oneLine = (s: string) => s.replace(/[\u0000-\u001f\u007f]+/g, ' ').trim()

export const ContactFormSchema = z.object({
  name: z.string().trim().min(1, 'Nom requis').max(120, 'Nom trop long (120 caractères au plus)'),
  email: z.string().trim().email('Adresse e-mail invalide').max(254),
  subject: z.string().trim().max(150, 'Sujet trop long (150 caractères au plus)'),
  message: z.string().trim().min(1, 'Message requis').max(5000, 'Message trop long (5 000 caractères au plus)'),
})

export type ContactForm = z.infer<typeof ContactFormSchema>

/** Saisie du formulaire, ou le premier message d'erreur à afficher. */
export function parseContactForm(input: Record<string, unknown>): { ok: true; data: ContactForm } | { ok: false; error: string } {
  const text = (key: string) => (typeof input[key] === 'string' ? (input[key] as string) : '')
  const parsed = ContactFormSchema.safeParse({ name: text('name'), email: text('email'), subject: text('subject'), message: text('message') })
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, error: parsed.error.issues[0]?.message ?? 'Saisie invalide' }
}

/** Objet et corps HTML de l'e-mail aux administrateurs ; toute saisie du visiteur y est échappée. */
export function contactEmail(form: ContactForm): { subject: string; html: string } {
  const name = escapeHtml(form.name)
  const email = escapeHtml(form.email)
  const message = escapeHtml(form.message)
  const title = escapeHtml(form.subject || 'Nouveau message de contact')
  const bodyHtml = `
      <p style="margin:0 0 16px; font-size:14px; line-height:1.7; color:#3D4566;">
        Nouveau message depuis le formulaire de contact du site.
      </p>
      <table role="presentation" cellpadding="0" cellspacing="0" style="width:100%; margin-bottom:16px;">
        <tr><td style="padding:4px 0; font-size:13px; color:#8A90A8;">Nom</td><td style="padding:4px 0; font-size:13px; color:#3D4566;">${name}</td></tr>
        <tr><td style="padding:4px 0; font-size:13px; color:#8A90A8;">Email</td><td style="padding:4px 0; font-size:13px; color:#3D4566;">${email}</td></tr>
      </table>
      <p style="margin:0; font-size:14px; line-height:1.7; color:#3D4566; white-space:pre-wrap;">${message}</p>
    `
  const html = `
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background-color:#F3F4F8; padding:40px 16px;">
  <tr><td align="center">
    <table role="presentation" width="480" cellpadding="0" cellspacing="0" style="max-width:480px; width:100%; background-color:#FFFFFF; border-radius:16px; overflow:hidden; border:1px solid #E5E9F5;">
      <tr><td style="background-color:#2C2C2E; padding:32px 40px; text-align:center;">
        <span style="font-family:Georgia, 'Times New Roman', serif; font-weight:300; font-size:22px; color:#FFFFFF;">My Best Consultant</span>
      </td></tr>
      <tr><td style="padding:40px;">
        <h1 style="margin:0 0 16px; font-family:Georgia, 'Times New Roman', serif; font-weight:700; font-size:20px; color:#2C2C2E;">${title}</h1>
        ${bodyHtml}
      </td></tr>
    </table>
  </td></tr>
</table>`
  return { subject: oneLine(`[Contact] ${form.subject || 'Nouveau message'} — ${form.name}`), html }
}
