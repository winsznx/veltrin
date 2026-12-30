import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { retryRead } from "./lib/retry.ts";
import { SessionProvider } from "./lib/session.tsx";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5_000,
        refetchOnWindowFocus: true,
        retry: retryRead,
      },
    },
  });
}

/** The one tree both the browser and the build-time prerender render, so each prerendered page hydrates as it was written. */
export function Root({ client, children }: { client: QueryClient; children: ReactNode }): ReactNode {
  return (
    <StrictMode>
      <QueryClientProvider client={client}>
        <SessionProvider>
          {children}
        </SessionProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}
