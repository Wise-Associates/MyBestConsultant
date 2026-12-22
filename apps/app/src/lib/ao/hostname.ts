// Nom d'hôte DNS (ni adresse IP, ni port), sans dépendance à Node : aussi lu par les formulaires du navigateur
// (email-sender-input.ts). Exigé des serveurs IMAP / SMTP (imap-host.ts) et des liens d'annonce lus par le serveur
// (source-page/rules.ts).
export const HOSTNAME = /^(?=.{1,253}$)(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,63}$/
