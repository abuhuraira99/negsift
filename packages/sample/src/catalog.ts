import type { ClientSettings, Goal, Platform } from '@negsift/engine';

/** The demo agency and its demo clients. None of these businesses exist. */

export interface ProductLine {
  readonly name: string;
  readonly heads: readonly string[];
  readonly styles: readonly string[];
  readonly uses: readonly string[];
  /** Searches that look close but are after something else. */
  readonly offTopic: readonly string[];
  /** Words that mark a whole family of searches with no intent to buy. */
  readonly deadWords: readonly string[];
  readonly orderValue: number;
}

export interface AccountSpec {
  readonly platform: Platform;
  readonly label: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly conversionRate: number;
  readonly lines: readonly string[];
  /** Days one report line covers. */
  readonly grain: 1 | 7;
  readonly size: number;
  /** Also runs a Performance Max campaign, which picks its own searches. */
  readonly pmax?: boolean;
}

export interface ClientSpec {
  readonly slug: string;
  readonly name: string;
  readonly sells: string;
  readonly goal: Goal;
  readonly margin: number | null;
  readonly brandTerms: readonly string[];
  readonly protectedTerms: readonly string[];
  readonly accounts: readonly AccountSpec[];
}

export const AGENCY_NAME = 'Fernway Media';

export const LINES: Record<string, ProductLine> = {
  dogBeds: {
    name: 'Dog beds',
    heads: ['dog bed', 'dog beds', 'pet bed', 'puppy bed'],
    styles: [
      'large',
      'small',
      'orthopedic',
      'washable',
      'memory foam',
      'waterproof',
      'donut',
      'calming',
      'bolster',
      'cooling',
      'grey',
      'extra large',
    ],
    uses: ['for crate', 'for older dogs', 'for labrador', 'with cover', 'for car', 'under 50'],
    offTopic: [
      'dog bed for dollhouse',
      'dog bed drawing',
      'toddler bed with dog theme',
      'dog bed rental',
      'hospital bed for dogs near me',
      'truck bed dog box',
      'dog bed emoji',
      'heated floor mat for garage',
    ],
    deadWords: ['diy', 'pattern', 'free'],
    orderValue: 46,
  },
  leads: {
    name: 'Leads and harnesses',
    heads: ['dog harness', 'dog lead', 'dog leash', 'no pull harness'],
    styles: [
      'reflective',
      'padded',
      'small',
      'large',
      'leather',
      'retractable',
      'hands free',
      'tactical',
      'rope',
      'red',
    ],
    uses: ['for running', 'for puppies', 'for hiking', 'with handle', 'for big dogs'],
    offTopic: [
      'climbing harness for dogs costume',
      'harness racing results',
      'sales leads for groomers',
      'horse lead rope',
      'car wiring harness',
      'baby walking harness',
    ],
    deadWords: ['repair', 'used'],
    orderValue: 28,
  },
  tea: {
    name: 'Loose leaf tea',
    heads: ['loose leaf tea', 'black tea', 'green tea', 'herbal tea'],
    styles: [
      'organic',
      'bulk',
      'earl grey',
      'jasmine',
      'decaf',
      'chai',
      'peppermint',
      'oolong',
      'ceylon',
      'premium',
    ],
    uses: ['gift set', 'sampler', 'for iced tea', 'in tin', 'for sleep', 'with infuser'],
    offTopic: [
      'tea length dress',
      'tea tree oil shampoo',
      'spill the tea podcast',
      'green tea ice cream recipe',
      'tea light holder',
      'golf tee pack',
    ],
    deadWords: ['recipe', 'benefits', 'caffeine'],
    orderValue: 24,
  },
  teaware: {
    name: 'Teapots and mugs',
    heads: ['teapot', 'tea infuser', 'tea mug', 'cast iron teapot'],
    styles: [
      'glass',
      'ceramic',
      'blue',
      'large',
      'japanese',
      'double wall',
      'stainless',
      'with lid',
      'handmade',
      'white',
    ],
    uses: ['for one', 'for loose tea', 'gift', 'with stand', 'stovetop safe'],
    offTopic: [
      'teapot dome scandal',
      'teapot 3d model',
      'im a little teapot lyrics',
      'beer mug set',
      'teapot tattoo',
      'antique teapot value',
    ],
    deadWords: ['antique', 'vintage value'],
    orderValue: 38,
  },
  candles: {
    name: 'Soy candles',
    heads: ['soy candle', 'scented candle', 'candle gift set', 'soy candles'],
    styles: [
      'lavender',
      'vanilla',
      'large',
      'three wick',
      'sandalwood',
      'unscented',
      'citrus',
      'luxury',
      'natural',
      'winter',
    ],
    uses: ['for bathroom', 'for women', 'for men', 'in jar', 'long burning', 'bulk'],
    offTopic: [
      'candle stock pattern',
      'candle power calculator',
      'candle lit dinner near me',
      'spark plug candle',
      'birthday candle numbers',
      'candle festival tickets',
    ],
    deadWords: ['making', 'wax melting', 'wholesale'],
    orderValue: 34,
  },
  drills: {
    name: 'Drill bits',
    heads: ['drill bit set', 'drill bits', 'masonry drill bits', 'hss drill bits'],
    styles: [
      'titanium',
      'cobalt',
      'metric',
      '10mm',
      '6mm',
      'long',
      'sds',
      'hex shank',
      'step',
      'left hand',
    ],
    uses: ['for metal', 'for concrete', 'for wood', 'for tiles', 'with case', 'for hardened steel'],
    offTopic: [
      'drill bit sharpening service',
      'drill sergeant costume',
      'fire drill template',
      'oil drill bit jobs',
      'drill music playlist',
      'dentist drill bit price',
    ],
    deadWords: ['hire', 'manual', 'jobs'],
    orderValue: 27,
  },
  clamps: {
    name: 'Workshop clamps',
    heads: ['g clamp', 'bar clamp', 'quick grip clamp', 'wood clamps'],
    styles: [
      'heavy duty',
      '6 inch',
      '12 inch',
      'mini',
      'aluminium',
      'set of 4',
      'parallel',
      'spring',
      'long',
      'cast iron',
    ],
    uses: ['for woodworking', 'for gluing', 'for welding', 'for table', 'with pads'],
    offTopic: [
      'wheel clamp removal fee',
      'umbilical clamp',
      'clamp meter reading',
      'hair clamp styling',
      'pipe clamp dimensions chart',
      'clamp down lyrics',
    ],
    deadWords: ['dimensions', 'plans'],
    orderValue: 31,
  },
  notebooks: {
    name: 'Notebooks',
    heads: ['notebook', 'dotted notebook', 'lined journal', 'a5 notebook'],
    styles: [
      'leather',
      'hardcover',
      'spiral',
      'recycled',
      'black',
      'thick paper',
      'refillable',
      'pocket',
      'grid',
      'fountain pen friendly',
    ],
    uses: [
      'for work',
      'for students',
      'gift',
      'with pen loop',
      'for bullet journaling',
      'pack of 3',
    ],
    offTopic: [
      'notebook laptop deals',
      'notebook movie cast',
      'python notebook download',
      'notebook cooler fan',
      'gaming notebook reviews',
      'anime notebook episodes',
    ],
    deadWords: ['laptop', 'online', 'printable'],
    orderValue: 29,
  },
  pens: {
    name: 'Fountain pens',
    heads: ['fountain pen', 'fountain pens', 'calligraphy pen', 'gel pens'],
    styles: [
      'fine nib',
      'broad nib',
      'beginner',
      'black',
      'refillable',
      'brass',
      'left handed',
      'blue ink',
      'slim',
      'metal',
    ],
    uses: ['for writing', 'gift box', 'for sketching', 'with converter', 'for school'],
    offTopic: [
      'vape pen charger',
      'insulin pen needles',
      'play pen for baby',
      'pen pal website',
      'pen test certification',
      'pig pen panels',
    ],
    deadWords: ['repair', 'font'],
    orderValue: 36,
  },
  lamps: {
    name: 'Desk lamps',
    heads: ['desk lamp', 'led desk lamp', 'reading lamp', 'clip on lamp'],
    styles: [
      'dimmable',
      'black',
      'brass',
      'usb',
      'swing arm',
      'small',
      'modern',
      'cordless',
      'warm light',
      'green',
    ],
    uses: ['for office', 'for bedside', 'for kids', 'with clamp', 'for piano', 'for drawing'],
    offTopic: [
      'lamp post repair council',
      'uv lamp for reptiles',
      'projector lamp replacement',
      'lava lamp history',
      'heat lamp for chickens',
      'lamp shade frame parts',
    ],
    deadWords: ['replacement', 'wiring', 'parts'],
    orderValue: 52,
  },
  strips: {
    name: 'Light strips',
    heads: ['led light strip', 'led strip lights', 'under cabinet lighting', 'cove lighting'],
    styles: [
      'white',
      'rgb',
      'waterproof',
      '10m',
      '5m',
      'battery',
      'smart',
      'warm white',
      'plug in',
      'cuttable',
    ],
    uses: ['for kitchen', 'for bedroom', 'for stairs', 'with remote', 'for tv', 'for closet'],
    offTopic: [
      'strip mall for sale',
      'comic strip maker',
      'test strips glucose',
      'strip lash glue',
      'weather strip for door',
      'drag strip schedule',
    ],
    deadWords: ['installation', 'driver download', 'voltage'],
    orderValue: 33,
  },
};

const US_EAST = 'America/New_York';
const UK = 'Europe/London';

export const CLIENTS: readonly ClientSpec[] = [
  {
    slug: 'harborline-pets',
    name: 'Harborline Pets',
    sells: 'Dog beds, leads and harnesses',
    goal: { kind: 'acos', target: 0.28 },
    margin: 0.38,
    brandTerms: ['Harborline'],
    protectedTerms: ['orthopedic dog bed'],
    accounts: [
      {
        platform: 'amazon',
        label: 'Amazon US',
        currency: 'USD',
        timeZone: 'America/Los_Angeles',
        conversionRate: 0.105,
        lines: ['dogBeds', 'leads'],
        grain: 7,
        size: 1.3,
      },
      {
        platform: 'walmart',
        label: 'Walmart US',
        currency: 'USD',
        timeZone: US_EAST,
        conversionRate: 0.075,
        lines: ['dogBeds'],
        grain: 7,
        size: 0.8,
      },
    ],
  },
  {
    slug: 'kettle-and-wren',
    name: 'Kettle & Wren',
    sells: 'Loose leaf tea and teaware',
    goal: { kind: 'acos', target: 0.32 },
    margin: 0.45,
    brandTerms: ['Kettle & Wren', 'Kettle and Wren'],
    protectedTerms: [],
    accounts: [
      {
        platform: 'amazon',
        label: 'Amazon US',
        currency: 'USD',
        timeZone: 'America/Los_Angeles',
        conversionRate: 0.12,
        lines: ['tea', 'teaware'],
        grain: 7,
        size: 1,
      },
      {
        platform: 'google',
        label: 'Google US',
        currency: 'USD',
        timeZone: US_EAST,
        conversionRate: 0.042,
        lines: ['tea'],
        grain: 7,
        size: 1,
        pmax: true,
      },
    ],
  },
  {
    slug: 'brackmoor-tools',
    name: 'Brackmoor Tools',
    sells: 'Drill bits and workshop clamps',
    goal: { kind: 'acos', target: 0.25 },
    margin: null,
    brandTerms: ['Brackmoor'],
    protectedTerms: ['sds'],
    accounts: [
      {
        platform: 'amazon',
        label: 'Amazon UK',
        currency: 'GBP',
        timeZone: UK,
        conversionRate: 0.11,
        lines: ['drills', 'clamps'],
        grain: 7,
        size: 1,
      },
      {
        platform: 'microsoft',
        label: 'Microsoft UK',
        currency: 'GBP',
        timeZone: UK,
        conversionRate: 0.05,
        lines: ['drills'],
        grain: 7,
        size: 0.8,
      },
    ],
  },
  {
    slug: 'tallowgate-candles',
    name: 'Tallowgate Candles',
    sells: 'Soy candles and gift sets',
    goal: { kind: 'roas', target: 3.5 },
    margin: 0.5,
    brandTerms: ['Tallowgate'],
    protectedTerms: ['candle gift set'],
    accounts: [
      {
        platform: 'google',
        label: 'Google US',
        currency: 'USD',
        timeZone: US_EAST,
        conversionRate: 0.05,
        lines: ['candles'],
        grain: 1,
        size: 0.8,
      },
      {
        platform: 'microsoft',
        label: 'Microsoft US',
        currency: 'USD',
        timeZone: US_EAST,
        conversionRate: 0.055,
        lines: ['candles'],
        grain: 7,
        size: 0.7,
      },
    ],
  },
  {
    slug: 'quillhaven',
    name: 'Quillhaven',
    sells: 'Notebooks and fountain pens',
    goal: { kind: 'roas', target: 4 },
    margin: 0.42,
    brandTerms: ['Quillhaven'],
    protectedTerms: [],
    accounts: [
      {
        platform: 'google',
        label: 'Google Canada',
        currency: 'CAD',
        timeZone: 'America/Toronto',
        conversionRate: 0.055,
        lines: ['notebooks', 'pens'],
        grain: 7,
        size: 0.9,
      },
      {
        platform: 'google',
        label: 'Google US',
        currency: 'USD',
        timeZone: US_EAST,
        conversionRate: 0.05,
        lines: ['notebooks'],
        grain: 7,
        size: 0.7,
      },
    ],
  },
  {
    slug: 'lumenrook',
    name: 'Lumenrook Lighting',
    sells: 'Desk lamps and light strips',
    goal: { kind: 'acos', target: 0.3 },
    margin: 0.4,
    brandTerms: ['Lumenrook'],
    protectedTerms: [],
    accounts: [
      {
        platform: 'amazon',
        label: 'Amazon US',
        currency: 'USD',
        timeZone: 'America/Los_Angeles',
        conversionRate: 0.095,
        lines: ['lamps', 'strips'],
        grain: 7,
        size: 1.1,
      },
      {
        platform: 'walmart',
        label: 'Walmart US',
        currency: 'USD',
        timeZone: US_EAST,
        conversionRate: 0.07,
        lines: ['lamps'],
        grain: 7,
        size: 0.7,
      },
      {
        platform: 'google',
        label: 'Google US',
        currency: 'USD',
        timeZone: US_EAST,
        conversionRate: 0.045,
        lines: ['strips'],
        grain: 7,
        size: 0.8,
      },
    ],
  },
];

export const settingsFor = (client: ClientSpec, defaults: ClientSettings): ClientSettings => ({
  ...defaults,
  goal: client.goal,
  margin: client.margin,
  brandTerms: client.brandTerms,
  protectedTerms: client.protectedTerms,
});
