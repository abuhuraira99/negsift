import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import type { FormEvent, ReactNode } from 'react';
import { useLocation } from 'wouter';
import { api, onSampleProgress, RequestError } from '../lib/api.ts';
import type { SampleProgress } from '../lib/api.ts';
import { today } from '../lib/format.ts';
import { Button, messageOf, Note } from '../ui/ui.tsx';
import { Logo } from './Shell.tsx';

/** The first screen: straight into the sample, or into an account where there is a server. */
export function Gate({ accounts }: { accounts: boolean }): ReactNode {
  const wantsSample = !accounts || new URLSearchParams(location.search).has('sample');
  const [view, setView] = useState<'sample' | 'login' | 'signup'>(wantsSample ? 'sample' : 'login');
  return (
    <Frame>
      {view === 'sample' ? (
        <Sample auto={wantsSample} onBack={accounts ? () => setView('login') : undefined} />
      ) : (
        <SignIn mode={view} onMode={setView} />
      )}
    </Frame>
  );
}

function Frame({ children }: { children: ReactNode }): ReactNode {
  return (
    <div className="gate">
      <header className="header">
        <a className="mark" href="../">
          <Logo />
          Negsift
        </a>
      </header>
      <main>{children}</main>
    </div>
  );
}

let started = false;

function Sample({ auto, onBack }: { auto: boolean; onBack?: (() => void) | undefined }): ReactNode {
  const queries = useQueryClient();
  const [progress, setProgress] = useState<SampleProgress>({ done: 0, total: 6, label: '' });
  const start = useMutation({
    mutationFn: async () => {
      await api.post('/sample', { today: today() });
      await queries.invalidateQueries();
    },
  });
  const { mutate } = start;
  useEffect(() => onSampleProgress(setProgress), []);
  useEffect(() => {
    if (!auto || started) return;
    started = true;
    mutate();
  }, [auto, mutate]);
  const error = start.error ? messageOf(start.error) : null;
  return (
    <div className="ticket till">
      <h1>{error ? "The demo didn't open" : 'Setting up six demo shops'}</h1>
      {error ? (
        <>
          <p>{error}</p>
          <div className="row">
            <Button onClick={() => mutate()}>Try again</Button>
          </div>
        </>
      ) : (
        <>
          <p>
            Ten weeks of reports go through the importer and the analysis. It takes a few seconds.
          </p>
          <div
            className="meter"
            role="progressbar"
            aria-label="Setting up the demo"
            aria-valuemin={0}
            aria-valuemax={progress.total}
            aria-valuenow={progress.done}
          >
            <i style={{ transform: `scaleX(${(progress.done + 0.4) / (progress.total + 0.4)})` }} />
          </div>
          <p aria-live="polite">{progress.label || 'Opening the shop'}</p>
        </>
      )}
      {onBack && (
        <Button kind="plain" onClick={onBack}>
          Sign in instead
        </Button>
      )}
    </div>
  );
}

function SignIn({
  mode,
  onMode,
}: {
  mode: 'login' | 'signup';
  onMode: (mode: 'sample' | 'login' | 'signup') => void;
}): ReactNode {
  const queries = useQueryClient();
  const [error, setError] = useState<RequestError | null>(null);
  const [busy, setBusy] = useState(false);
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    setError(null);
    try {
      await api.post(`/auth/${mode}`, Object.fromEntries(new FormData(e.currentTarget)));
      await queries.invalidateQueries();
    } catch (caught) {
      setError(caught instanceof RequestError ? caught : new RequestError(0, {}));
    } finally {
      setBusy(false);
    }
  };
  const signup = mode === 'signup';
  return (
    <form className="sheet card" onSubmit={(e) => void submit(e)}>
      <h1>{signup ? 'Open an account' : 'Sign in'}</h1>
      {signup && (
        <>
          <Field label="Agency" name="agency" autoComplete="organization" error={error} />
          <Field label="Your name" name="name" autoComplete="name" error={error} />
        </>
      )}
      <Field label="Email" name="email" type="email" autoComplete="email" error={error} />
      <Field
        label="Password"
        name="password"
        type="password"
        autoComplete={signup ? 'new-password' : 'current-password'}
        hint={signup ? 'At least 12 characters' : undefined}
        error={error}
      />
      {error && <Note tone="bad">{error.message}</Note>}
      <Button kind="main" type="submit" busy={busy}>
        {signup ? 'Open account' : 'Sign in'}
      </Button>
      <div className="row">
        <Button kind="plain" small onClick={() => onMode(signup ? 'login' : 'signup')}>
          {signup ? 'I have an account' : 'Open an account'}
        </Button>
        <Button kind="plain" small onClick={() => onMode('sample')}>
          Try the demo
        </Button>
      </div>
    </form>
  );
}

function Field({
  label,
  name,
  type = 'text',
  hint,
  error,
  ...rest
}: {
  label: string;
  name: string;
  type?: string;
  hint?: string | undefined;
  error: RequestError | null;
  autoComplete: string;
}): ReactNode {
  return (
    <label className="field">
      <span>{label}</span>
      <input
        className="input"
        name={name}
        type={type}
        required
        aria-invalid={error?.detail.field === name || undefined}
        {...rest}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}

export function Join({ token }: { token: string }): ReactNode {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const [invite, setInvite] = useState<{ email: string; agency: string } | null>(null);
  const [error, setError] = useState<RequestError | null>(null);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    api
      .get<{ email: string; agency: string }>(`/auth/invite/${token}`)
      .then(setInvite, (e: unknown) =>
        setError(e instanceof RequestError ? e : new RequestError(0, {})),
      );
  }, [token]);
  const submit = async (e: FormEvent<HTMLFormElement>): Promise<void> => {
    e.preventDefault();
    setBusy(true);
    try {
      await api.post('/auth/join', { token, ...Object.fromEntries(new FormData(e.currentTarget)) });
      go('/');
      await queries.invalidateQueries();
    } catch (caught) {
      setError(caught instanceof RequestError ? caught : new RequestError(0, {}));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Frame>
      <form className="sheet card" onSubmit={(e) => void submit(e)}>
        <h1>{invite ? `Join ${invite.agency}` : 'Your invitation'}</h1>
        {invite && (
          <>
            <p>
              You will sign in as <b>{invite.email}</b>.
            </p>
            <Field label="Your name" name="name" autoComplete="name" error={error} />
            <Field
              label="Password"
              name="password"
              type="password"
              autoComplete="new-password"
              hint="At least 12 characters"
              error={error}
            />
          </>
        )}
        {error && <Note tone="bad">{error.message}</Note>}
        {invite && (
          <Button kind="main" type="submit" busy={busy}>
            Join
          </Button>
        )}
      </form>
    </Frame>
  );
}
