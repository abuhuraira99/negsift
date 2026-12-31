import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import type { Role } from '@negsift/api';
import { api, onStore, storeNow } from './api.ts';
import type { Store } from './api.ts';
import type { Client, Me } from './types.ts';

export const useMe = (): ReturnType<typeof useQuery<Me>> =>
  useQuery<Me>({ queryKey: ['me'], queryFn: () => api.get<Me>('/me'), staleTime: Infinity });

export const useStore = (): Store => useSyncExternalStore(onStore, storeNow);

export const useClients = (): ReturnType<typeof useQuery<Client[]>> =>
  useQuery<Client[]>({
    queryKey: ['clients'],
    queryFn: async () => (await api.get<{ clients: Client[] }>('/clients')).clients,
  });

const APPROVERS: readonly Role[] = ['owner', 'approver'];
export const canApprove = (me: Me | undefined): boolean =>
  !!me?.person && APPROVERS.includes(me.person.role);

/** Everything about a client can change after an import or a decision, so it is all fetched again. */
export function useRefresh(): () => Promise<void> {
  const client = useQueryClient();
  return () => client.invalidateQueries({ predicate: (q) => q.queryKey[0] !== 'me' });
}
