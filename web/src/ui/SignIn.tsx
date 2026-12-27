import { ArrowLeft, Check, Eye, EyeOff } from 'lucide-react';
import { useId, useState, type FormEvent, type ReactNode } from 'react';
import { AuthError, PASSWORD_RULES, passwordProblem, type Auth, type Step } from '../auth/auth';
import { CONSENT_WORDING, keepTick, keptTick, leaveCode } from '../lib/consent';
import { cleanName } from '../lib/people';
import { playSound } from '../lib/sound';
import { BrandMark } from './BrandMark';
import { TermsLink } from './TermsLink';

type Notice = { text: string; tone: 'ok' | 'info' };

type View =
  | { kind: 'sign_in'; notice?: Notice }
  | Extract<Step, { kind: 'new_password' }>
  | Extract<Step, { kind: 'mfa' }>
  | { kind: 'forgot' }
  | { kind: 'reset'; email: string }
  | { kind: 'sign_up' }
  | { kind: 'code'; email: string; sent?: number };

/** What the sign-up form holds, kept while the code screen is open. In memory only. */
type Draft = { name: string; password: string; ticked: boolean };

/** A reload while somebody was reading their email comes back to the code screen (lib/consent.ts). */
function firstView(reason: string | null | undefined, invited: string | null | undefined): View {
  const waiting = !reason && !invited ? keptTick() : null;
  if (waiting?.code) return { kind: 'code', email: waiting.email };
  return { kind: 'sign_in', notice: reason ? { text: reason, tone: 'info' } : undefined };
}

/** Lumen's own sign-in and sign-up: same room, same light as the app. */
export function SignIn({ auth, onSignedIn, reason, invited }: {
  auth: Auth; onSignedIn: () => void | Promise<void>; reason?: string | null; invited?: string | null;
}) {
  const [view, setView] = useState<View>(() => firstView(reason, invited));
  const [email, setEmail] = useState(() => invited ?? (view.kind === 'code' ? view.email : auth.email) ?? '');
  const [draft, setDraft] = useState<Draft>({ name: '', password: '', ticked: false });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [errorCode, setErrorCode] = useState<string | null>(null);

  async function run(work: () => Promise<void>) {
    setBusy(true);
    setError(null); setErrorCode(null);
    try { await work(); } catch (e) {
      playSound('error');
      // A challenge step that timed out can't be retried: start the sign-in again.
      if (e instanceof AuthError && e.code === 'SessionExpired') setView({ kind: 'sign_in' });
      setError(e instanceof AuthError ? e.message : 'Something went wrong. Try again.');
      setErrorCode(e instanceof AuthError ? e.code : null);
    } finally { setBusy(false); }
  }

  const go = (v: View) => { setError(null); setErrorCode(null); setView(v); };
  const after = (step: Step) => (step.kind === 'done' ? onSignedIn() : go(step));
  // Not while something is on its way: its answer would move the screen they went to.
  const back = <BackLink busy={busy} onClick={() => go({ kind: 'sign_in' })} />;

  function showCode(address: string, password: string) {
    setDraft((d) => ({ ...d, password }));
    go({ kind: 'code', email: address });
  }

  /** Never typed their code: they type it now. A new one is asked for; if that is refused, an earlier one still works. */
  async function toCode(address: string, password: string) {
    if (keptTick()?.email === address) keepTick(address, true);
    showCode(address, password);
    await auth.resendCode(address);
  }

  async function signIn(password: string) {
    try { await after(await auth.signIn(email, password)); } catch (e) {
      if (!(e instanceof AuthError && e.code === 'UserNotConfirmedException')) throw e;
      await toCode(email.trim().toLowerCase(), password);
    }
  }

  async function makeAccount() {
    const address = email.trim().toLowerCase();
    try { await auth.signUp(cleanName(draft.name), address, draft.password); } catch (e) {
      if (!(e instanceof AuthError && e.code === 'UsernameExistsException')) throw e;
      // Often their own, from a moment ago: the password they typed tells.
      try {
        const step = await auth.signIn(address, draft.password);
        keepTick(address, false);
        await after(step);
      } catch (e2) {
        if (e2 instanceof AuthError && e2.code === 'UserNotConfirmedException') { keepTick(address, true); await toCode(address, draft.password); return; }
        if (!(e2 instanceof AuthError && e2.code === 'NotAuthorizedException')) throw e2;
        // Another password than theirs, or started with another one and never finished. Only the second gets a code.
        try { await auth.resendCode(address); } catch (e3) {
          throw e3 instanceof AuthError && e3.code === 'AlreadyConfirmed' ? e : e3;
        }
        keepTick(address, true);
        showCode(address, draft.password);
      }
      return;
    }
    keepTick(address, true);
    showCode(address, draft.password);
  }

  async function finish(address: string, code: string) {
    await auth.confirmSignUp(address, code);
    leaveCode();
    const ready = (text: string) => go({ kind: 'sign_in', notice: { text, tone: 'ok' } });
    // After a reload the password is gone from memory: they type it once.
    if (!draft.password) return ready('Your account is ready. Type your password.');
    try { await after(await auth.signIn(address, draft.password)); } catch {
      ready('Your account is ready. Sign in. If your password does not work, press Forgot password.');
    }
  }

  switch (view.kind) {
    case 'sign_in':
      return (
        <Frame title={invited ? 'Welcome to Lumen' : 'Your home, lit.'}
          text={invited ? 'Type the password from your email. Then you choose your own.' : 'Sign in to see your apartment and every Hue lamp in it, live.'}>
          <SignInForm
            email={email} setEmail={setEmail} busy={busy} error={error} notice={view.notice} invited={!!invited} errorCode={errorCode}
            onSubmit={(password) => run(() => signIn(password))}
            onForgot={() => go({ kind: 'forgot' })}
          />
          {!invited && <button type="button" className="btn large auth-make" disabled={busy} onClick={() => go({ kind: 'sign_up' })}>Make an account</button>}
          <a className="auth-demo" href="/?demo=1">Look around the demo</a>
        </Frame>
      );

    case 'new_password':
      return (
        <Frame title="Make your own password" text="Pick one that only you know. You will use it from now on." top={back}>
          <NewPasswordForm
            busy={busy} error={error} cta="Save and start" email={view.email}
            onSubmit={(password) => run(async () => after(await auth.setNewPassword(view, password)))}
          />
        </Frame>
      );

    case 'mfa':
      return (
        <Frame title="Enter your code" text="Open your authenticator app and type the 6-digit code for Lumen." top={back}>
          <CodeForm busy={busy} error={error} cta="Verify"
            onSubmit={(code) => run(async () => after(await auth.confirmMfa(view, code)))} />
        </Frame>
      );

    case 'forgot':
      return (
        <Frame title="Reset your password" text="We’ll email you a code to set a new one." top={back}>
          <form className="auth-form" noValidate onSubmit={(e) => { e.preventDefault(); void run(async () => {
            if (!isEmail(email)) throw new AuthError('invalid', 'Enter the email address you sign in with.');
            await auth.forgotPassword(email); go({ kind: 'reset', email: email.trim().toLowerCase() });
          }); }}>
            <Field label="Email">
              {(id) => <input id={id} className="input auth-input" type="email" autoComplete="username" inputMode="email"
                autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />}
            </Field>
            <ErrorLine error={error} />
            <Submit busy={busy}>Send code</Submit>
          </form>
        </Frame>
      );

    case 'reset':
      return (
        <Frame title="Check your email" text={`If ${view.email} has a Lumen account, a code is on its way. It can take a minute.`} top={<BackLink busy={busy} onClick={() => go({ kind: 'forgot' })} />}>
          <ResetForm busy={busy} error={error} email={view.email}
            onSubmit={(code, password) => run(async () => {
              await auth.confirmForgotPassword(view.email, code, password);
              go({ kind: 'sign_in', notice: { text: 'Password changed. Sign in with your new one.', tone: 'ok' } });
            })} />
          <p className="auth-help">No email? Look in your junk mail. If you were invited and have never signed in, no code will come: use the password in your invite email.</p>
        </Frame>
      );

    case 'sign_up':
      return (
        <Frame title="Make an account" top={back}>
          <SignUpForm
            email={email} setEmail={setEmail} draft={draft} setDraft={setDraft} busy={busy} error={error}
            onSubmit={() => run(makeAccount)}
          />
          {errorCode === 'UsernameExistsException' && <button type="button" className="btn large auth-make" onClick={() => go({ kind: 'sign_in' })}>Sign in</button>}
        </Frame>
      );

    case 'code':
      return (
        <Frame title="Check your email" text={`We sent a 6-digit code to ${view.email}.`}
          // Back to where they came from: the form to fix the address, or sign-in.
          top={<BackLink busy={busy} onClick={() => { leaveCode(); go({ kind: draft.name ? 'sign_up' : 'sign_in' }); }} />}>
          {view.sent && <p className="auth-notice ok" role="status"><Check size={16} aria-hidden />New code sent. Use the newest one.</p>}
          {/* A new code empties the box: the old one no longer works. */}
          <CodeForm key={view.sent ?? 0} busy={busy} error={error} cta="Finish" onSubmit={(code) => run(() => finish(view.email, code))} />
          <button type="button" className="btn ghost" disabled={busy} onClick={() => run(async () => {
            try { await auth.resendCode(view.email); } catch (e) {
              if (!(e instanceof AuthError && e.code === 'AlreadyConfirmed')) throw e;
              leaveCode();
              go({ kind: 'sign_in', notice: { text: e.message, tone: 'ok' } });
              return;
            }
            go({ kind: 'code', email: view.email, sent: (view.sent ?? 0) + 1 });
          })}>Send a new code</button>
          <p className="auth-help">No email? Look in your junk mail.</p>
        </Frame>
      );
  }
}

function Frame({ title, text, top, children }: { title: string; text?: string; top?: ReactNode; children: ReactNode }) {
  return (
    <main className="splash auth">
      <div className="auth-glow" aria-hidden />
      <div className="splash-card auth-card">
        <div className="auth-top">{top}</div>
        <BrandMark />
        <h1 className="splash-title">{title}</h1>
        {text && <p className="splash-text">{text}</p>}
        {children}
      </div>
    </main>
  );
}

const isEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

/** What was typed can't be used: said in the form, and heard. */
function refuse(say: (hint: string) => void, hint: string) { say(hint); playSound('error'); }

function SignInForm({ email, setEmail, busy, error, notice, invited, errorCode, onSubmit, onForgot }: {
  email: string; setEmail: (v: string) => void; busy: boolean; error: string | null; notice?: Notice; invited: boolean; errorCode: string | null;
  onSubmit: (password: string) => void; onForgot: () => void;
}) {
  const [password, setPassword] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  return (
    <form className="auth-form" noValidate onSubmit={(e: FormEvent) => {
      e.preventDefault();
      // Read the fields too: browsers can autofill without telling React until the first keypress.
      const form = e.currentTarget as HTMLFormElement;
      const typedEmail = (form.elements.namedItem('email') as HTMLInputElement | null)?.value ?? email;
      const typedPassword = (form.elements.namedItem('password') as HTMLInputElement | null)?.value ?? password;
      if (typedEmail !== email) setEmail(typedEmail);
      if (!isEmail(typedEmail)) return refuse(setHint, 'Enter the email address you sign in with.');
      if (!typedPassword) return refuse(setHint, 'Enter your password.');
      setHint(null);
      onSubmit(typedPassword);
    }}>
      {notice && <p className={`auth-notice ${notice.tone}`} role="status">{notice.tone === 'ok' && <Check size={16} aria-hidden />}{notice.text}</p>}
      <Field label="Email">
        {(id) => <input id={id} className="input auth-input" type="email" name="email" autoComplete="username" inputMode="email"
          autoCapitalize="none" spellCheck={false} required value={email} autoFocus={!email}
          onChange={(e) => setEmail(e.target.value)} />}
      </Field>
      <Field label="Password" aside={<button type="button" className="auth-link" disabled={busy} onClick={onForgot}>Forgot password?</button>}>
        {(id) => <PasswordInput id={id} name="password" value={password} onChange={setPassword} autoComplete="current-password" autoFocus={!!email} />}
      </Field>
      <ErrorLine error={hint ?? error} />
      {!hint && errorCode === 'TempPasswordExpired' && <ExpiredInvite email={email} />}
      {!hint && invited && errorCode === 'NotAuthorizedException' && (
        <p className="auth-help">The first password is in your email. It looks like <b>Tiger-Lamp-River-47</b>. Copy it from the email, so every letter and dash is right.</p>
      )}
      <Submit busy={busy}>Sign in</Submit>
    </form>
  );
}

/** Name, email, password and the emails box (docs/SIGNUP.md "What a new person does"). The box is never ticked for them. */
function SignUpForm({ email, setEmail, draft, setDraft, busy, error, onSubmit }: {
  email: string; setEmail: (v: string) => void; draft: Draft; setDraft: (d: Draft) => void; busy: boolean; error: string | null;
  onSubmit: () => void;
}) {
  const [hint, setHint] = useState<string | null>(null);
  const set = (part: Partial<Draft>) => { setHint(null); setDraft({ ...draft, ...part }); };
  const name = cleanName(draft.name);
  const problem = !name ? 'Type your name.'
    : name.length > 60 || /[<>]/.test(name) ? 'Use a shorter name, without < or >.'
    : !isEmail(email) || email.trim().length > 128 ? 'Type your email, like name@example.com.'
    : passwordProblem(draft.password) ?? (!draft.ticked ? 'Tick the box first.' : null);
  return (
    <form className="auth-form" noValidate onSubmit={(e) => {
      e.preventDefault();
      if (problem) return refuse(setHint, problem);
      setHint(null);
      onSubmit();
    }}>
      <Field label="Your name">
        {(id) => <input id={id} className="input auth-input" type="text" name="name" autoComplete="name" autoCapitalize="words"
          spellCheck={false} required value={draft.name} onChange={(e) => set({ name: e.target.value })} autoFocus />}
      </Field>
      <Field label="Email">
        {(id) => <input id={id} className="input auth-input" type="email" name="email" autoComplete="username" inputMode="email"
          autoCapitalize="none" spellCheck={false} required value={email} onChange={(e) => { setHint(null); setEmail(e.target.value); }} />}
      </Field>
      <Field label="Password">
        {(id) => <PasswordInput id={id} value={draft.password} onChange={(password) => set({ password })} autoComplete="new-password" describedBy="signup-password-rules" />}
      </Field>
      <Rules password={draft.password} id="signup-password-rules" />
      <label className="consent-tick">
        <input type="checkbox" required checked={draft.ticked} disabled={busy} onChange={(e) => set({ ticked: e.target.checked })} />
        <span>{CONSENT_WORDING}</span>
      </label>
      <TermsLink />
      <ErrorLine error={hint ?? error} />
      <Submit busy={busy}>Make my account</Submit>
    </form>
  );
}

/**
 * An invite's first password lasts 7 days. Cognito can't send a new one to someone who never signed in, so the
 * way out is a new invite from the person who made it: this says exactly that, with a message ready to send.
 */
function ExpiredInvite({ email }: { email: string }) {
  const [copied, setCopied] = useState(false);
  const message = `Hi! My Lumen invite ran out. Please open Lumen, go to Settings, then People, tap my name and press "Send invite again". My email is ${email.trim() || 'the one you invited'}. Thank you!`;
  return (
    <div className="auth-help" data-testid="expired-invite">
      <p>Don’t worry, this happens. The invite lasts 7 days. Ask the person who invited you to open <b>Settings, People</b>, tap your name and press <b>Send invite again</b>. A new email will come.</p>
      <button type="button" className="btn" onClick={() => {
        void navigator.clipboard?.writeText(message).then(() => { setCopied(true); playSound('success'); }, () => { /* ignore */ });
      }}>{copied ? 'Copied. Now send it to them' : 'Copy a message to send them'}</button>
    </div>
  );
}

function NewPasswordForm({ busy, error, cta, email, onSubmit }: {
  busy: boolean; error: string | null; cta: string; email: string; onSubmit: (password: string) => void;
}) {
  const [password, setPassword] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  const problem = passwordProblem(password);
  return (
    <form className="auth-form" noValidate onSubmit={(e) => { e.preventDefault(); if (!problem) { setHint(null); onSubmit(password); } else refuse(setHint, problem); }}>
      {/* Lets password managers save the new password against the right account. */}
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <Field label="New password">
        {(id) => <PasswordInput id={id} value={password} onChange={setPassword} autoComplete="new-password" autoFocus describedBy="new-password-rules" />}
      </Field>
      <Rules password={password} id="new-password-rules" />
      <ErrorLine error={hint ?? error} />
      <Submit busy={busy}>{cta}</Submit>
    </form>
  );
}

function ResetForm({ busy, error, email, onSubmit }: {
  busy: boolean; error: string | null; email: string; onSubmit: (code: string, password: string) => void;
}) {
  const [code, setCode] = useState('');
  const [password, setPassword] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  return (
    <form className="auth-form" noValidate onSubmit={(e) => {
      e.preventDefault();
      if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) return refuse(setHint, 'Enter the 6-digit code from the email.');
      const problem = passwordProblem(password);
      if (problem) return refuse(setHint, problem);
      setHint(null);
      onSubmit(code, password);
    }}>
      <input type="email" autoComplete="username" value={email} readOnly hidden />
      <Field label="Code from the email">
        {(id) => <CodeInput id={id} value={code} onChange={setCode} autoFocus />}
      </Field>
      <Field label="New password">
        {(id) => <PasswordInput id={id} value={password} onChange={setPassword} autoComplete="new-password" />}
      </Field>
      <Rules password={password} id="reset-password-rules" />
      <ErrorLine error={hint ?? error} />
      <Submit busy={busy}>Set password</Submit>
    </form>
  );
}

function CodeForm({ busy, error, cta, onSubmit }: { busy: boolean; error: string | null; cta: string; onSubmit: (code: string) => void }) {
  const [code, setCode] = useState('');
  const [hint, setHint] = useState<string | null>(null);
  return (
    <form className="auth-form" noValidate onSubmit={(e) => {
      e.preventDefault();
      if (!/^\d{6}$/.test(code.replace(/\s/g, ''))) return refuse(setHint, 'Enter the 6-digit code.');
      setHint(null);
      onSubmit(code);
    }}>
      <Field label="6-digit code">
        {(id) => <CodeInput id={id} value={code} onChange={setCode} autoFocus />}
      </Field>
      <ErrorLine error={hint ?? error} />
      <Submit busy={busy}>{cta}</Submit>
    </form>
  );
}

function Field({ label, aside, children }: { label: string; aside?: ReactNode; children: (id: string) => ReactNode }) {
  const id = useId();
  return (
    <div className="auth-field">
      <div className="auth-label-row">
        <label htmlFor={id} className="auth-label">{label}</label>
        {aside}
      </div>
      {children(id)}
    </div>
  );
}

function PasswordInput({ id, name, value, onChange, autoComplete, autoFocus, describedBy }: {
  id: string; name?: string; value: string; onChange: (v: string) => void; autoComplete: string; autoFocus?: boolean; describedBy?: string;
}) {
  const [shown, setShown] = useState(false);
  return (
    <div className="auth-password">
      <input id={id} name={name} className="input auth-input" type={shown ? 'text' : 'password'} autoComplete={autoComplete}
        autoCapitalize="none" spellCheck={false} required value={value} autoFocus={autoFocus}
        aria-describedby={describedBy} onChange={(e) => onChange(e.target.value)} />
      <button type="button" className="auth-reveal" aria-label={shown ? 'Hide password' : 'Show password'} aria-pressed={shown}
        onClick={() => setShown((s) => !s)}>
        {shown ? <EyeOff size={18} aria-hidden /> : <Eye size={18} aria-hidden />}
      </button>
    </div>
  );
}

function CodeInput({ id, value, onChange, autoFocus }: { id: string; value: string; onChange: (v: string) => void; autoFocus?: boolean }) {
  return (
    <input id={id} className="input auth-input auth-code" inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]*"
      required value={value} autoFocus={autoFocus} placeholder="123456"
      // No maxLength: a paste with spaces or words around the code keeps all six digits.
      onChange={(e) => onChange(e.target.value.replace(/\D/g, '').slice(0, 6))} />
  );
}

function Rules({ password, id }: { password: string; id: string }) {
  return (
    <ul className="auth-rules" id={id} aria-label="Password rules">
      {PASSWORD_RULES.map((r) => {
        const met = r.test(password);
        return (
          <li key={r.label} data-met={met}>
            <span className="auth-rule-dot" aria-hidden>{met && <Check size={11} strokeWidth={3} />}</span>
            {r.label}<span className="sr-only">{met ? ', done' : ', not yet'}</span>
          </li>
        );
      })}
    </ul>
  );
}

function ErrorLine({ error }: { error: string | null }) {
  return <p className="auth-error" role="alert" aria-live="assertive">{error}</p>;
}

function Submit({ busy, children }: { busy: boolean; children: ReactNode }) {
  return (
    <button type="submit" className="btn primary large auth-submit" disabled={busy} aria-busy={busy}>
      {busy ? <span className="auth-spinner" aria-label="Working" /> : children}
    </button>
  );
}

function BackLink({ busy, onClick }: { busy: boolean; onClick: () => void }) {
  return (
    <button type="button" className="auth-back" disabled={busy} onClick={onClick}>
      <ArrowLeft size={16} aria-hidden /> Back
    </button>
  );
}
