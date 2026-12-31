import { useQuery } from '@tanstack/react-query';
import { FileDown, FileSpreadsheet, Trash2 } from 'lucide-react';
import { useCallback, useRef, useState } from 'react';
import type { ReactNode } from 'react';
import { Link } from 'wouter';
import { EXTRA_NAMES, forShop } from '@negsift/engine';
import type { Platform } from '@negsift/engine';
import { FIELD_NAMES, FORMATS, missingFields, REQUIRED } from '@negsift/formats';
import type { Field } from '@negsift/formats';
import { api, RequestError } from '../lib/api.ts';
import { cash, count, formatDay, PLATFORM_SHORT, plural, when } from '../lib/format.ts';
import { choiceFrom, importFile, lookAt } from '../lib/importer.ts';
import type { Imported, Looked } from '../lib/importer.ts';
import { useRefresh } from '../lib/session.ts';
import type { Account, Client, Me } from '../lib/types.ts';
import type { ReadChoice } from '../workers/import.worker.ts';
import { Button, Dialog, Loaded, messageOf, Note, useToast } from '../ui/ui.tsx';

interface Item {
  readonly id: number;
  readonly file: File;
}

export default function Import({ client, me }: { client: Client; me: Me }): ReactNode {
  const [items, setItems] = useState<readonly Item[]>([]);
  const next = useRef(0);
  const add = useCallback((files: Iterable<File>) => {
    const added = [...files].map((file) => ({ id: ++next.current, file }));
    setItems((now) => [...added, ...now]);
  }, []);
  return (
    <div className="page">
      <Drop onFiles={add} />
      {me.person?.sample && client.accounts.length > 0 && (
        <SampleFiles client={client} onFiles={add} />
      )}
      {items.map((item) => (
        <FileCard
          key={item.id}
          client={client}
          file={item.file}
          onRemove={() => setItems((now) => now.filter((i) => i.id !== item.id))}
        />
      ))}
      <Imports client={client} />
    </div>
  );
}

function Drop({ onFiles }: { onFiles: (files: Iterable<File>) => void }): ReactNode {
  const [over, setOver] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  return (
    <section
      className="drop"
      data-over={over}
      onDragOver={(e) => (e.preventDefault(), setOver(true))}
      onDragLeave={(e) =>
        e.currentTarget.contains(e.relatedTarget as Node | null) || setOver(false)
      }
      onDrop={(e) => {
        e.preventDefault();
        setOver(false);
        onFiles(e.dataTransfer.files);
      }}
    >
      <h1>Drop your reports here</h1>
      <p>
        Search term reports and bulk files from Amazon, Walmart, Google and Microsoft, and the shop
        and Amazon reports for the checks. CSV, Excel or zip.
      </p>
      <Button kind="main" onClick={() => input.current?.click()}>
        <FileSpreadsheet size={19} aria-hidden />
        Choose files
      </Button>
      <input
        ref={input}
        type="file"
        multiple
        hidden
        accept=".csv,.tsv,.txt,.xlsx,.zip"
        onChange={(e) => {
          onFiles(e.target.files ?? []);
          e.target.value = '';
        }}
      />
    </section>
  );
}

function SampleFiles({
  client,
  onFiles,
}: {
  client: Client;
  onFiles: (files: Iterable<File>) => void;
}): ReactNode {
  const [busy, setBusy] = useState('');
  const toast = useToast();
  const fetchFile = async (which: 'next' | 'setup', account: Account): Promise<void> => {
    setBusy(`${which}${account.id}`);
    try {
      onFiles([await api.file(`/clients/${client.id}/sample/${which}/${account.id}`)]);
    } catch (e) {
      toast(messageOf(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <section className="sheet fact">
      <h2>No files at hand? Use next week's</h2>
      <p>
        The demo shops keep trading. Searches you blocked and marked as uploaded are gone from these
        reports.
      </p>
      <div className="row" style={{ marginTop: '0.875rem' }}>
        {client.accounts.map((a) => (
          <Button
            key={a.id}
            small
            busy={busy === `next${a.id}`}
            onClick={() => void fetchFile('next', a)}
          >
            <FileDown size={16} aria-hidden />
            {a.label}, week after {a.lastDay ? formatDay(a.lastDay, false) : ''}
          </Button>
        ))}
        {client.accounts.map((a) => (
          <Button
            key={a.id}
            small
            kind="plain"
            busy={busy === `setup${a.id}`}
            onClick={() => void fetchFile('setup', a)}
          >
            {a.label} bulk file
          </Button>
        ))}
      </div>
    </section>
  );
}

type Stage =
  | { readonly at: 'ready' }
  | {
      readonly at: 'working';
      readonly share: number;
      readonly rows: number;
      readonly judging: boolean;
    }
  | { readonly at: 'done'; readonly result: Imported | null }
  | { readonly at: 'failed'; readonly error: RequestError };

function FileCard({
  client,
  file,
  onRemove,
}: {
  client: Client;
  file: File;
  onRemove: () => void;
}): ReactNode {
  const [formatId, setFormatId] = useState<string>();
  const query = useQuery({
    queryKey: ['look', client.id, file.name, file.size, file.lastModified, formatId],
    queryFn: async () => {
      const { mappings } = await api.get<{
        mappings: { signature: string; formatId: string; mapping: ReadChoice['mapping'] }[];
      }>(`/clients/${client.id}/mappings`);
      return lookAt({ type: 'look', file, mappings, ...(formatId ? { formatId } : {}) });
    },
    staleTime: Infinity,
    gcTime: 0,
    retry: false,
  });
  return (
    <section className="sheet file" aria-label={file.name}>
      <div className="file-top">
        <div>
          <h2 style={{ overflowWrap: 'anywhere' }}>{file.name}</h2>
          <p className="soft">
            {file.size > 1_000_000
              ? `${(file.size / 1_000_000).toFixed(1)} MB`
              : `${Math.max(1, Math.round(file.size / 1000))} KB`}
          </p>
        </div>
        <Button small kind="plain" onClick={onRemove}>
          Remove
        </Button>
      </div>
      {query.data?.extra ? (
        <ExtraFile client={client} file={file} read={query.data.extra} />
      ) : query.data ? (
        <Prepared
          key={formatId}
          client={client}
          file={file}
          looked={query.data}
          onFormat={setFormatId}
        />
      ) : query.error ? (
        <Note tone="bad">{messageOf(query.error)}</Note>
      ) : (
        <div className="meter" role="progressbar" aria-label="Looking at the file">
          <i style={{ transform: 'scaleX(0.3)' }} />
        </div>
      )}
    </section>
  );
}

/** A file for the checks: named, counted, and added in one step. */
function ExtraFile({
  client,
  file,
  read,
}: {
  client: Client;
  file: File;
  read: NonNullable<Looked['extra']>;
}): ReactNode {
  const { extra, skipped } = read;
  const refresh = useRefresh();
  const platform = AMAZON.has(extra.kind) ? 'amazon' : 'google';
  const fitting = client.accounts.filter(
    (a) => a.platform === platform && (!extra.currency || a.currency === extra.currency),
  );
  const [accountId, setAccountId] = useState(fitting[0]?.id ?? '');
  const [state, setState] = useState<'ready' | 'busy' | 'done'>('ready');
  const [error, setError] = useState('');
  const shop = forShop(extra.kind);
  const store = async (): Promise<void> => {
    setState('busy');
    setError('');
    try {
      await api.post(`/clients/${client.id}/extras`, {
        accountId: shop ? null : accountId,
        fileName: file.name,
        extra,
      });
      await refresh();
      setState('done');
    } catch (e) {
      setError(messageOf(e));
      setState('ready');
    }
  };
  return (
    <>
      <p>
        <b>{EXTRA_NAMES[extra.kind]}</b>, {plural(extra.rows.length, 'line')}
        {extra.from && extra.to
          ? `, ${formatDay(extra.from, false)} to ${formatDay(extra.to)}`
          : ''}
        .{' '}
        {extra.kind === 'orders'
          ? 'Customer names and addresses are not read, and emails are not kept.'
          : ''}
      </p>
      {skipped > 0 && (
        <Note tone="warn">{plural(skipped, 'line')} could not be read and will be left out.</Note>
      )}
      {!shop && fitting.length === 0 && (
        <Note tone="bad">
          This client has no {PLATFORM_SHORT[platform]} account
          {extra.currency ? ` in ${extra.currency}` : ''} yet. Import its search term report first.
        </Note>
      )}
      {!shop && fitting.length > 1 && (
        <div className="choices">
          <label className="field">
            <span>Ad account</span>
            <select
              className="input"
              value={accountId}
              onChange={(e) => setAccountId(e.target.value)}
            >
              {fitting.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.label} ({a.currency})
                </option>
              ))}
            </select>
          </label>
        </div>
      )}
      {error && <Note tone="bad">{error}</Note>}
      <div className="row">
        {state === 'done' ? (
          <Link href={`/c/${client.id}/checks`} className="btn main">
            Open the checks
          </Link>
        ) : (
          <Button
            kind="main"
            busy={state === 'busy'}
            disabled={!shop && !accountId}
            onClick={() => void store()}
          >
            Add to the checks
          </Button>
        )}
      </div>
    </>
  );
}

const AMAZON: ReadonlySet<string> = new Set([
  'placement',
  'products',
  'purchased',
  'share',
  'budget',
]);

function Prepared({
  client,
  file,
  looked,
  onFormat,
}: {
  client: Client;
  file: File;
  looked: Looked;
  onFormat: (id: string) => void;
}): ReactNode {
  const { look, setup } = looked;
  const refresh = useRefresh();
  const format =
    look?.candidates.find((c) => c.id === look.formatId) ??
    FORMATS.find((f) => f.id === look?.formatId);
  const platform: Platform | undefined = setup?.platform ?? format?.platform;
  const fitting = client.accounts.filter((a) => a.platform === platform);
  // A file in another currency belongs to an account that isn't here yet.
  const likely = look?.currency ? fitting.find((a) => a.currency === look.currency) : fitting[0];
  const [accountId, setAccountId] = useState(likely?.id ?? 'new');
  const account = client.accounts.find((a) => a.id === accountId);
  const [label, setLabel] = useState(platform ? PLATFORM_SHORT[platform] : '');
  const [currency, setCurrency] = useState(look?.currency ?? 'USD');
  const money = account?.currency ?? currency.toUpperCase();
  const [choice, setChoice] = useState<ReadChoice | null>(() =>
    look ? choiceFrom(look, money) : null,
  );
  const missing = choice ? missingFields(choice.mapping) : [];
  const [mapping, setMapping] = useState(missing.length > 0);
  const [stage, setStage] = useState<Stage>({ at: 'ready' });
  const noDates =
    !!choice &&
    choice.mapping.day === undefined &&
    choice.mapping.week === undefined &&
    choice.mapping.startDay === undefined &&
    choice.mapping.period === undefined;

  const run = async (over: { again?: boolean; replace?: boolean } = {}): Promise<void> => {
    if (!platform) return;
    setStage({ at: 'working', share: 0, rows: 0, judging: !choice });
    try {
      let id = accountId;
      if (id === 'new') {
        const zone = Intl.DateTimeFormat().resolvedOptions().timeZone;
        id = (
          await api.post<{ id: string }>(`/clients/${client.id}/accounts`, {
            platform,
            label: label.trim() || PLATFORM_SHORT[platform],
            currency: money,
            timeZone: zone,
          })
        ).id;
        setAccountId(id);
      }
      if (setup) {
        await api.post(`/clients/${client.id}/setup`, {
          accountId: id,
          fileName: file.name,
          fileHash: looked.hash,
          bytes: file.size,
          entities: setup.entities,
        });
      }
      let result: Imported | null = null;
      if (choice && look) {
        if (mapping)
          await api.put(`/clients/${client.id}/mappings`, {
            signature: look.signature,
            formatId: choice.formatId,
            mapping: choice.mapping,
          });
        result = await importFile({
          clientId: client.id,
          accountId: id,
          file,
          hash: looked.hash,
          choice: { ...choice, currency: money },
          ...over,
          onProgress: (share, rows, now) =>
            setStage({ at: 'working', share, rows, judging: now === 'judging' }),
        });
      }
      setStage({ at: 'done', result });
      await refresh();
    } catch (e) {
      setStage({ at: 'failed', error: e instanceof RequestError ? e : new RequestError(500, {}) });
      if (accountId === 'new') await refresh();
    }
  };

  if (stage.at === 'done') return <Done client={client} result={stage.result} setup={!!setup} />;
  if (stage.at === 'working') {
    return (
      <div className="stack" style={{ gap: '0.5rem' }}>
        <div
          className="meter"
          role="progressbar"
          aria-label="Importing"
          aria-valuemin={0}
          aria-valuemax={100}
          aria-valuenow={Math.round(stage.share * 100)}
        >
          <i style={{ transform: `scaleX(${stage.judging ? 1 : Math.max(0.02, stage.share)})` }} />
        </div>
        <p aria-live="polite">
          {stage.judging ? 'Weighing the evidence' : `${plural(stage.rows, 'line')} read`}
        </p>
      </div>
    );
  }
  if (!platform && !choice) {
    return (
      <>
        <Note tone="warn">
          {looked.problem ?? "This doesn't look like a report from one of the four platforms."}
        </Note>
        {look && <FormatPicker value="" onPick={onFormat} />}
      </>
    );
  }
  const duplicate = stage.at === 'failed' && stage.error.code === 'duplicate';
  const overlap = stage.at === 'failed' && stage.error.code === 'partial_overlap';
  return (
    <>
      <p>
        <b>
          {platform && PLATFORM_SHORT[platform]}: {format?.name ?? 'account setup'}
        </b>
        {setup && look ? ', with the account setup in the same file' : ''}
        {setup && !look
          ? `, ${plural(setup.entities.length, 'item')}. It gives the IDs and current bids that upload files need.`
          : ''}
      </p>
      {format && 'note' in format && format.note && <Note tone="warn">{format.note}</Note>}
      {look?.caution && <Note tone="warn">{look.caution}</Note>}
      {look && look.advice.length > 0 && <Note>{look.advice.join(' ')}</Note>}
      {look?.currency && account && account.currency !== look.currency && (
        <Note tone="bad">
          This file is in {look.currency}, but {account.label} uses {account.currency}. Choose
          another account or add a new one.
        </Note>
      )}
      <div className="choices">
        <label className="field">
          <span>Ad account</span>
          <select
            className="input"
            value={accountId}
            onChange={(e) => setAccountId(e.target.value)}
          >
            {fitting.map((a) => (
              <option key={a.id} value={a.id}>
                {a.label} ({a.currency})
              </option>
            ))}
            <option value="new">A new account</option>
          </select>
        </label>
        {accountId === 'new' && (
          <>
            <label className="field">
              <span>Call it</span>
              <input
                className="input"
                value={label}
                maxLength={80}
                onChange={(e) => setLabel(e.target.value)}
              />
            </label>
            <label className="field">
              <span>Currency</span>
              <input
                className="input"
                value={currency}
                maxLength={3}
                onChange={(e) => setCurrency(e.target.value.toUpperCase())}
                style={{ textTransform: 'uppercase' }}
              />
              {look && !look.currency && <small>The file doesn't say, so check this one.</small>}
            </label>
          </>
        )}
        {choice && look && look.dateOrder === null && (
          <label className="field">
            <span>Dates in this file are</span>
            <select
              className="input"
              value={choice.dateOrder}
              onChange={(e) => setChoice({ ...choice, dateOrder: e.target.value as 'mdy' })}
            >
              <option value="mdy">Month first, 03/04 is 4 March</option>
              <option value="dmy">Day first, 03/04 is 3 April</option>
            </select>
            <small>Every date here could be read both ways.</small>
          </label>
        )}
        {choice && look && look.decimalMark === null && (
          <label className="field">
            <span>1,234 in this file is</span>
            <select
              className="input"
              value={choice.decimalMark}
              onChange={(e) => setChoice({ ...choice, decimalMark: e.target.value as '.' })}
            >
              <option value=".">One thousand two hundred thirty-four</option>
              <option value=",">One and a bit</option>
            </select>
          </label>
        )}
        {choice && noDates && (
          <>
            {(['from', 'to'] as const).map((side) => (
              <label key={side} className="field">
                <span>{side === 'from' ? 'First day' : 'Last day'}</span>
                <input
                  className="input"
                  type="date"
                  value={choice.range?.[side] ?? ''}
                  onChange={(e) =>
                    setChoice({
                      ...choice,
                      range: {
                        from: choice.range?.from ?? e.target.value,
                        to: choice.range?.to ?? e.target.value,
                        [side]: e.target.value,
                      },
                    })
                  }
                />
                {side === 'from' && !look?.range && (
                  <small>This report doesn't show its period.</small>
                )}
              </label>
            ))}
          </>
        )}
      </div>
      {choice && look && (
        <>
          {mapping ? (
            <Columns
              headers={look.headers}
              choice={choice}
              onChange={setChoice}
              onFormat={onFormat}
            />
          ) : (
            <div>
              <Button small kind="plain" onClick={() => setMapping(true)}>
                Check the columns
              </Button>
            </div>
          )}
          <Preview look={look} choice={choice} />
        </>
      )}
      {stage.at === 'failed' && (
        <Note tone={duplicate || overlap ? 'warn' : 'bad'}>{stage.error.message}</Note>
      )}
      <div className="row">
        {duplicate ? (
          <Button kind="main" onClick={() => void run({ again: true })}>
            Import it again
          </Button>
        ) : overlap ? (
          <Button kind="main" onClick={() => void run({ replace: true, again: true })}>
            Replace the older report
          </Button>
        ) : (
          <Button
            kind="main"
            disabled={
              missing.length > 0 ||
              (noDates && !choice?.range) ||
              !/^[A-Z]{3}$/.test(money) ||
              (!!look?.currency && !!account && account.currency !== look.currency)
            }
            onClick={() => void run()}
          >
            {setup && !choice ? 'Import setup' : 'Import'}
          </Button>
        )}
        {missing.length > 0 && (
          <span className="error">
            Still needed: {missing.map((f) => FIELD_NAMES[f].toLowerCase()).join(', ')}
          </span>
        )}
      </div>
    </>
  );
}

function FormatPicker({
  value,
  onPick,
}: {
  value: string;
  onPick: (id: string) => void;
}): ReactNode {
  return (
    <label className="field" style={{ maxWidth: 420 }}>
      <span>What kind of report is it?</span>
      <select className="input" value={value} onChange={(e) => onPick(e.target.value)}>
        <option value="" disabled>
          Choose
        </option>
        {FORMATS.map((f) => (
          <option key={f.id} value={f.id}>
            {PLATFORM_SHORT[f.platform]}: {f.name}
          </option>
        ))}
      </select>
    </label>
  );
}

const SHOWN: readonly Field[] = [
  ...REQUIRED,
  'sales',
  'day',
  'week',
  'startDay',
  'endDay',
  'period',
  'adGroup',
  'target',
  'matchType',
  'impressions',
  'currency',
  'adProduct',
];

function Columns({
  headers,
  choice,
  onChange,
  onFormat,
}: {
  headers: readonly string[];
  choice: ReadChoice;
  onChange: (c: ReadChoice) => void;
  onFormat: (id: string) => void;
}): ReactNode {
  return (
    <div className="stack">
      <FormatPicker value={choice.formatId} onPick={onFormat} />
      <div className="choices">
        {SHOWN.map((field) => (
          <label key={field} className="field">
            <span>
              {FIELD_NAMES[field]}
              {REQUIRED.includes(field) ? '' : <span className="soft"> (optional)</span>}
            </span>
            <select
              className="input"
              aria-invalid={
                (REQUIRED.includes(field) && choice.mapping[field] === undefined) || undefined
              }
              value={choice.mapping[field] ?? ''}
              onChange={(e) => {
                const mapping = { ...choice.mapping };
                if (e.target.value === '') delete mapping[field];
                else mapping[field] = Number(e.target.value);
                onChange({ ...choice, mapping });
              }}
            >
              <option value="">Not in this file</option>
              {headers.map((h, i) => (
                <option key={i} value={i}>
                  {h || `Column ${i + 1}`}
                </option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <p className="soft">This layout is remembered for this client.</p>
    </div>
  );
}

function Preview({
  look,
  choice,
}: {
  look: NonNullable<Looked['look']>;
  choice: ReadChoice;
}): ReactNode {
  const used = new Map(
    Object.entries(choice.mapping).map(([field, index]) => [index, FIELD_NAMES[field as Field]]),
  );
  return (
    <div className="table-scroll" tabIndex={0} role="region" aria-label="First lines of the file">
      <table className="preview">
        <thead>
          <tr>
            {look.headers.map((h, i) => (
              <th
                key={i}
                scope="col"
                className={used.has(i) ? 'used' : undefined}
                title={used.get(i) ? `Read as ${used.get(i)}` : 'Not used'}
              >
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {look.preview.slice(0, 4).map((r, i) => (
            <tr key={i}>
              {r.map((c, j) => (
                <td key={j} className={used.has(j) ? undefined : 'soft'}>
                  {/^="(.*)"$/.exec(c)?.[1] ?? c}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function Done({
  client,
  result,
  setup,
}: {
  client: Client;
  result: Imported | null;
  setup: boolean;
}): ReactNode {
  return (
    <>
      <p>
        {result ? (
          <>
            <b>{plural(result.accepted, 'line')} imported</b>, {formatDay(result.from, false)} to{' '}
            {formatDay(result.to)}.{setup ? ' The account setup is in too.' : ''}
          </>
        ) : (
          <b>The account setup is in. Upload files can use its IDs and bids now.</b>
        )}
      </p>
      {result && result.replaced.length > 0 && (
        <Note>
          Newer numbers replaced the same days from{' '}
          {result.replaced.map((r) => `"${r.fileName}"`).join(' and ')}.
        </Note>
      )}
      {result && result.gapDays > 0 && (
        <Note tone="warn">
          {plural(result.gapDays, 'day')} between this report and the one before it{' '}
          {result.gapDays === 1 ? 'is' : 'are'} missing.
        </Note>
      )}
      {result?.warnings.map((w) => (
        <Note key={w} tone="warn">
          {w}
        </Note>
      ))}
      {result && result.rejected > 0 && (
        <p>{plural(result.rejected, 'line')} left out. The list below shows each one and why.</p>
      )}
      <div className="row">
        <Link href={`/c/${client.id}`} className="btn main">
          {result ? `Review ${plural(result.suggested, 'suggestion')}` : 'Review'}
        </Link>
        {result && (
          <Link href={`/c/${client.id}/results`} className="btn">
            See what changed
          </Link>
        )}
      </div>
    </>
  );
}

interface ImportRow {
  readonly id: string;
  readonly kind: 'report' | 'setup';
  readonly account: string;
  readonly currency: string;
  readonly fileName: string;
  readonly from: string | null;
  readonly to: string | null;
  readonly accepted: number;
  readonly rejected: number;
  readonly replaced: number;
  readonly costMicros: number;
  readonly at: string;
}

function Imports({ client }: { client: Client }): ReactNode {
  const query = useQuery({
    queryKey: ['imports', client.id],
    queryFn: async () =>
      (await api.get<{ imports: ImportRow[] }>(`/clients/${client.id}/imports`)).imports,
  });
  const [rejects, setRejects] = useState<ImportRow | null>(null);
  const [removing, setRemoving] = useState<ImportRow | null>(null);
  const [all, setAll] = useState(false);
  return (
    <Loaded query={query}>
      {(rows) =>
        rows.length === 0 ? null : (
          <section className="stack">
            <h2>Imported so far</h2>
            <div className="sheet table-scroll">
              <table className="table">
                <thead>
                  <tr>
                    <th scope="col">File</th>
                    <th scope="col" className="hide-small">
                      Account
                    </th>
                    <th scope="col">Covers</th>
                    <th scope="col" className="num">
                      Lines
                    </th>
                    <th scope="col" className="num hide-small">
                      Spend
                    </th>
                    <th scope="col">
                      <span className="sr">Remove</span>
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {rows.slice(0, all ? undefined : 12).map((r) => (
                    <tr key={r.id}>
                      <th scope="row" style={{ overflowWrap: 'anywhere', minWidth: '9.5rem' }}>
                        {r.fileName}
                        <div className="soft" style={{ fontWeight: 450 }}>
                          {when(r.at)}
                        </div>
                      </th>
                      <td className="hide-small">{r.account}</td>
                      <td>
                        {r.kind === 'setup'
                          ? 'Account setup'
                          : `${formatDay(r.from ?? '', false)} to ${formatDay(r.to ?? '', false)}`}
                      </td>
                      <td className="num">
                        {count(r.accepted)}
                        {r.rejected > 0 && (
                          <div>
                            <button
                              type="button"
                              className="loss"
                              style={{ textDecoration: 'underline', fontWeight: 650 }}
                              onClick={() => setRejects(r)}
                            >
                              {count(r.rejected)} left out
                            </button>
                          </div>
                        )}
                        {r.replaced > 0 && (
                          <div className="soft">{count(r.replaced)} replaced since</div>
                        )}
                      </td>
                      <td className="num hide-small">
                        {r.kind === 'setup' ? '–' : cash(r.costMicros, r.currency)}
                      </td>
                      <td className="num">
                        <Button
                          small
                          kind="plain"
                          aria-label={`Remove ${r.fileName}`}
                          title="Remove this import"
                          onClick={() => setRemoving(r)}
                        >
                          <Trash2 size={17} aria-hidden />
                        </Button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            {!all && rows.length > 12 && (
              <div>
                <Button small onClick={() => setAll(true)}>
                  Show all {rows.length}
                </Button>
              </div>
            )}
            {rejects && <Rejects client={client} row={rejects} onClose={() => setRejects(null)} />}
            {removing && (
              <Remove client={client} row={removing} onClose={() => setRemoving(null)} />
            )}
          </section>
        )
      }
    </Loaded>
  );
}

function Rejects({
  client,
  row,
  onClose,
}: {
  client: Client;
  row: ImportRow;
  onClose: () => void;
}): ReactNode {
  const query = useQuery({
    queryKey: ['rejects', row.id],
    queryFn: async () =>
      (
        await api.get<{ rejects: { row: number; reason: string; text: string }[] }>(
          `/clients/${client.id}/imports/${row.id}/rejects`,
        )
      ).rejects,
  });
  return (
    <Dialog wide title={`Left out of ${row.fileName}`} onClose={onClose}>
      <Loaded query={query}>
        {(list) => (
          <div className="table-scroll">
            <table className="table">
              <thead>
                <tr>
                  <th scope="col" className="num">
                    Row
                  </th>
                  <th scope="col">Why</th>
                  <th scope="col">What it said</th>
                </tr>
              </thead>
              <tbody>
                {list.map((r) => (
                  <tr key={r.row}>
                    <td className="num">{r.row}</td>
                    <td>{r.reason}</td>
                    <td className="soft" style={{ overflowWrap: 'anywhere' }}>
                      {r.text}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Loaded>
    </Dialog>
  );
}

function Remove({
  client,
  row,
  onClose,
}: {
  client: Client;
  row: ImportRow;
  onClose: () => void;
}): ReactNode {
  const refresh = useRefresh();
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  const go = async (): Promise<void> => {
    setBusy(true);
    try {
      await api.delete(`/clients/${client.id}/imports/${row.id}`);
      await refresh();
      toast('Import removed');
      onClose();
    } catch (e) {
      toast(messageOf(e));
      setBusy(false);
    }
  };
  return (
    <Dialog
      title="Remove this import?"
      onClose={onClose}
      actions={
        <>
          <Button onClick={onClose}>Keep it</Button>
          <Button kind="main" busy={busy} onClick={() => void go()}>
            Remove
          </Button>
        </>
      }
    >
      <p>
        "{row.fileName}" and its {plural(row.accepted, 'line')} go away and the queue is worked out
        again. Reports it had replaced come back. Decisions already made stay in the log.
      </p>
    </Dialog>
  );
}
