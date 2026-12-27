import { useQuery } from '@tanstack/react-query';
import { ClipboardCopy, Download } from 'lucide-react';
import { useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import type { ExportResult } from '@negsift/formats';
import { EXPORTERS } from '@negsift/formats';
import type { Platform } from '@negsift/engine';
import { api, save } from '../lib/api.ts';
import { cash, formatDay, plural, today, when } from '../lib/format.ts';
import { canApprove, useRefresh } from '../lib/session.ts';
import type { Account, Client, Me } from '../lib/types.ts';
import { Button, Dialog, Loaded, messageOf, Note, useToast } from '../ui/ui.tsx';

type Summary = Omit<ExportResult, 'files' | 'undo'>;
interface ExportRow {
  readonly id: string;
  readonly kind: 'changes' | 'undo';
  readonly undoes: string | null;
  /** Changes that no uploaded undo file has taken back. */
  readonly notUndone: number;
  readonly accountId: string;
  readonly account: string;
  readonly platform: Platform;
  readonly currency: string;
  readonly at: string;
  readonly by: string;
  readonly uploadedOn: string | null;
  readonly changes: number;
  readonly summary: Summary;
  readonly files: readonly string[];
  readonly undoFiles: readonly string[];
}

export default function Uploads({ client, me }: { client: Client; me: Me }): ReactNode {
  const query = useQuery({
    queryKey: ['exports', client.id],
    queryFn: async () =>
      (await api.get<{ exports: ExportRow[] }>(`/clients/${client.id}/exports`)).exports,
  });
  const may = canApprove(me);
  return (
    <div className="page">
      <div className="page-head">
        <div>
          <h1>Upload files</h1>
          <p>
            Approved changes become one file per ad account. You upload it. Nothing is ever sent for
            you.
          </p>
        </div>
      </div>
      {(client.counts.approved ?? 0) === 0 && (
        <div className="row">
          <p>Nothing is approved and waiting right now.</p>
          <Link href={`/c/${client.id}`} className="btn small">
            Go to the queue
          </Link>
        </div>
      )}
      {client.accounts.map((a) => (
        <Ready key={a.id} client={client} account={a} may={may} />
      ))}
      <Loaded query={query}>
        {(rows) =>
          rows.length === 0 ? null : (
            <section className="stack">
              <h2>Files made so far</h2>
              {rows.map((r) => (
                <Made
                  key={r.id}
                  client={client}
                  row={r}
                  pendingUndo={rows.some((u) => u.undoes === r.id && !u.uploadedOn)}
                  may={may}
                  sample={me.person?.sample ?? false}
                />
              ))}
            </section>
          )
        }
      </Loaded>
    </div>
  );
}

function Ready({
  client,
  account,
  may,
}: {
  client: Client;
  account: Account;
  may: boolean;
}): ReactNode {
  const refresh = useRefresh();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const query = useQuery({
    queryKey: ['export-preview', client.id, account.id],
    queryFn: () =>
      api.get<Summary & { approved: number }>(
        `/clients/${client.id}/exports/preview/${account.id}`,
      ),
    staleTime: 0,
  });
  const make = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.post(`/clients/${client.id}/exports/create/${account.id}`);
      await refresh();
      toast('File made. Download it below');
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  return (
    <Loaded query={query} lines={2}>
      {(p) =>
        p.approved === 0 ? null : (
          <section className="sheet fact stack">
            <div className="row">
              <div>
                <h2 style={{ margin: 0 }}>{account.label}</h2>
                <p className="soft" style={{ margin: '0.2rem 0 0' }}>
                  {plural(p.approved, 'approved change')} for {EXPORTERS[account.platform].target}
                </p>
              </div>
              <span className="push" />
              {may ? (
                <Button
                  kind="main"
                  busy={busy}
                  disabled={p.rows.length === 0 && p.manual.length === 0}
                  onClick={() => void make()}
                >
                  Make the file
                </Button>
              ) : (
                <span className="soft">An approver makes the file</span>
              )}
            </div>
            <Contents summary={p} currency={account.currency} />
            {p.withheld.some((w) =>
              /bulk (?:file|download|operations)|keyword list/i.test(w.reason),
            ) && (
              <div>
                <Link href={`/c/${client.id}/import`} className="btn small">
                  Import the account setup
                </Link>
              </div>
            )}
          </section>
        )
      }
    </Loaded>
  );
}

function Contents({ summary: s, currency }: { summary: Summary; currency: string }): ReactNode {
  const [all, setAll] = useState(false);
  const toast = useToast();
  return (
    <>
      {s.rows.length > 0 && (
        <div className="table-scroll">
          <table className="small-table">
            <thead>
              <tr>
                <th scope="col">What will change</th>
                <th scope="col">Before</th>
                <th scope="col">After</th>
              </tr>
            </thead>
            <tbody>
              {s.rows.slice(0, all ? undefined : 8).map((r, i) => (
                <tr key={i}>
                  <td>
                    {r.what}
                    <div className="soft">{r.where}</div>
                  </td>
                  <td>{r.from === null ? '–' : cash(r.from, currency)}</td>
                  <td>
                    {r.to === null
                      ? r.what.startsWith('Block')
                        ? 'Blocked'
                        : '–'
                      : cash(r.to, currency)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          {!all && s.rows.length > 8 && (
            <Button small kind="plain" onClick={() => setAll(true)}>
              Show all {s.rows.length}
            </Button>
          )}
        </div>
      )}
      {s.manual.map((m) => (
        <div key={m.title} className="stack" style={{ gap: '0.5rem' }}>
          <h3>By hand: {m.title}</h3>
          <p className="soft">{m.how}</p>
          <pre className="paste">{m.lines.join('\n')}</pre>
          <div>
            <Button
              small
              onClick={() =>
                void navigator.clipboard.writeText(m.lines.join('\n')).then(
                  () => toast('Copied'),
                  () => toast('Copying was blocked. Select the lines instead'),
                )
              }
            >
              <ClipboardCopy size={16} aria-hidden />
              Copy {plural(m.lines.length, 'line')}
            </Button>
          </div>
        </div>
      ))}
      {s.withheld.length > 0 && (
        <Note tone="warn">
          <b>{plural(s.withheld.length, 'change')} can't go in a file yet</b>
          <ul>
            {[...Map.groupBy(s.withheld, (w) => w.reason)].map(([reason, list]) => (
              <li key={reason}>
                {list.length > 1 ? `${list.length} times: ` : ''}
                {reason}
              </li>
            ))}
          </ul>
        </Note>
      )}
      {s.notes.map((n) => (
        <p key={n} className="soft">
          {n}
        </p>
      ))}
    </>
  );
}

function Made({
  client,
  row,
  pendingUndo,
  may,
  sample,
}: {
  client: Client;
  row: ExportRow;
  /** An undo file was made and is waiting to be uploaded. */
  pendingUndo: boolean;
  may: boolean;
  sample: boolean;
}): ReactNode {
  const refresh = useRefresh();
  const toast = useToast();
  const [open, setOpen] = useState(!row.uploadedOn);
  const [marking, setMarking] = useState(false);
  const [busy, setBusy] = useState('');
  const base = `/clients/${client.id}/exports/${row.id}`;
  const doing = async (name: string, work: () => Promise<unknown>, done: string): Promise<void> => {
    setBusy(name);
    try {
      await work();
      await refresh();
      if (done) toast(done);
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy('');
    }
  };
  const fetchFile = (part: 'files' | 'undo', n: number): void =>
    void api.file(`${base}/${part}/${n}`).then(save, (e: unknown) => toast(messageOf(e)));
  return (
    <section className="sheet fact stack">
      <div className="row">
        <div>
          <h3>
            {row.kind === 'undo' ? 'Undo file for ' : ''}
            {row.account}
            {row.kind === 'changes' ? `, ${plural(row.changes, 'change')}` : ''}
          </h3>
          <p className="soft">
            {row.by}, {when(row.at)}.{' '}
            {row.uploadedOn ? `Uploaded ${formatDay(row.uploadedOn)}.` : 'Not uploaded yet.'}
            {row.kind === 'changes' && row.notUndone < row.changes
              ? row.notUndone === 0
                ? ' All of it was undone.'
                : ` ${row.changes - row.notUndone} of ${row.changes} undone.`
              : ''}
          </p>
        </div>
        <span className="push" />
        {row.files.map((name, n) => (
          <Button
            key={name}
            small
            kind={row.uploadedOn ? undefined : 'main'}
            onClick={() => fetchFile('files', n)}
            title={name}
          >
            <Download size={16} aria-hidden />
            {row.files.length > 1 ? `Download ${n + 1}` : 'Download'}
          </Button>
        ))}
        {may && !row.uploadedOn && (
          <Button small onClick={() => setMarking(true)}>
            I uploaded it
          </Button>
        )}
        <Button small kind="plain" aria-expanded={open} onClick={() => setOpen(!open)}>
          {open ? 'Hide details' : 'Details'}
        </Button>
      </div>
      {open && (
        <>
          <Contents summary={row.summary} currency={row.currency} />
          <div className="row">
            {row.undoFiles.map((name, n) => (
              <Button key={name} small onClick={() => fetchFile('undo', n)} title={name}>
                <Download size={16} aria-hidden />
                Old bids, to go back
              </Button>
            ))}
            {may &&
              row.uploadedOn &&
              row.kind === 'changes' &&
              row.notUndone > 0 &&
              !pendingUndo && (
                <Button
                  small
                  busy={busy === 'undo'}
                  onClick={() =>
                    void doing(
                      'undo',
                      () => api.post(`${base}/undo`),
                      'Undo file made. It is at the top of this list',
                    )
                  }
                >
                  {row.notUndone < row.changes ? 'Undo the rest' : 'Undo everything in this file'}
                </Button>
              )}
            {may && !row.uploadedOn && (
              <Button
                small
                kind="plain"
                busy={busy === 'discard'}
                onClick={() =>
                  void doing(
                    'discard',
                    () => api.delete(base),
                    'Discarded. The changes are approved again',
                  )
                }
              >
                Discard this file
              </Button>
            )}
          </div>
        </>
      )}
      {marking && (
        <MarkUploaded
          sample={sample}
          // Sample reports end last week, so that is when a sample upload has to happen to show up in the next one.
          first={
            sample
              ? (client.accounts.find((a) => a.id === row.accountId)?.lastDay ?? today())
              : today()
          }
          onClose={() => setMarking(false)}
          onDone={(on) => (
            setMarking(false),
            void doing(
              'mark',
              () => api.post(`${base}/uploaded`, { on }),
              'Noted. Import the next report to see what happened',
            )
          )}
        />
      )}
    </section>
  );
}

function MarkUploaded({
  first,
  sample,
  onDone,
  onClose,
}: {
  first: string;
  sample: boolean;
  onDone: (on: string) => void;
  onClose: () => void;
}): ReactNode {
  const [on, setOn] = useState(first);
  return (
    <Dialog
      title="When did you upload it?"
      onClose={onClose}
      actions={
        <Button kind="main" disabled={!on} onClick={() => onDone(on)}>
          Save
        </Button>
      }
    >
      <label className="field">
        <span>Upload day</span>
        <input
          className="input"
          type="date"
          value={on}
          max={today()}
          autoFocus
          onChange={(e) => setOn(e.target.value)}
        />
        <small>
          Results compare the days before this one with the days after it. Leave this until the
          platform has accepted the file.
          {sample &&
            " The sample reports end on this day, so the sample pretends you uploaded it then. That way next week's report shows what changed."}
        </small>
      </label>
    </Dialog>
  );
}
