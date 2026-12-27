import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { Router } from 'wouter';
import { useHashLocation } from 'wouter/use-hash-location';
import { RequestError } from '../lib/api.ts';
import '../styles/app.css';
import { Toasts } from '../ui/ui.tsx';
import { App } from './App.tsx';

const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, error) => count < 2 && !(error instanceof RequestError && error.status >= 400),
    },
  },
});

const root = document.getElementById('root');
if (root) {
  createRoot(root).render(
    <StrictMode>
      <QueryClientProvider client={queries}>
        <Router hook={useHashLocation}>
          <Toasts>
            <App />
          </Toasts>
        </Router>
      </QueryClientProvider>
    </StrictMode>,
  );
}
