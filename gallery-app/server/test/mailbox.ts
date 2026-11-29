// Emails the app "sent" during a test run (the real mailer is replaced in setup.ts).
export type Mail = { to: string; kind: 'otp' | 'share' | 'email'; code?: string; link?: string; subject?: string; text?: string }

export const mailbox: Mail[] = []

export const mailsTo = (to: string) => mailbox.filter((m) => m.to === to)

/** The most recent sign-in code emailed to `to`. */
export function lastCode(to: string): string {
  const mail = mailsTo(to)
    .filter((m) => m.kind === 'otp')
    .at(-1)
  if (!mail?.code) throw new Error(`No sign-in code was sent to ${to}`)
  return mail.code
}
