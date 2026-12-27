import type {
  AccountSummary,
  ClientSettings,
  DriftAlert,
  Overlap,
  Platform,
  ProtectedItem,
  WatchItem,
} from '@negsift/engine';
import type { Role } from '@negsift/api';

export interface Me {
  readonly accounts: boolean;
  readonly person: {
    readonly name: string;
    readonly role: Role;
    readonly agency: string;
    readonly logo: string | null;
    readonly sample: boolean;
    readonly clientIds: readonly string[];
  } | null;
}
export interface Account {
  readonly id: string;
  readonly platform: Platform;
  readonly label: string;
  readonly currency: string;
  readonly timeZone: string;
  readonly lastDay: string | null;
  readonly setupAt: string | null;
}
export interface Client {
  readonly id: string;
  readonly name: string;
  readonly sells: string;
  readonly settings: ClientSettings;
  readonly accounts: readonly Account[];
  readonly counts: Partial<Record<string, number>>;
  readonly waste: readonly { readonly currency: string; readonly micros: number }[];
  readonly run: {
    readonly accounts: readonly AccountSummary[];
    readonly drift: readonly DriftAlert[];
    readonly at: string;
  } | null;
}
export interface Findings {
  readonly accounts: readonly AccountSummary[];
  readonly watch: readonly WatchItem[];
  readonly drift: readonly DriftAlert[];
  readonly overlaps: readonly Overlap[];
  readonly protectedItems: readonly ProtectedItem[];
  readonly at: string | null;
}
