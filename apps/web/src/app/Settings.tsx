import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import type { ReactNode } from 'react';
import type { ClientSettings, Rule, RulePreview, SuggestionKind } from '@negsift/engine';
import { ruleProblem } from '@negsift/engine';
import { api } from '../lib/api.ts';
import {
  cash,
  count,
  formatDay,
  KIND_NAMES,
  KIND_ORDER,
  orderCount,
  percentText,
  plural,
} from '../lib/format.ts';
import { useRefresh } from '../lib/session.ts';
import type { Client, Me } from '../lib/types.ts';
import { Button, Dialog, Loaded, messageOf, Note, TagInput, useToast } from '../ui/ui.tsx';

export default function Settings({ client, me }: { client: Client; me: Me }): ReactNode {
  return (
    <div className="page narrow">
      <div className="page-head">
        <h1>Settings for {client.name}</h1>
      </div>
      <Goals client={client} />
      <Rules client={client} />
      {me.person?.role === 'owner' && <Archive client={client} />}
    </div>
  );
}

const number = (text: string): number => Number(text.replace(',', '.'));

function Goals({ client }: { client: Client }): ReactNode {
  const [s, setS] = useState<ClientSettings>(client.settings);
  const { goal } = s;
  const currency = client.accounts[0]?.currency ?? 'USD';
  const [target, setTarget] = useState(
    goal.kind === 'acos'
      ? percentText(goal.target)
      : goal.kind === 'roas'
        ? String(goal.target)
        : String(goal.targetMicros / 1e6),
  );
  const unit = goal.kind === 'acos' ? '%' : goal.kind === 'roas' ? 'x' : currency;
  const [own, setOwn] = useState(() =>
    s.campaignTargets.map((t) => ({
      contains: t.contains,
      target:
        goal.kind === 'acos'
          ? percentText(t.target)
          : String(goal.kind === 'cpa' ? t.target / 1e6 : t.target),
    })),
  );
  const [margin, setMargin] = useState(s.margin === null ? '' : percentText(s.margin));
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const refresh = useRefresh();
  const toast = useToast();

  const save = async (): Promise<void> => {
    const value = number(target);
    const share = margin.trim() === '' ? null : number(margin) / 100;
    if (!(value > 0)) return setError('Enter a target above zero.');
    if (share !== null && !(share > 0 && share < 1))
      return setError('Margin is a percentage between 1 and 99.');
    const named = own.filter((t) => t.contains.trim() !== '');
    if (named.some((t) => !(number(t.target) > 0)))
      return setError('Enter a target above zero for each campaign.');
    const next: ClientSettings = {
      ...s,
      margin: share,
      campaignTargets: named.map((t) => ({
        contains: t.contains.trim(),
        target:
          goal.kind === 'acos'
            ? number(t.target) / 100
            : goal.kind === 'cpa'
              ? Math.round(number(t.target) * 1e6)
              : number(t.target),
      })),
      goal:
        goal.kind === 'acos'
          ? { kind: 'acos', target: value / 100 }
          : goal.kind === 'roas'
            ? { kind: 'roas', target: value }
            : { kind: 'cpa', targetMicros: Math.round(value * 1e6), currency },
    };
    setBusy(true);
    setError(null);
    try {
      await api.patch(`/clients/${client.id}`, { settings: next });
      await refresh();
      toast('Saved. The queue was worked out again');
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy(false);
    }
  };
  const pick = (kind: ClientSettings['goal']['kind']): void => {
    const start = { acos: '30', roas: '3.5', cpa: '20' }[kind];
    setS({
      ...s,
      goal:
        kind === 'acos'
          ? { kind, target: 0.3 }
          : kind === 'roas'
            ? { kind, target: 3.5 }
            : { kind, targetMicros: 20_000_000, currency },
    });
    setTarget(start);
    // The other targets were in the old unit.
    setOwn([]);
  };
  return (
    <form className="sheet form" onSubmit={(e) => (e.preventDefault(), void save())}>
      <h2>What counts as good</h2>
      <div className="form-grid">
        <div className="field">
          <span id="goal-label">Goal</span>
          <div className="seg" role="group" aria-labelledby="goal-label">
            {(
              [
                ['acos', 'ACOS'],
                ['roas', 'ROAS'],
                ['cpa', 'Cost per order'],
              ] as const
            ).map(([kind, name]) => (
              <button
                key={kind}
                type="button"
                aria-pressed={goal.kind === kind}
                onClick={() => pick(kind)}
              >
                {name}
              </button>
            ))}
          </div>
        </div>
        <label className="field">
          <span>Target</span>
          <span className="with-unit">
            <input
              className="input"
              inputMode="decimal"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
            />
            {unit}
          </span>
        </label>
        {goal.kind !== 'cpa' && (
          <label className="field">
            <span>Profit margin before ads</span>
            <span className="with-unit">
              <input
                className="input"
                inputMode="decimal"
                value={margin}
                placeholder="Not known"
                onChange={(e) => setMargin(e.target.value)}
              />
              %
            </span>
            <small>
              A search is only blocked when it loses money at this margin. Without it, a search is
              blocked only when it costs more than twice the target.
            </small>
          </label>
        )}
      </div>
      <div className="field">
        <span>Campaigns with their own target</span>
        {own.map((t, i) => (
          <div key={i} className="own-target">
            <input
              className="input"
              aria-label="Campaign name contains"
              placeholder="Name contains, for example Launch"
              value={t.contains}
              maxLength={200}
              onChange={(e) =>
                setOwn(own.map((x, n) => (n === i ? { ...x, contains: e.target.value } : x)))
              }
            />
            <span className="with-unit">
              <input
                className="input"
                inputMode="decimal"
                aria-label={`Target for campaigns containing ${t.contains || 'this text'}`}
                value={t.target}
                onChange={(e) =>
                  setOwn(own.map((x, n) => (n === i ? { ...x, target: e.target.value } : x)))
                }
              />
              {unit}
            </span>
            <Button small kind="plain" onClick={() => setOwn(own.filter((_, n) => n !== i))}>
              Remove
            </Button>
          </div>
        ))}
        <div>
          <Button small onClick={() => setOwn([...own, { contains: '', target }])}>
            Add a campaign target
          </Button>
        </div>
        <small>
          For launch, brand or clearance campaigns. A search that runs in several campaigns is
          judged by the most generous target among them.
        </small>
      </div>
      <h2>Never touch these</h2>
      <div className="field">
        <span>Brand names</span>
        <TagInput
          label="Brand names"
          placeholder="Type a brand and press Enter"
          value={s.brandTerms}
          onChange={(brandTerms) => setS({ ...s, brandTerms })}
        />
        <small>
          Also covers one typo and missing spaces. Brand searches are left out when working out what
          is normal, because they sell far better.
        </small>
      </div>
      <div className="field">
        <span>Protected searches</span>
        <TagInput
          label="Protected searches"
          placeholder="Type a word or phrase and press Enter"
          value={s.protectedTerms}
          onChange={(protectedTerms) => setS({ ...s, protectedTerms })}
        />
        <small>Any search with these words in it is left alone.</small>
      </div>
      <h2>How careful to be</h2>
      <div className="form-grid">
        <Slider
          label="Sure enough to block"
          value={s.blockConfidence}
          min={0.7}
          max={0.99}
          onChange={(blockConfidence) => setS({ ...s, blockConfidence })}
          hint="Lower finds more waste and makes more mistakes."
        />
        <Slider
          label="Sure enough to change a bid"
          value={s.changeConfidence}
          min={0.7}
          max={0.99}
          onChange={(changeConfidence) => setS({ ...s, changeConfidence })}
        />
        <Slider
          label="Biggest bid cut"
          value={s.maxBidCut}
          min={0.05}
          max={0.6}
          onChange={(maxBidCut) => setS({ ...s, maxBidCut })}
        />
        <Slider
          label="Biggest bid rise"
          value={s.maxBidRaise}
          min={0.05}
          max={0.6}
          onChange={(maxBidRaise) => setS({ ...s, maxBidRaise })}
        />
        <label className="field">
          <span>Fewest clicks before blocking</span>
          <span className="with-unit">
            <input
              className="input"
              type="number"
              min={3}
              max={200}
              value={s.minClicksToBlock}
              onChange={(e) => setS({ ...s, minClicksToBlock: Math.round(Number(e.target.value)) })}
            />
            clicks
          </span>
        </label>
        <label className="field">
          <span>Days orders take to arrive</span>
          <span className="with-unit">
            <input
              className="input"
              type="number"
              min={0}
              max={14}
              value={s.settlingDays}
              onChange={(e) => setS({ ...s, settlingDays: Math.round(Number(e.target.value)) })}
            />
            days
          </span>
          <small>
            Newer clicks aren't held against a search, and bid results wait this long. Weekly lines
            are spread over their days.
          </small>
        </label>
      </div>
      {error && <Note tone="bad">{error}</Note>}
      <div>
        <Button kind="main" type="submit" busy={busy}>
          Save and work out again
        </Button>
      </div>
    </form>
  );
}

function Slider({
  label,
  value,
  min,
  max,
  onChange,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (v: number) => void;
  hint?: string;
}): ReactNode {
  return (
    <label className="field">
      <span>
        {label}: {Math.round(value * 100)}%
      </span>
      <input
        type="range"
        min={min}
        max={max}
        step={0.01}
        value={value}
        onChange={(e) => onChange(Number(e.target.value))}
      />
      {hint && <small>{hint}</small>}
    </label>
  );
}

type SavedRule = Rule & { readonly enabled: boolean };
const EFFECTS = {
  block: 'Suggest blocking',
  leave: 'Never suggest',
  ready: 'Mark as ready',
} as const;

function describe(rule: Rule): string {
  const { when } = rule;
  const parts = [
    when.kinds?.length && when.kinds.map((k) => KIND_NAMES[k].toLowerCase()).join(' or '),
    when.contains?.length && `with ${when.contains.map((c) => `"${c}"`).join(' or ')}`,
    when.campaignContains && `in campaigns named "${when.campaignContains}"`,
    when.minSpend && `spent at least ${cash(when.minSpend.micros, when.minSpend.currency)}`,
    when.minClicks !== undefined && `at least ${plural(when.minClicks, 'click')}`,
    when.maxOrders !== undefined &&
      (when.maxOrders === 0 ? 'no orders' : `at most ${plural(when.maxOrders, 'order')}`),
    when.minConfidence !== undefined && `at least ${Math.round(when.minConfidence * 100)}% sure`,
  ].filter(Boolean);
  return `${EFFECTS[rule.effect]}: ${parts.join(', ')}`;
}

function Rules({ client }: { client: Client }): ReactNode {
  const query = useQuery({
    queryKey: ['rules', client.id],
    queryFn: async () =>
      (await api.get<{ rules: SavedRule[] }>(`/clients/${client.id}/rules`)).rules,
  });
  const [editing, setEditing] = useState<SavedRule | 'new' | null>(null);
  const refresh = useRefresh();
  const toast = useToast();
  const change = async (work: () => Promise<unknown>, text: string): Promise<void> => {
    try {
      await work();
      await refresh();
      toast(text);
    } catch (e) {
      toast(messageOf(e));
    }
  };
  return (
    <section className="sheet form">
      <div className="row">
        <h2>Rules</h2>
        <span className="push" />
        <Button small onClick={() => setEditing('new')}>
          Add a rule
        </Button>
      </div>
      <Loaded query={query} lines={2}>
        {(rules) =>
          rules.length === 0 ? (
            <p className="soft">
              Rules add your own judgement to the numbers. A person still approves everything they
              raise.
            </p>
          ) : (
            <ul className="stack">
              {rules.map((r) => (
                <li
                  key={r.id}
                  className="row"
                  style={{ flexWrap: 'nowrap', alignItems: 'flex-start' }}
                >
                  <input
                    type="checkbox"
                    checked={r.enabled}
                    aria-label={`Use the rule ${r.name}`}
                    onChange={() =>
                      void change(
                        () =>
                          api.post(`/clients/${client.id}/rules`, { ...r, enabled: !r.enabled }),
                        r.enabled ? 'Rule switched off' : 'Rule switched on',
                      )
                    }
                  />
                  <div style={{ minWidth: 0 }}>
                    <b>{r.name}</b>
                    <div className="soft">{describe(r)}</div>
                  </div>
                  <span className="push" />
                  <Button small kind="plain" onClick={() => setEditing(r)}>
                    Edit
                  </Button>
                  <Button
                    small
                    kind="plain"
                    onClick={() =>
                      void change(
                        () => api.delete(`/clients/${client.id}/rules/${r.id}`),
                        'Rule removed',
                      )
                    }
                  >
                    Remove
                  </Button>
                </li>
              ))}
            </ul>
          )
        }
      </Loaded>
      {editing && (
        <RuleEditor
          client={client}
          rule={editing === 'new' ? null : editing}
          onClose={() => setEditing(null)}
        />
      )}
    </section>
  );
}

function RuleEditor({
  client,
  rule,
  onClose,
}: {
  client: Client;
  rule: SavedRule | null;
  onClose: () => void;
}): ReactNode {
  const currencies = [...new Set(client.accounts.map((a) => a.currency))];
  const [name, setName] = useState(rule?.name ?? '');
  const [effect, setEffect] = useState<Rule['effect']>(rule?.effect ?? 'block');
  const [kinds, setKinds] = useState<readonly SuggestionKind[]>(rule?.when.kinds ?? []);
  const [contains, setContains] = useState<readonly string[]>(rule?.when.contains ?? []);
  const [campaign, setCampaign] = useState(rule?.when.campaignContains ?? '');
  const [spend, setSpend] = useState(
    rule?.when.minSpend ? String(rule.when.minSpend.micros / 1e6) : '',
  );
  const [currency, setCurrency] = useState(rule?.when.minSpend?.currency ?? currencies[0] ?? 'USD');
  const [clicks, setClicks] = useState(rule?.when.minClicks?.toString() ?? '');
  const [orders, setOrders] = useState(rule?.when.maxOrders?.toString() ?? '');
  const [sure, setSure] = useState(
    rule?.when.minConfidence ? percentText(rule.when.minConfidence) : '',
  );
  const [preview, setPreview] = useState<RulePreview | null | undefined>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState('');
  const refresh = useRefresh();
  const toast = useToast();

  const draft = {
    ...(rule ? { id: rule.id } : {}),
    name: name.trim() || 'New rule',
    effect,
    enabled: rule?.enabled ?? true,
    when: {
      ...(effect !== 'block' && kinds.length > 0 ? { kinds: [...kinds] } : {}),
      ...(contains.length > 0 ? { contains: [...contains] } : {}),
      ...(campaign.trim() ? { campaignContains: campaign.trim() } : {}),
      ...(spend ? { minSpend: { micros: Math.round(number(spend) * 1e6), currency } } : {}),
      ...(clicks ? { minClicks: Math.round(number(clicks)) } : {}),
      ...(orders ? { maxOrders: number(orders) } : {}),
      ...(sure ? { minConfidence: number(sure) / 100 } : {}),
    },
  };
  const problem = ruleProblem({ ...draft, id: '' });
  const run = async (what: 'preview' | 'save'): Promise<void> => {
    if (problem) return setError(problem);
    setBusy(what);
    setError(null);
    try {
      if (what === 'preview')
        setPreview(
          (
            await api.post<{ preview: RulePreview | null }>(
              `/clients/${client.id}/rules/preview`,
              draft,
            )
          ).preview,
        );
      else {
        await api.post(`/clients/${client.id}/rules`, draft);
        await refresh();
        toast('Rule saved');
        onClose();
      }
    } catch (e) {
      setError(messageOf(e));
    } finally {
      setBusy('');
    }
  };
  return (
    <Dialog
      wide
      title={rule ? 'Edit rule' : 'Add a rule'}
      onClose={onClose}
      actions={
        <>
          <Button busy={busy === 'preview'} onClick={() => void run('preview')}>
            Try it on last month
          </Button>
          <Button kind="main" busy={busy === 'save'} onClick={() => void run('save')}>
            Save rule
          </Button>
        </>
      }
    >
      <div className="stack">
        <div className="form-grid">
          <label className="field">
            <span>Name</span>
            <input
              className="input"
              value={name}
              maxLength={80}
              autoFocus
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <label className="field">
            <span>What it does</span>
            <select
              className="input"
              value={effect}
              onChange={(e) => setEffect(e.target.value as Rule['effect'])}
            >
              <option value="block">Suggest blocking, even before the numbers are sure</option>
              <option value="leave">Never suggest anything like this</option>
              <option value="ready">Mark as ready, to approve in one step</option>
            </select>
          </label>
        </div>
        <p className="legend">When all of these are true</p>
        {effect !== 'block' && (
          <div className="kinds" role="group" aria-label="Kinds of suggestion">
            {KIND_ORDER.map((k) => (
              <button
                key={k}
                type="button"
                aria-pressed={kinds.includes(k)}
                onClick={() =>
                  setKinds(kinds.includes(k) ? kinds.filter((x) => x !== k) : [...kinds, k])
                }
              >
                {KIND_NAMES[k]}
              </button>
            ))}
          </div>
        )}
        <div className="form-grid">
          <div className="field">
            <span>The search contains any of</span>
            <TagInput
              label="Words in the search"
              placeholder="Type a word and press Enter"
              value={contains}
              onChange={setContains}
            />
          </div>
          <label className="field">
            <span>The campaign name contains</span>
            <input
              className="input"
              value={campaign}
              onChange={(e) => setCampaign(e.target.value)}
            />
          </label>
          <label className="field">
            <span>It spent at least</span>
            <span className="with-unit">
              <input
                className="input"
                inputMode="decimal"
                value={spend}
                onChange={(e) => setSpend(e.target.value)}
              />
              {currencies.length > 1 ? (
                <select
                  className="input"
                  aria-label="Currency"
                  style={{ width: 'auto', textAlign: 'left' }}
                  value={currency}
                  onChange={(e) => setCurrency(e.target.value)}
                >
                  {currencies.map((c) => (
                    <option key={c}>{c}</option>
                  ))}
                </select>
              ) : (
                currency
              )}
            </span>
          </label>
          <label className="field">
            <span>It had at least</span>
            <span className="with-unit">
              <input
                className="input"
                inputMode="numeric"
                value={clicks}
                onChange={(e) => setClicks(e.target.value)}
              />
              clicks
            </span>
          </label>
          <label className="field">
            <span>It had at most</span>
            <span className="with-unit">
              <input
                className="input"
                inputMode="decimal"
                value={orders}
                onChange={(e) => setOrders(e.target.value)}
              />
              orders
            </span>
          </label>
          <label className="field">
            <span>The tool is at least</span>
            <span className="with-unit">
              <input
                className="input"
                inputMode="numeric"
                value={sure}
                onChange={(e) => setSure(e.target.value)}
              />
              % sure
            </span>
          </label>
        </div>
        {error && <Note tone="bad">{error}</Note>}
        {preview !== undefined && <PreviewResult preview={preview} effect={effect} />}
      </div>
    </Dialog>
  );
}

function PreviewResult({
  preview,
  effect,
}: {
  preview: RulePreview | null;
  effect: Rule['effect'];
}): ReactNode {
  if (!preview)
    return (
      <Note>There isn't enough history yet. A preview needs more than four weeks of reports.</Note>
    );
  const list =
    effect === 'block' ? preview.added : effect === 'leave' ? preview.hidden : preview.ready;
  const spent = new Map<string, { cost: number; orders: number }>();
  for (const c of list) {
    const t = spent.get(c.suggestion.currency) ?? { cost: 0, orders: 0 };
    t.cost += c.afterwards.costMicros;
    t.orders += c.afterwards.ordersMilli / 1000;
    spent.set(c.suggestion.currency, t);
  }
  const verb = {
    block: 'would have raised',
    leave: 'would have hidden',
    ready: 'would have marked ready',
  }[effect];
  return (
    <section>
      <h3>
        On {formatDay(preview.cutoff, false)} this rule {verb} {plural(list.length, 'suggestion')}
      </h3>
      {list.length > 0 && (
        <>
          <p style={{ margin: '0.35rem 0 0.75rem' }}>
            {[...spent]
              .map(
                ([currency, t]) =>
                  `In the four weeks after that, those searches spent ${cash(t.cost, currency)} and brought ${plural(Math.round(t.orders * 100) / 100, 'order')}.`,
              )
              .join(' ')}
          </p>
          <div className="table-scroll">
            <table className="small-table">
              <thead>
                <tr>
                  <th scope="col">Search</th>
                  <th scope="col">Spent by then</th>
                  <th scope="col">Spent after</th>
                  <th scope="col">Orders after</th>
                </tr>
              </thead>
              <tbody>
                {list.slice(0, 15).map(({ suggestion: s, afterwards: t }) => (
                  <tr key={s.key}>
                    <td>
                      {s.subject}
                      <span className="soft">, {KIND_NAMES[s.kind].toLowerCase()}</span>
                    </td>
                    <td>{cash(s.stakeMicros, s.currency)}</td>
                    <td>{s.action.type === 'negative' ? cash(t.costMicros, s.currency) : '–'}</td>
                    <td>{s.action.type === 'negative' ? orderCount(t) : '–'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {list.length > 15 && <p className="soft">And {count(list.length - 15)} more.</p>}
        </>
      )}
    </section>
  );
}

function Archive({ client }: { client: Client }): ReactNode {
  const [asking, setAsking] = useState(false);
  const refresh = useRefresh();
  const toast = useToast();
  const go = async (): Promise<void> => {
    try {
      await api.patch(`/clients/${client.id}`, { archived: true });
      window.location.hash = '#/';
      await refresh();
      toast(`${client.name} is archived`);
    } catch (e) {
      toast(messageOf(e));
    }
  };
  return (
    <div>
      <Button kind="plain" onClick={() => setAsking(true)}>
        Archive this client
      </Button>
      {asking && (
        <Dialog
          title={`Archive ${client.name}?`}
          onClose={() => setAsking(false)}
          actions={
            <>
              <Button onClick={() => setAsking(false)}>Keep</Button>
              <Button kind="main" onClick={() => void go()}>
                Archive
              </Button>
            </>
          }
        >
          <p>It leaves your list. Its reports, decisions and log are kept.</p>
        </Dialog>
      )}
    </div>
  );
}
