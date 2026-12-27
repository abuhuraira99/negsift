import { useState } from 'react';
import type { ReactNode } from 'react';
import type { QueueRow } from '@negsift/api';
import type { Action } from '@negsift/engine';
import { clickCost, minorDigits } from '@negsift/engine';
import { cash, KIND_NAMES } from '../lib/format.ts';
import { Button, Dialog, messageOf, Note } from '../ui/ui.tsx';
import { actionOf } from './Ticket.tsx';

export interface AdGroup {
  readonly campaign: string;
  readonly adGroup: string;
  readonly adProduct: string;
}

const text = (micros: number, currency: string): string =>
  (micros / 1e6).toFixed(minorDigits(currency));

export function Edit({
  row,
  homes,
  onSave,
  onClose,
}: {
  row: QueueRow;
  homes: readonly AdGroup[];
  onSave: (action: Action) => Promise<void>;
  onClose: () => void;
}): ReactNode {
  const [action, setAction] = useState<Action>(actionOf(row));
  const original = row.data.action;
  const { currency } = row.data;
  const [bid, setBid] = useState(
    action.type === 'bid'
      ? text(action.toMicros, currency)
      : action.type === 'keyword'
        ? text(action.bidMicros, currency)
        : '',
  );
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const save = async (): Promise<void> => {
    let next = action;
    if (next.type !== 'negative') {
      const micros = Math.round(Number(bid.replace(',', '.')) * 1e6);
      if (!Number.isFinite(micros) || micros < 10_000) {
        setError('Enter a bid above zero.');
        return;
      }
      next = next.type === 'bid' ? { ...next, toMicros: micros } : { ...next, bidMicros: micros };
    }
    setBusy(true);
    try {
      await onSave(next);
      onClose();
    } catch (e) {
      setError(messageOf(e));
      setBusy(false);
    }
  };

  const usual =
    (original.type === 'bid' ? original.fromMicros : null) ?? clickCost(row.data.evidence.totals);
  const typed = Number(bid.replace(',', '.')) * 1e6;
  const times = usual > 0 ? typed / usual : 1;
  const bidField = (
    <label className="field">
      <span>New bid</span>
      <span className="with-unit">
        <input
          className="input"
          inputMode="decimal"
          value={bid}
          autoFocus
          onChange={(e) => setBid(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && void save()}
        />
        {currency}
      </span>
      <small>
        {original.type === 'bid' && original.fromMicros !== null
          ? `The bid is ${cash(usual, currency)} now.`
          : `A click costs ${cash(usual, currency)} on average now.`}
      </small>
      {(times > 1.5 || times < 0.5) && typed > 0 && (
        <Note tone="warn">
          That is {times > 1 ? `${times.toFixed(1)} times` : `${Math.round(times * 100)}% of`} what
          it is now. Check it before you save.
        </Note>
      )}
    </label>
  );

  return (
    <Dialog
      title={`${KIND_NAMES[row.data.kind]}: ${row.subject}`}
      onClose={onClose}
      actions={
        <>
          <Button
            kind="plain"
            onClick={() => (
              setAction(original),
              setBid(
                original.type === 'bid'
                  ? text(original.toMicros, currency)
                  : original.type === 'keyword'
                    ? text(original.bidMicros, currency)
                    : '',
              )
            )}
          >
            Back to the suggestion
          </Button>
          <Button kind="main" busy={busy} onClick={() => void save()}>
            Save
          </Button>
        </>
      }
    >
      <div className="stack">
        {action.type === 'bid' && bidField}
        {action.type === 'keyword' && (
          <>
            <label className="field">
              <span>Add it to</span>
              <select
                className="input"
                value={JSON.stringify([action.campaign, action.adGroup])}
                onChange={(e) => {
                  const [campaign = '', adGroup = ''] = JSON.parse(e.target.value) as string[];
                  setAction({ ...action, campaign, adGroup });
                }}
              >
                {!homes.some(
                  (h) => h.campaign === action.campaign && h.adGroup === action.adGroup,
                ) && (
                  <option value={JSON.stringify([action.campaign, action.adGroup])}>
                    {action.campaign
                      ? `${action.campaign} / ${action.adGroup}`
                      : 'Choose an ad group'}
                  </option>
                )}
                {homes.map((h) => (
                  <option
                    key={`${h.campaign}/${h.adGroup}`}
                    value={JSON.stringify([h.campaign, h.adGroup])}
                  >
                    {h.campaign} / {h.adGroup}
                  </option>
                ))}
              </select>
            </label>
            {bidField}
            <label className="check">
              <input
                type="checkbox"
                checked={action.blockSource}
                onChange={(e) => setAction({ ...action, blockSource: e.target.checked })}
              />
              <span>Block it where it was found, so the new keyword gets the traffic</span>
            </label>
          </>
        )}
        {action.type === 'negative' && original.type === 'negative' && (
          <fieldset className="stack" style={{ border: 0, padding: 0, gap: '0.75rem' }}>
            <legend className="legend">Block "{action.text}" in</legend>
            {original.places.map((p) => {
              const on = action.places.some(
                (x) => x.campaign === p.campaign && x.adGroup === p.adGroup,
              );
              return (
                <label key={`${p.campaign}/${p.adGroup}`} className="check">
                  <input
                    type="checkbox"
                    checked={on}
                    onChange={() =>
                      setAction({
                        ...action,
                        places: on
                          ? action.places.filter(
                              (x) => x.campaign !== p.campaign || x.adGroup !== p.adGroup,
                            )
                          : [...action.places, p],
                      })
                    }
                  />
                  <span>
                    {p.campaign}
                    <span className="soft">
                      {p.adGroup ? ` / ${p.adGroup}` : ', the whole campaign'}
                    </span>
                  </span>
                </label>
              );
            })}
          </fieldset>
        )}
        {error && <Note tone="bad">{error}</Note>}
      </div>
    </Dialog>
  );
}
