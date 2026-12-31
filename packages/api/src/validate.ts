import { FIELDS } from '@negsift/formats';
import { z } from 'zod';

/** Everything that arrives from outside is checked here before any other code sees it. */

export const id = z.uuid();
export const day = z.iso.date();
const micros = z.int().min(0).max(9_000_000_000_000_000);
// Control characters would break the keys and lines that names are joined into. A proper reader removes them.
// eslint-disable-next-line no-control-regex
const PLAIN = /^[^\u0000-\u001f\u007f]*$/;
const text = (most: number): z.ZodString =>
  z.string().max(most).regex(PLAIN, 'A name holds characters that are not text');
const name = z
  .string()
  .trim()
  .min(1)
  .max(500)
  .regex(PLAIN, 'A name holds characters that are not text');
const matchType = z.enum(['exact', 'phrase', 'broad', 'auto', 'product', 'unknown']);
const platform = z.enum(['amazon', 'walmart', 'google', 'microsoft']);
const currency = z.string().regex(/^[A-Z]{3}$/, 'Use a three-letter currency code');
export const role = z.enum(['owner', 'approver', 'analyst', 'client']);

export const signup = z.object({
  agency: z.string().trim().min(1, "Enter your agency's name").max(120),
  name: z.string().trim().min(1, 'Enter your name').max(120),
  email: z
    .email('Enter an email address')
    .max(254)
    .transform((e) => e.toLowerCase()),
  password: z.string().min(12, 'Use at least 12 characters').max(200),
});
export const login = z.object({
  email: z
    .string()
    .max(254)
    .transform((e) => e.trim().toLowerCase()),
  password: z.string().max(200),
});
export const join = z.object({
  token: z.string().length(64),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(12, 'Use at least 12 characters').max(200),
});

const terms = z.array(z.string().trim().min(1).max(80)).max(200);
export const settings = z.object({
  goal: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('acos'), target: z.number().min(0.01).max(5) }),
    z.object({ kind: z.literal('roas'), target: z.number().min(0.2).max(100) }),
    z.object({ kind: z.literal('cpa'), targetMicros: micros.min(10_000), currency }),
  ]),
  margin: z.number().min(0.01).max(0.99).nullable(),
  campaignTargets: z
    .array(
      z.object({
        contains: z.string().trim().min(1).max(200),
        target: z.number().positive().max(9_000_000_000_000),
      }),
    )
    .max(50)
    .default([]),
  brandTerms: terms,
  protectedTerms: terms,
  blockConfidence: z.number().min(0.7).max(0.99),
  changeConfidence: z.number().min(0.7).max(0.99),
  maxBidCut: z.number().min(0.05).max(0.6),
  maxBidRaise: z.number().min(0.05).max(0.6),
  minClicksToBlock: z.int().min(3).max(200),
  settlingDays: z.int().min(0).max(14),
  budgets: z.record(z.string().max(40), micros).optional(),
});
export const newClient = z.object({
  name: z.string().trim().min(1, "Enter the client's name").max(120),
  sells: z.string().trim().max(200).default(''),
  settings: settings.partial().default({}),
});
export const patchClient = z
  .object({
    name: z.string().trim().min(1).max(120),
    sells: z.string().trim().max(200),
    settings,
    archived: z.boolean(),
  })
  .partial();
export const timeZone = z
  .string()
  .max(60)
  .refine((zone) => {
    try {
      new Intl.DateTimeFormat('en', { timeZone: zone });
      return true;
    } catch {
      return false;
    }
  }, 'Choose a time zone from the list');
export const newAccount = z.object({
  platform,
  label: z.string().trim().min(1).max(80),
  currency,
  timeZone,
});

export const begin = z.object({
  accountId: id,
  formatId: z.string().max(60),
  fileName: z.string().min(1).max(255),
  fileHash: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.int().min(1).max(250_000_000),
  again: z.boolean().optional(),
});
export const rows = z.object({
  rows: z
    .array(
      z.object({
        row: z.int().min(1).max(3_000_000),
        fact: z.object({
          day,
          days: z.int().min(1).max(4000),
          adProduct: text(80),
          campaign: name,
          adGroup: text(500),
          target: text(1000),
          matchType,
          term: name,
          impressions: micros,
          clicks: z.int().min(0).max(1_000_000_000),
          costMicros: micros,
          ordersMilli: micros,
          salesMicros: micros,
        }),
      }),
    )
    .max(10_000),
  rejects: z
    .array(
      z.object({
        row: z.int().min(1).max(3_000_000),
        reason: z.string().max(500),
        text: z.string().max(500),
      }),
    )
    .max(10_000),
});
export const finish = z.object({
  grain: z.enum(['day', 'period']),
  statedCostMicros: micros.nullable(),
  warnings: z.array(z.string().max(500)).max(20),
  rows: z.int().min(0).max(3_000_000),
  overlap: z.literal('replace').optional(),
});
export const setup = z.object({
  accountId: id,
  fileName: z.string().min(1).max(255),
  fileHash: z.string().regex(/^[0-9a-f]{64}$/),
  bytes: z.int().min(1).max(250_000_000),
  entities: z
    .array(
      z.object({
        kind: z.enum(['campaign', 'adGroup', 'keyword', 'target', 'negative', 'negativeTarget']),
        adProduct: z.string().max(80),
        source: z.string().max(80),
        campaign: z.string().max(500),
        campaignId: z.string().max(40),
        adGroup: z.string().max(500),
        adGroupId: z.string().max(40),
        id: z.string().max(40),
        text: z.string().max(1000),
        matchType,
        bidMicros: micros.nullable(),
        state: z.string().max(40),
        automatic: z.boolean().optional(),
      }),
    )
    .max(400_000),
});
const numbers = {
  clicks: z.int().min(0).max(1_000_000_000),
  costMicros: micros,
  ordersMilli: micros,
  salesMicros: micros,
};
const label = z.string().max(1000);
const share = z.number().min(0).max(1);
const extraOf = <K extends string, T extends z.ZodRawShape>(
  kind: K,
  row: T,
  most = 100_000,
): z.ZodObject<{
  kind: z.ZodLiteral<K>;
  from: z.ZodNullable<typeof day>;
  to: z.ZodNullable<typeof day>;
  currency: z.ZodNullable<z.ZodString>;
  rows: z.ZodArray<z.ZodObject<T>>;
}> =>
  z.object({
    kind: z.literal(kind),
    from: day.nullable(),
    to: day.nullable(),
    currency: z.string().length(3).nullable(),
    rows: z.array(z.object(row)).min(1, 'This file has no lines that could be read.').max(most),
  });
export const extra = z.object({
  accountId: id.nullable(),
  fileName: z.string().min(1).max(255),
  extra: z.discriminatedUnion('kind', [
    extraOf('orders', {
      id: label,
      day,
      totalMicros: micros,
      goodsMicros: micros.nullable(),
      refundedMicros: micros,
      cancelled: z.boolean(),
      offline: z.boolean(),
      first: z.boolean().nullable().optional(),
    }),
    extraOf('analytics', {
      id: label,
      day: day.nullable(),
      count: z.int().min(0).max(1_000_000),
      valueMicros: micros,
    }),
    extraOf('conversions', { day, action: label, milli: micros, valueMicros: micros }).extend({
      countedOn: z.enum(['sale', 'click']),
    }),
    extraOf('meta', {
      day: day.nullable(),
      campaign: label,
      ad: label,
      impressions: micros,
      ...numbers,
    }),
    extraOf('costs', {
      product: label,
      costMicros: micros,
      feesMicros: micros.nullable(),
      priceMicros: micros.nullable(),
    }),
    extraOf('campaigns', { campaign: label, type: label, costMicros: micros, ordersMilli: micros }),
    extraOf('placement', { campaign: label, placement: label, ...numbers }),
    extraOf('products', { campaign: label, product: label, ...numbers }),
    extraOf('purchased', {
      advertised: label,
      purchased: label,
      ordersMilli: micros,
      salesMicros: micros,
    }),
    extraOf('share', {
      term: label,
      campaign: label,
      share,
      rank: z.int().min(1).max(100_000).nullable(),
      ...numbers,
    }),
    extraOf('budget', {
      campaign: label,
      inBudget: share,
      missedSalesMicros: micros.nullable(),
      ...numbers,
    }),
  ]),
});
export const score = z.object({
  week: day,
  source: z.string().min(1).max(40),
  campaign: label,
  step: z.enum(['raise', 'lower', 'stop']),
  done: z.boolean(),
});
export const mapping = z.object({
  signature: z.string().min(1).max(5000),
  formatId: z.string().max(60),
  mapping: z.partialRecord(z.enum(FIELDS), z.int().min(0).max(500)),
});

const place = z.object({
  campaign: z.string().max(500),
  adGroup: z.string().max(500),
  adProduct: z.string().max(80),
});
export const action = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('negative'),
    match: z.enum(['exact', 'phrase']),
    text: z.string().trim().min(1).max(500),
    places: z.array(place).max(2000),
  }),
  z.object({
    type: z.literal('keyword'),
    text: z.string().trim().min(1).max(500),
    campaign: z.string().max(500),
    adGroup: z.string().max(500),
    adProduct: z.string().max(80),
    bidMicros: micros.min(10_000).max(1_000_000_000),
    blockSource: z.boolean(),
    sources: z.array(place).max(2000),
  }),
  z.object({
    type: z.literal('bid'),
    campaign: z.string().max(500),
    adGroup: z.string().max(500),
    adProduct: z.string().max(80),
    target: z.string().max(1000),
    matchType,
    fromMicros: micros.nullable(),
    toMicros: micros.min(10_000).max(1_000_000_000),
  }),
]);
export const decision = z.object({
  ids: z.array(id).min(1).max(5000),
  /** What each suggestion looked like to the person deciding. */
  versions: z.record(id, z.string().length(32)).optional(),
  decision: z.discriminatedUnion('type', [
    z.object({ type: z.literal('approve') }),
    z.object({ type: z.literal('recommend') }),
    z.object({ type: z.literal('reopen') }),
    z.object({ type: z.literal('reject'), reason: z.string().trim().max(300) }),
    z.object({ type: z.literal('snooze'), until: day }),
  ]),
});
export const rule = z.object({
  id: id.optional(),
  name: z.string().trim().min(1, 'Give the rule a name').max(80),
  effect: z.enum(['block', 'leave', 'ready']),
  enabled: z.boolean().default(true),
  when: z
    .object({
      platforms: z.array(platform).max(4),
      kinds: z.array(z.enum(['block', 'block_phrase', 'promote', 'bid', 'compete'])).max(5),
      minSpend: z.object({ micros, currency }),
      minClicks: z.int().min(1).max(100_000),
      maxOrders: z.number().min(0).max(10_000),
      minConfidence: z.number().min(0).max(1),
      contains: z.array(z.string().trim().min(1).max(80)).max(50),
      campaignContains: z.string().trim().max(200),
    })
    .partial(),
});
export const report = z.object({ from: day, to: day });
export const reportChange = z.object({
  notes: z
    .object({ intro: z.string().max(3000), next: z.string().max(3000) })
    .partial()
    .optional(),
  publish: z.boolean().optional(),
});
export const agency = z
  .object({
    name: z.string().trim().min(1).max(120),
    /** SVG is left out on purpose: it can carry scripts. */
    logo: z
      .string()
      .max(390_000)
      .regex(
        /^data:image\/(?:png|jpeg|webp);base64,[A-Za-z0-9+/=]+$/,
        'Use a PNG, JPG or WebP picture under 280 KB',
      )
      .nullable(),
  })
  .partial();
export const invite = z
  .object({
    email: z
      .email()
      .max(254)
      .transform((e) => e.toLowerCase()),
    role,
    clientIds: z.array(id).max(500).default([]),
  })
  .refine(
    (i) => i.role !== 'client' || i.clientIds.length > 0,
    'Choose at least one client for this person',
  );
