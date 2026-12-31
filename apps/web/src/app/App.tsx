import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Component } from 'react';
import { Redirect, Route, Switch, useLocation } from 'wouter';
import { whenBusy } from '../lib/api.ts';
import { useClients, useMe, useStore } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Loaded, Note } from '../ui/ui.tsx';
import { Clients } from './Clients.tsx';
import { Gate, Join } from './Gate.tsx';
import { Review } from './Review.tsx';
import { Shell } from './Shell.tsx';

const Import = lazy(() => import('./Import.tsx'));
const Uploads = lazy(() => import('./Uploads.tsx'));
const Results = lazy(() => import('./Results.tsx'));
const Reports = lazy(() => import('./Reports.tsx'));
const Report = lazy(() => import('./Report.tsx'));
const Log = lazy(() => import('./Log.tsx'));
const Settings = lazy(() => import('./Settings.tsx'));
const Checks = lazy(() => import('./Checks.tsx'));
const Scorecard = lazy(() => import('./Scorecard.tsx'));
const Audit = lazy(() => import('./Audit.tsx'));
const Agency = lazy(() => import('./Agency.tsx'));

/** If a screen breaks, the rest of the app stays usable and the person learns nothing was lost. */
class Safe extends Component<{ children: ReactNode; at: string }, { failed: boolean }> {
  override state = { failed: false };
  static getDerivedStateFromError(): { failed: boolean } {
    return { failed: true };
  }
  override componentDidUpdate(before: { at: string }): void {
    if (this.state.failed && before.at !== this.props.at) this.setState({ failed: false });
  }
  override render(): ReactNode {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="page narrow">
        <h1>This screen stopped working</h1>
        <p>Your data and decisions are safe. Reload the page, or pick another one from the top.</p>
        <div>
          <button type="button" className="btn main" onClick={() => location.reload()}>
            Reload
          </button>
        </div>
      </div>
    );
  }
}

export function App(): ReactNode {
  const me = useMe();
  const [busy, setBusy] = useState(false);
  useEffect(() => whenBusy(() => setBusy(true)), []);
  const store = useStore();
  const queries = useQueryClient();
  const before = useRef(store);
  // The database may hold more than the prepared demo, if the visitor worked here earlier.
  useEffect(() => {
    if (before.current === 'loading' && store === 'ready') void queries.invalidateQueries();
    before.current = store;
  }, [store, queries]);
  if (busy && (!me.data || store === 'loading')) {
    return (
      <div className="page narrow">
        <Note>
          Negsift is open in another tab. Close that one and this page continues by itself.
        </Note>
      </div>
    );
  }
  return (
    <Loaded query={me} lines={3}>
      {(data) => (
        <Switch>
          <Route path="/join/:token">{({ token }) => <Join token={token} />}</Route>
          <Route>{data.person ? <SignedIn me={data} /> : <Gate accounts={data.accounts} />}</Route>
        </Switch>
      )}
    </Loaded>
  );
}

const OPENS: Record<string, readonly [client: string, page: string]> = {
  review: ['Harborline Pets', ''],
  results: ['Harborline Pets', '/results'],
  uploads: ['Harborline Pets', '/uploads'],
  report: ['Harborline Pets', '/reports'],
  amazon: ['Harborline Pets', '/checks/amazon'],
  tracking: ['Kettle & Wren', '/checks/tracking'],
  pmax: ['Kettle & Wren', '/checks/pmax'],
  shop: ['Kettle & Wren', '/checks/shop'],
  meta: ['Kettle & Wren', '/checks/meta'],
  change: ['Kettle & Wren', '/checks/change'],
  scorecard: ['Kettle & Wren', '/scorecard'],
  profit: ['Harborline Pets', '/checks/amazon'],
  audit: ['Kettle & Wren', '/audit'],
};

function SignedIn({ me }: { me: Me }): ReactNode {
  const clients = useClients();
  const [path, go] = useLocation();
  // Links from the public pages open one screen of the demo, such as ?go=tracking.
  const wanted = useRef(new URLSearchParams(location.search).get('go'));
  useEffect(() => {
    const place = OPENS[wanted.current ?? ''];
    const client = clients.data?.find((c) => c.name === place?.[0]);
    if (!place || !client) return;
    wanted.current = null;
    go(`/c/${client.id}${place[1]}`, { replace: true });
  }, [clients.data, go]);
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);
  const reader = me.person?.role === 'client';
  const page = (id: string, render: (client: Client) => ReactNode): ReactNode => (
    <Loaded query={clients}>
      {(list) => {
        const client = list.find((c) => c.id === id);
        return client ? (
          <Suspense fallback={<div className="page" aria-busy="true" />}>{render(client)}</Suspense>
        ) : (
          <div className="page">
            <h1>This client isn't here</h1>
            <p>It may have been archived, or you may not have access to it.</p>
          </div>
        );
      }}
    </Loaded>
  );
  return (
    <Shell me={me} clients={clients.data ?? []}>
      <Safe at={path}>
        <Switch>
          <Route path="/c/:id/reports/:report">
            {({ id, report }) => page(id, (c) => <Report client={c} id={report} me={me} />)}
          </Route>
          <Route path="/c/:id/reports">
            {({ id }) => page(id, (c) => <Reports client={c} me={me} />)}
          </Route>
          {reader && (
            <Route>
              <Loaded query={clients}>
                {(list) => <Redirect to={list[0] ? `/c/${list[0].id}/reports` : '/'} replace />}
              </Loaded>
            </Route>
          )}
          <Route path="/">
            <Clients query={clients} me={me} />
          </Route>
          <Route path="/agency">
            <Suspense>
              <Agency me={me} clients={clients.data ?? []} />
            </Suspense>
          </Route>
          <Route path="/c/:id/checks/:tab?">
            {({ id, tab }) => page(id, (c) => <Checks client={c} tab={tab} />)}
          </Route>
          <Route path="/c/:id/scorecard">
            {({ id }) => page(id, (c) => <Scorecard client={c} me={me} />)}
          </Route>
          <Route path="/c/:id/audit">
            {({ id }) => page(id, (c) => <Audit client={c} me={me} />)}
          </Route>
          <Route path="/c/:id/import">
            {({ id }) => page(id, (c) => <Import key={c.id} client={c} me={me} />)}
          </Route>
          <Route path="/c/:id/uploads">
            {({ id }) => page(id, (c) => <Uploads client={c} me={me} />)}
          </Route>
          <Route path="/c/:id/results">{({ id }) => page(id, (c) => <Results client={c} />)}</Route>
          <Route path="/c/:id/log">{({ id }) => page(id, (c) => <Log client={c} />)}</Route>
          <Route path="/c/:id/settings">
            {({ id }) => page(id, (c) => <Settings key={c.id} client={c} me={me} />)}
          </Route>
          <Route path="/c/:id/:tab?">
            {({ id, tab }) =>
              page(id, (c) => <Review key={c.id} client={c} me={me} tab={tab ?? 'queue'} />)
            }
          </Route>
          <Route>
            <Redirect to="/" replace />
          </Route>
        </Switch>
      </Safe>
    </Shell>
  );
}
