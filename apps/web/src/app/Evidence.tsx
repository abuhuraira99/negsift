import type { ReactNode } from 'react';
import type { QueueRow } from '@negsift/api';
import type { Evidence as EvidenceData } from '@negsift/engine';
import { sure } from '../lib/format.ts';

const per100 = (rate: number): string => {
  const n = rate * 100;
  return n < 10 ? n.toFixed(1) : String(Math.round(n));
};

const LIMITS: Record<EvidenceData['limit'], string> = {
  'break-even': 'break-even point',
  target: 'target',
  'twice-target': 'limit, which is twice the target because no margin is set',
};

/** Where this search's true order rate probably lies, against the rate it needs to pay for itself. */
export function EvidenceChart({
  evidence: e,
  kind,
}: {
  evidence: EvidenceData;
  kind: QueueRow['kind'];
}): ReactNode {
  const top = Math.max(e.rateHigh, e.neededRate, e.expectedRate) * 1.12;
  const at = (rate: number): string => `${Math.min(100, (rate / top) * 100)}%`;
  const losing = kind !== 'promote' && e.rateHigh <= e.neededRate * 1.25;
  // The model can be nearly certain that a search never sells. Nobody can promise that, so it reads as a ceiling.
  const range = e.rateHigh < 0.01 ? 'Under 1' : `${per100(e.rateLow)} to ${per100(e.rateHigh)}`;
  const words = `Likely: ${range} orders from 100 clicks. It needs ${per100(e.neededRate)} to reach the ${LIMITS[e.limit]}. Searches here usually get ${per100(e.expectedRate)}.`;
  return (
    <figure style={{ margin: 0 }}>
      <div role="img" aria-label={words} className="scale">
        <div className="scale-axis" />
        <div
          className={`scale-range${losing ? ' losing' : ''}`}
          style={{
            left: at(e.rateLow),
            width: `max(4px, calc(${at(e.rateHigh)} - ${at(e.rateLow)}))`,
          }}
          title={`Likely: ${range}`}
        />
        <div
          className="scale-need"
          style={{ left: at(e.neededRate) }}
          title={`Needs ${per100(e.neededRate)}`}
        />
        <div
          className="scale-usual"
          style={{ left: at(e.expectedRate) }}
          title={`Usual here: ${per100(e.expectedRate)}`}
        />
      </div>
      <dl className="scale-key">
        <div>
          <dt>
            <i className={`k-range${losing ? ' losing' : ''}`} />
            Likely
          </dt>
          <dd>{range}</dd>
        </div>
        <div>
          <dt>
            <i className="k-need" />
            Needs
          </dt>
          <dd>{per100(e.neededRate)}</dd>
        </div>
        <div>
          <dt>
            <i className="k-usual" />
            Usual here
          </dt>
          <dd>{per100(e.expectedRate)}</dd>
        </div>
      </dl>
      <figcaption className="soft">
        Orders from 100 clicks. {sure(e.confidence)} sure after{' '}
        {e.settledClicks.toLocaleString('en-US')} clicks.
      </figcaption>
    </figure>
  );
}
