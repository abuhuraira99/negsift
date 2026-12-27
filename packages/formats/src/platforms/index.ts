import type { FormatSpec } from '../spec.ts';
import { AMAZON_FORMATS } from './amazon.ts';

export const FORMATS: readonly FormatSpec[] = [...AMAZON_FORMATS];

export const formatById = (id: string): FormatSpec | undefined => FORMATS.find((f) => f.id === id);
