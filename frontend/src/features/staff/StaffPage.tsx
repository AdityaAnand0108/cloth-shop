import { useEffect, useRef, useState } from 'react'
import { authClient } from '../../auth'
import { api } from '../../api/client'
import type { StaffAccount, StaffRole } from '../../api/types'
import { useToast } from '../../ToastContext'
import { useUnsavedChanges } from '../../useUnsavedChanges'

type PendingAccount = { subject: string; name: string; email: string; role: StaffRole }

export function StaffPage({ onBack }: { onBack: () => void }) {
  const [accounts, setAccounts] = useState<StaffAccount[]>([])
  const [loading, setLoading] = useState(true)
  const [name, setName] = useState('')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [role, setRole] = useState<StaffRole>('CASHIER')
  const [pending, setPending] = useState<PendingAccount | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [recovery, setRecovery] = useState(false)
  const [subject, setSubject] = useState('')
  const lock = useRef(false)
  const notify = useToast()
  useUnsavedChanges(Boolean(name || email || password || pending || subject))

  const refresh = () => {
    setLoading(true)
    api.staffAccounts().then(setAccounts).catch(e => setError(e.message)).finally(() => setLoading(false))
  }
  useEffect(refresh, [])

  async function save(event: React.FormEvent) {
    event.preventDefault()
    if (lock.current) return
    if (!pending && accounts.some(account => account.linked && (account.name.toLowerCase() === name.trim().toLowerCase() || account.email?.toLowerCase() === email.trim().toLowerCase()))) {
      setError('A staff member with this name or email already has a sign-in account.'); return
    }
    if (!pending && !recovery && (password.length < 12 || password.length > 128)) {
      setError('Use a password between 12 and 128 characters.'); return
    }
    if (!pending && role === 'OWNER' && !window.confirm('Grant this user full shop and authentication administration access?')) return
    lock.current = true; setBusy(true); setError('')
    try {
      let identity = pending
      if (!identity) {
        const details = { name: name.trim(), email: email.trim().toLowerCase(), role }
        if (recovery) {
          identity = { ...details, subject: subject.trim() }
        } else {
          // Neon Auth checks the current administrator session and hashes the password.
          const { data, error: authError } = await authClient.admin.createUser({
            name: details.name, email: details.email, password, role: role === 'OWNER' ? 'admin' : 'user',
          })
          setPassword('')
          if (authError || !data?.user?.id) throw new Error(authError?.message || 'Neon Auth did not create the sign-in account.')
          identity = { ...details, subject: data.user.id }
        }
        setPending(identity)
      }
      await api.linkStaffAccount(identity)
      setPending(null); setName(''); setEmail(''); setPassword(''); setSubject(''); setRecovery(false); setRole('CASHIER')
      notify('ok', 'Staff account created and linked successfully.')
      refresh()
    } catch (e) {
      setPassword('')
      setError(e instanceof Error ? e.message : 'Could not create the account.')
    } finally { lock.current = false; setBusy(false) }
  }

  return <div className="page">
    <header className="page-head"><button className="link" type="button" onClick={onBack}>← Overview</button><h1>User management</h1><p className="muted">Create individual sign-ins for people who work in your shop.</p></header>
    {error && <div className="banner err" role="alert">{error}</div>}
    <form className="card" onSubmit={save}>
      <div className="list-head"><h2 className="section-title">{pending ? 'Finish linking account' : recovery ? 'Link existing sign-in' : 'Create new user'}</h2></div>
      {pending && <p className="banner warn">The sign-in identity exists. Retry linking it to BFlex. Account ID: {pending.subject}</p>}
      <fieldset disabled={busy || Boolean(pending)} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="grid">
          <label className="field"><span>Full name</span><input required maxLength={80} autoComplete="off" value={name} onChange={e => setName(e.target.value)} /></label>
          <label className="field"><span>Email address</span><input required type="email" maxLength={256} autoComplete="off" value={email} onChange={e => setEmail(e.target.value)} /></label>
          {recovery ? <label className="field"><span>Neon Auth user ID</span><input required maxLength={128} value={subject} onChange={e => setSubject(e.target.value)} /></label> : <div className="field"><label className="field"><span>Password (at least 12 characters)</span><input required={!pending} type={showPassword ? 'text' : 'password'} minLength={12} maxLength={128} autoComplete="new-password" value={password} onChange={e => setPassword(e.target.value)} /></label><label className="inline-check"><input type="checkbox" checked={showPassword} onChange={e => setShowPassword(e.target.checked)} /> Show password</label></div>}
          <label className="field"><span>Role</span><select value={role} onChange={e => setRole(e.target.value as StaffRole)}><option value="CASHIER">Cashier</option><option value="OWNER">Owner / Admin</option></select><small className="muted">{role === 'OWNER' ? 'Full access, including user management.' : 'Article search, sales, customers, bills, refunds and exchanges.'}</small></label>
        </div>
      </fieldset>
      <div className="actions"><button className="primary" type="submit" disabled={busy || loading}>{busy ? 'Saving account…' : pending ? 'Retry linking' : recovery ? 'Link account' : 'Create user'}</button>{!pending && <button type="button" className="ghost" disabled={busy} onClick={() => { setRecovery(!recovery); setPassword(''); setError('') }}>{recovery ? 'Create new sign-in' : 'Link an existing sign-in'}</button>}</div>
    </form>
    <section className="card"><div className="list-head"><h2 className="section-title">Shop users</h2><button type="button" className="ghost" disabled={loading || busy} onClick={refresh}>Refresh</button></div>
      {loading ? <p className="muted">Loading staff accounts…</p> : <div className="table-scroll"><table><thead><tr><th>Name</th><th>Email</th><th>Role</th><th>Access</th></tr></thead><tbody>{accounts.map(account => <tr key={account.id}><td><strong>{account.name}</strong></td><td>{account.email ?? '—'}</td><td>{account.role === 'OWNER' ? 'Owner / Admin' : 'Cashier'}</td><td><span className={account.linked && account.active ? 'tag ok' : 'tag'}>{!account.linked ? 'No sign-in' : account.active ? 'Active' : 'Inactive'}</span></td></tr>)}</tbody></table></div>}
    </section>
  </div>
}
