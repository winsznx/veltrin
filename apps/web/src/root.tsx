import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode, type ReactNode } from "react";
import { RouterProvider, type DataRouter } from "react-router";
import { ApiError } from "./lib/api.ts";
import { SessionProvider } from "./lib/session.tsx";

export function createQueryClient(): QueryClient {
  return new QueryClient({
    defaultOptions: {
      queries: {
        staleTime: 5_000,
        refetchOnWindowFocus: true,
        // A refusal won't change on retry; a dropped connection might.
        retry: (count, error) => !(error instanceof ApiError && error.status >= 400 && error.status < 500) && count < 2,
      },
    },
  });
}

/** The one tree both the browser and the build-time prerender render, so the landing's HTML hydrates as it was written. */
export function Root({ client, router }: { client: QueryClient; router: DataRouter }): ReactNode {
  return (
    <StrictMode>
      <QueryClientProvider client={client}>
        <SessionProvider>
          <RouterProvider router={router} />
        </SessionProvider>
      </QueryClientProvider>
    </StrictMode>
  );
}
