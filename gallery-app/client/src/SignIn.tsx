import React, { useState } from 'react'
import { Navigate, useNavigate, useSearchParams } from 'react-router-dom'
import { gql, useApolloClient, useMutation } from '@apollo/client'
import { setToken, useViewer } from './auth'

const REQUEST_OTP = gql`mutation RequestOtp($email: String!) { requestOtp(email: $email) }`
const VERIFY_OTP = gql`
  mutation VerifyOtp($email: String!, $code: String!) {
    verifyOtp(email: $email, code: $code) { token viewer { email isPhotographer } }
  }
`

export default function SignIn() {
  const [params] = useSearchParams()
  const next = params.get('next')
  // Only follow same-site paths, never an absolute URL from the query string. Browsers read
  // "//host" and "/\host" as another site, so a second slash or any backslash is refused.
  const destination = next && /^\/(?![/\\])/.test(next) && !next.includes('\\') ? next : '/shoots'

  const { viewer } = useViewer()
  const [step, setStep] = useState<'email' | 'code'>('email')
  const [email, setEmail] = useState('')
  const [code, setCode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [requestOtp, { loading: sending }] = useMutation(REQUEST_OTP)
  const [verifyOtp, { loading: verifying }] = useMutation(VERIFY_OTP)
  const client = useApolloClient()
  const navigate = useNavigate()

  if (viewer) return <Navigate to={destination} replace />

  async function handleEmail(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      await requestOtp({ variables: { email } })
      setStep('code')
    } catch (err: any) {
      setError(err.message)
    }
  }

  async function handleCode(e: React.FormEvent) {
    e.preventDefault()
    setError(null)
    try {
      const { data } = await verifyOtp({ variables: { email, code } })
      setToken(data.verifyOtp.token)
      await client.resetStore()
      navigate(destination, { replace: true })
    } catch (err: any) {
      setError(err.message)
    }
  }

  return (
    <div className="card narrow">
      <h2>Sign in</h2>
      {step === 'email' ? (
        <form onSubmit={handleEmail} className="stack">
          <p className="muted">Enter the email your photographer shared your gallery with. We'll send you a one-time code.</p>
          <input
            type="email"
            required
            autoFocus
            autoComplete="email"
            placeholder="you@example.com"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
          />
          <button type="submit" disabled={sending}>{sending ? 'Sending…' : 'Send code'}</button>
        </form>
      ) : (
        <form onSubmit={handleCode} className="stack">
          <p className="muted">
            If <strong>{email}</strong> has access to any shoots, a 6-digit code is on its way. It expires in 10 minutes.
          </p>
          <input
            inputMode="numeric"
            autoComplete="one-time-code"
            pattern="\d{6}"
            maxLength={6}
            required
            autoFocus
            placeholder="123456"
            className="code-input"
            value={code}
            onChange={(e) => setCode(e.target.value.replace(/\D/g, ''))}
          />
          <button type="submit" disabled={verifying}>{verifying ? 'Checking…' : 'Verify'}</button>
          <div className="row">
            <button type="button" className="link" onClick={() => { setStep('email'); setCode(''); setError(null) }}>
              Use a different email
            </button>
            <button type="button" className="link" disabled={sending} onClick={handleEmail}>
              Resend code
            </button>
          </div>
        </form>
      )}
      {error && <p className="error">{error}</p>}
    </div>
  )
}
