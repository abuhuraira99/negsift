import type { FormatSpec } from '../spec.ts';
import { AMAZON_FORMATS } from './amazon.ts';
import { GOOGLE_FORMATS } from './google.ts';
import { MICROSOFT_FORMATS } from './microsoft.ts';
import { WALMART_FORMATS } from './walmart.ts';

export const FORMATS: readonly FormatSpec[] = [
  ...AMAZON_FORMATS,
  ...WALMART_FORMATS,
  ...GOOGLE_FORMATS,
  ...MICROSOFT_FORMATS,
];

export const formatById = (id: string): FormatSpec | undefined => FORMATS.find((f) => f.id === id);
