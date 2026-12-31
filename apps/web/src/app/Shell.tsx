import { useQueryClient } from '@tanstack/react-query';
import { ChevronDown, Moon, Sun, UserRound } from 'lucide-react';
import { useEffect, useState } from 'react';
import type { ReactNode } from 'react';
import { Link, useLocation } from 'wouter';
import type { Role } from '@negsift/api';
import { api } from '../lib/api.ts';
import { today } from '../lib/format.ts';
import { useStore } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Button, Dialog, Menu, messageOf, Note, useMedia, useToast } from '../ui/ui.tsx';

const ROLES: readonly { readonly role: Role; readonly name: string; readonly does: string }[] = [
  { role: 'owner', name: 'Owner', does: 'Everything' },
  { role: 'approver', name: 'Approver', does: 'Approves and uploads' },
  { role: 'analyst', name: 'Analyst', does: 'Imports and recommends' },
  { role: 'client', name: 'Client', does: 'Reads reports' },
];
export const roleName = (role: Role): string => ROLES.find((r) => r.role === role)?.name ?? role;
export const ROLE_LIST = ROLES;

const PAGES = [
  ['', 'Review'],
  ['scorecard', 'Scorecard'],
  ['checks', 'Checks'],
  ['import', 'Import'],
  ['uploads', 'Upload files'],
  ['results', 'Results'],
  ['reports', 'Reports'],
  ['settings', 'Settings'],
] as const;

export const Logo = (): ReactNode => (
  <svg width="30" height="30" viewBox="0 0 30 30" aria-hidden>
    <rect width="30" height="30" rx="10" fill="var(--red)" />
    <path d="M9 22.5V13a6 6 0 0 1 12 0v9.5q0 1.5-1.5 1.5h-9Q9 24 9 22.5z" fill="#ffe23d" />
  </svg>
);

/** Everyone starts in the light. The night is a choice, and it is remembered. */
const isDark = (): boolean => document.documentElement.dataset.theme === 'dark';

export function Shell({
  me,
  clients,
  children,
}: {
  me: Me;
  clients: readonly Client[];
  children: ReactNode;
}): ReactNode {
  const [path, go] = useLocation();
  const queries = useQueryClient();
  const toast = useToast();
  const [dark, setDark] = useState(isDark);
  const [starting, setStarting] = useState(false);
  const store = useStore();
  const phone = useMedia('(max-width: 860px)');
  const [, id, section = ''] = /^\/c\/([^/]+)\/?([^/]*)/.exec(path) ?? [];
  const client = clients.find((c) => c.id === id);
  const person = me.person;
  const reader = person?.role === 'client';
  const current =
    section === 'audit' ? 'reports' : PAGES.some(([p]) => p === section) ? section : '';
  const waiting = (c: Client): number => (c.counts.open ?? 0) + (c.counts.recommended ?? 0);

  useEffect(() => {
    const page = PAGES.find(([p]) => p === current)?.[1];
    document.title = client
      ? `${page ?? 'Review'} · ${client.name} · Negsift`
      : 'Clients · Negsift';
  }, [client, current]);

  // On a narrow window the pages scroll sideways, so the current one is brought into view.
  useEffect(() => {
    document
      .querySelector('.header nav [aria-current]')
      ?.scrollIntoView({ inline: 'center', block: 'nearest' });
  }, [path]);
  const switchTheme = (): void => {
    const next = dark ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('negsift-theme', next);
    setDark(!dark);
  };
  const signOut = async (): Promise<void> => {
    await api.post('/auth/logout');
    go('/');
    await queries.resetQueries();
  };
  const be = async (role: Role): Promise<void> => {
    await api.post('/sample/as', { role });
    // Nothing one person loaded may stay on screen for the next.
    if (role === 'client') go('/');
    await queries.resetQueries();
    toast(
      `You now see what ${role === 'client' ? 'a client' : `an ${role}`.replace('an owner', 'the owner').replace('an approver', 'an approver')} sees`,
    );
  };

  return (
    <>
      <header className="header">
        <a
          className="sr"
          href="#main"
          onClick={(e) => (e.preventDefault(), document.getElementById('main')?.focus())}
        >
          Skip to content
        </a>
        <Link href="/" className="mark">
          <Logo />
          Negsift
        </Link>
        {clients.length > 0 && (
          <Menu
            title={client ? `${client.name}. Switch client` : 'All clients. Choose a client'}
            className="hit switch"
            label={
              <>
                <span className="clip">{client?.name ?? 'All clients'}</span>
                <ChevronDown size={16} aria-hidden />
              </>
            }
          >
            {(close) => (
              <>
                {!reader && (
                  <Link href="/" onClick={close} aria-current={!client ? 'true' : undefined}>
                    All clients
                  </Link>
                )}
                {clients.map((c) => (
                  <Link
                    key={c.id}
                    href={`/c/${c.id}${reader ? '/reports' : current ? `/${current}` : ''}`}
                    onClick={close}
                    aria-current={c.id === id ? 'true' : undefined}
                  >
                    <span className="clip">{c.name}</span>
                    {!reader && <span>{waiting(c) || ''}</span>}
                  </Link>
                ))}
              </>
            )}
          </Menu>
        )}
        {client && !reader && phone && (
          <nav aria-label="Client pages">
            <Menu
              title={`${PAGES.find(([p]) => p === current)?.[1] ?? 'Review'}. Go to another page`}
              className="pages"
              label={
                <>
                  <span>{PAGES.find(([p]) => p === current)?.[1]}</span>
                  <ChevronDown size={18} aria-hidden />
                </>
              }
            >
              {(close) =>
                PAGES.map(([p, name]) => (
                  <Link
                    key={p}
                    href={`/c/${client.id}${p ? `/${p}` : ''}`}
                    onClick={close}
                    aria-current={current === p ? 'true' : undefined}
                  >
                    {name}
                  </Link>
                ))
              }
            </Menu>
          </nav>
        )}
        {client && !reader && !phone && (
          <nav aria-label="Client pages">
            {PAGES.map(([p, name]) => (
              <Link
                key={p}
                href={`/c/${client.id}${p ? `/${p}` : ''}`}
                aria-current={current === p ? 'page' : undefined}
              >
                {name}
              </Link>
            ))}
          </nav>
        )}
        <span className="push" />
        {person?.sample && (
          <span className="sample-tag">
            Demo
            <span className="hide-small">{store === 'loading' ? ', getting ready' : ' data'}</span>
          </span>
        )}
        <button
          type="button"
          className="hit theme"
          aria-label={dark ? 'Use the light theme' : 'Use the dark theme'}
          title={dark ? 'Light theme' : 'Dark theme'}
          onClick={switchTheme}
        >
          {dark ? <Sun size={19} aria-hidden /> : <Moon size={19} aria-hidden />}
        </button>
        {person && (
          <Menu
            title={`${person.name}, ${roleName(person.role)}`}
            className="hit"
            label={
              <>
                <UserRound size={19} aria-hidden />
                <span className="hide-small">{roleName(person.role)}</span>
              </>
            }
          >
            {(close) => (
              <>
                <div className="head">
                  {person.name}, {person.agency}
                </div>
                {person.sample && (
                  <>
                    <div className="head">See it as</div>
                    {ROLES.map((r) => (
                      <button
                        key={r.role}
                        type="button"
                        aria-current={r.role === person.role ? 'true' : undefined}
                        onClick={() => (close(), void be(r.role))}
                      >
                        <span>{r.name}</span>
                        <span
                          className="soft"
                          style={r.role === person.role ? { color: 'inherit' } : undefined}
                        >
                          {r.does}
                        </span>
                      </button>
                    ))}
                    <hr />
                  </>
                )}
                {client && !reader && (
                  <Link href={`/c/${client.id}/log`} onClick={close}>
                    Decision log
                  </Link>
                )}
                {person.role === 'owner' && (
                  <Link href="/agency" onClick={close}>
                    Agency and team
                  </Link>
                )}
                <button type="button" onClick={() => (close(), switchTheme())}>
                  {dark ? 'Light theme' : 'Dark theme'}
                </button>
                {me.accounts ? (
                  <button type="button" onClick={() => (close(), void signOut())}>
                    {person.sample ? 'Leave the demo' : 'Sign out'}
                  </button>
                ) : (
                  <button type="button" onClick={() => (close(), setStarting(true))}>
                    Start the demo again
                  </button>
                )}
              </>
            )}
          </Menu>
        )}
      </header>
      <main id="main" tabIndex={-1} style={{ outline: 0, minWidth: 0 }}>
        {store === 'failed' && (
          <div className="page narrow">
            <Note tone="warn">
              This browser would not open its storage, so changes can't be kept. You can still look
              around. A normal window in Chrome, Edge or Firefox works.
            </Note>
          </div>
        )}
        {children}
      </main>
      {starting && <StartAgain onClose={() => setStarting(false)} />}
    </>
  );
}

function StartAgain({ onClose }: { onClose: () => void }): ReactNode {
  const [, go] = useLocation();
  const queries = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const again = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.post('/sample', { today: today(), fresh: true });
      go('/');
      await queries.resetQueries();
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Start the demo again?"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Keep my work</Button>
          <Button kind="main" busy={busy} onClick={() => void again()}>
            Start again
          </Button>
        </>
      }
    >
      <p>
        Your decisions, and any clients and files you added in this browser, are removed. The demo
        shops go back to how they were.
      </p>
      {error && <Note tone="bad">{error}</Note>}
    </Dialog>
  );
}
