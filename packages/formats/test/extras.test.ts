import { expect, it } from 'vitest';
import { readExtra } from '../src/index.ts';

const read = async (text: string) => readExtra(new Blob([text]));

it('reads one Shopify order per number, without anything about the customer', async () => {
  const got = await read(
    [
      'Name,Email,Financial Status,Paid at,Subtotal,Shipping,Taxes,Total,Currency,Refunded Amount,Created at,Lineitem name,Cancelled at,Source',
      '#1001,ann@example.com,paid,2026-12-01 10:22:33 -0500,40.00,5.00,3.60,48.60,USD,0.00,2026-12-01 10:22:30 -0500,Tea,,web',
      '#1001,ann@example.com,,,,,,,,,2026-12-01 10:22:30 -0500,Mug,,',
      '#1002,bob@example.com,voided,,10.00,0.00,0.90,10.90,USD,0.00,2026-12-02 09:00:00 -0500,Tea,2026-12-02 11:00:00 -0500,web',
      '#1003,,paid,,"1,210.00",0.00,108.90,"1,318.90",USD,0.00,2026-12-03 09:00:00 -0500,Tea,,pos',
    ].join('\n'),
  );
  expect(got?.skipped).toBe(0);
  expect(got?.extra).toMatchObject({
    kind: 'orders',
    from: '2026-12-01',
    to: '2026-12-03',
    currency: 'USD',
  });
  expect(got?.extra.rows).toEqual([
    {
      id: '#1001',
      day: '2026-12-01',
      totalMicros: 48_600_000,
      goodsMicros: 40_000_000,
      refundedMicros: 0,
      cancelled: false,
      offline: false,
      first: true,
    },
    {
      id: '#1002',
      day: '2026-12-02',
      totalMicros: 10_900_000,
      goodsMicros: 10_000_000,
      refundedMicros: 0,
      cancelled: true,
      offline: false,
      first: null,
    },
    {
      id: '#1003',
      day: '2026-12-03',
      totalMicros: 1_318_900_000,
      goodsMicros: 1_210_000_000,
      refundedMicros: 0,
      cancelled: false,
      offline: true,
      first: null,
    },
  ]);
  expect(JSON.stringify(got)).not.toContain('example.com');
});

it('prefers conversions counted on the day of the sale', async () => {
  const both = await read(
    'Conversions by day\n2026-12-01 - 2026-12-02\nDay,Conversion action,Conversions,Conv. value,Conversions (by conv. time),Conv. value (by conv. time)\n2026-12-01,Purchase,1.00,10.00,2.00,20.00\nTotal: Account,,1.00,10.00,2.00,20.00\n',
  );
  expect(both?.extra).toMatchObject({
    kind: 'conversions',
    countedOn: 'sale',
    rows: [{ day: '2026-12-01', action: 'Purchase', milli: 2000, valueMicros: 20_000_000 }],
  });
  const one = await read(
    'Day,Conversion action,Conversions,Conv. value\n2026-12-01,Purchase,1.50,10.00\n',
  );
  expect(one?.extra).toMatchObject({ countedOn: 'click', rows: [{ milli: 1500 }] });
});

it('reads Amazon reports in the old and the new wording', async () => {
  const old = await read(
    'Start Date,End Date,Campaign Name,Placement,Impressions,Clicks,Spend,7 Day Total Orders (#),7 Day Total Sales \n"Dec 01, 2026","Dec 07, 2026",Beds,Top of Search on-Amazon,100,10,$12.50,2,$80.00\n',
  );
  const now = await read(
    'Date range,Campaign name,Placement classification,Clicks,Total cost,Purchases,Sales\n"Dec 01, 2026 - Dec 07, 2026",Beds,Top of Search on-Amazon,10,12.50,2,80.00\n',
  );
  const row = {
    campaign: 'Beds',
    placement: 'Top of Search on-Amazon',
    clicks: 10,
    costMicros: 12_500_000,
    ordersMilli: 2000,
    salesMicros: 80_000_000,
  };
  for (const got of [old, now])
    expect(got?.extra).toMatchObject({
      kind: 'placement',
      from: '2026-12-01',
      to: '2026-12-07',
      rows: [row],
    });
  const share = await read(
    'Campaign Name,Customer Search Term,Search Term Impression Share,Search Term Impression Rank,Clicks,Spend,7 Day Total Orders (#),7 Day Total Sales\nBeds,dog bed,12.50%,4,10,5.00,1,40.00\nBeds,cat bed,0.08,9,10,5.00,1,40.00\n',
  );
  expect(share?.extra.rows).toMatchObject([
    { share: 0.125, rank: 4 },
    { share: 0.08, rank: 9 },
  ]);
});

it('counts lines it cannot use, and leaves other files to other readers', async () => {
  const got = await read(
    'Date,Transaction ID,Ecommerce purchases,Purchase revenue\n20261201,A1,1,20.00\n20261202,A2,many,20.00\n',
  );
  expect(got).toMatchObject({
    skipped: 1,
    extra: { kind: 'analytics', rows: [{ id: 'A1', day: '2026-12-01' }] },
  });
  expect(
    await read(
      'Campaign,Ad group,Search term,Clicks,Cost,Conversions,Conv. value\nTea,Green,green tea,3,1.00,0,0\n',
    ),
  ).toBeNull();
  expect(await read('a,b\n1,2\n')).toBeNull();
});

it('leaves bulk files alone, although they have placements and clicks too', async () => {
  expect(
    await read(
      'Product,Entity,Operation,Campaign ID,Campaign name,Placement,Percentage,Impressions,Clicks,Spend,Orders,Sales\nSponsored Products,Bidding adjustment,,1,Beds,Placement top,20,10,2,1.00,0,0\n',
    ),
  ).toBeNull();
});

it('reads Meta by day, by period, and with other names for a purchase', async () => {
  const daily = await read(
    'Day,Campaign name,Ad name,Impressions,Link clicks,Amount spent (USD),Purchases,Purchases conversion value\n2026-12-01,Tea,Cup,"5,200",80,21.50,3,96.00\n2026-12-02,Tea,Cup,5100,70,20.00,,\n',
  );
  expect(daily?.extra).toMatchObject({ kind: 'meta', currency: 'USD', from: '2026-12-01' });
  expect(daily?.extra.rows).toMatchObject([
    { day: '2026-12-01', impressions: 5200, clicks: 80, costMicros: 21_500_000, ordersMilli: 3000 },
    { day: '2026-12-02', ordersMilli: 0, salesMicros: 0 },
  ]);
  const period = await read(
    'Campaign name,Impressions,Clicks (all),Amount spent (EUR),Website purchases,Website purchases conversion value,Reporting starts,Reporting ends\nTea,5000,80,21.50,3,96.00,2026-12-01,2026-12-31\n',
  );
  expect(period?.extra).toMatchObject({ currency: 'EUR', to: '2026-12-31', rows: [{ day: null }] });
});

it('reads product costs, and never takes an empty cost for zero', async () => {
  const got = await read(
    'ASIN,Cost per item,Fees per unit,Price\nB01,4.20,8.10,39.99\nB02,,8.10,39.99\n',
  );
  expect(got).toMatchObject({
    skipped: 1,
    extra: {
      kind: 'costs',
      rows: [{ product: 'B01', costMicros: 4_200_000, feesMicros: 8_100_000 }],
    },
  });
});

it('tells a returning buyer from a new one without keeping who it was', async () => {
  const got = await read(
    'Name,Email,Created at,Total\n#3,Ann@example.com,2026-12-03,10.00\n#2,bob@example.com,2026-12-02,10.00\n#1,ann@example.com,2026-12-01,10.00\n#0,,2026-12-01,10.00\n',
  );
  expect(got?.extra.rows.map((r) => ('first' in r ? r.first : 0))).toEqual([
    false,
    true,
    true,
    null,
  ]);
  expect(JSON.stringify(got)).not.toContain('example.com');
});
