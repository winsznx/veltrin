import { useQuery, type UseQueryResult } from "@tanstack/react-query";
import { api, isTransfer, type ActivityItem, type Chain, type Invoice, type Position, type Quote, type Receipt, type RepayRuleReading, type Schedule, type StarterStatus, type Status } from "./api.ts";

const SETTLED = new Set(["SOURCE_REJECTED", "RECONCILED", "ACTION_REQUIRED"]);
const QUIET_MS = 20_000;
const MOVING_MS = 4_000;

export const isSettled = (receipt: Pick<Receipt, "state">): boolean => SETTLED.has(receipt.state);

export function usePosition(vault: string | null): UseQueryResult<Position> {
  return useQuery({
    queryKey: ["vault", vault, "position"],
    queryFn: () => api.get<Position>(`/vaults/${vault}`),
    enabled: vault !== null,
    refetchInterval: (query) => ((query.state.data?.inTransit.count ?? 0) > 0 ? MOVING_MS : QUIET_MS),
  });
}

export function useActivity(vault: string | null): UseQueryResult<ActivityItem[]> {
  return useQuery({
    queryKey: ["vault", vault, "activity"],
    queryFn: () => api.get<ActivityItem[]>(`/vaults/${vault}/activity`),
    enabled: vault !== null,
    refetchInterval: (query) => (query.state.data?.filter(isTransfer).some((item) => !isSettled(item)) ? MOVING_MS : QUIET_MS),
  });
}

export function useInvoices(vault: string | null): UseQueryResult<Invoice[]> {
  return useQuery({
    queryKey: ["vault", vault, "invoices"],
    queryFn: () => api.get<Invoice[]>(`/vaults/${vault}/invoices`),
    enabled: vault !== null,
    refetchInterval: QUIET_MS,
  });
}

export function useInvoice(id: string | undefined): UseQueryResult<Invoice> {
  return useQuery({
    queryKey: ["invoice", id],
    queryFn: () => api.get<Invoice>(`/invoices/${id}`),
    enabled: id !== undefined,
    refetchInterval: (query) => (query.state.data?.status === "paying" ? MOVING_MS : QUIET_MS),
  });
}

export function useReceipt(id: string | undefined): UseQueryResult<Receipt> {
  return useQuery({
    queryKey: ["receipt", id],
    queryFn: () => api.get<Receipt>(`/receipts/${id}`),
    enabled: id !== undefined,
    refetchInterval: (query) => (query.state.data && isSettled(query.state.data) ? false : MOVING_MS),
  });
}

export function useQuote(id: string | undefined): UseQueryResult<Quote> {
  return useQuery({ queryKey: ["quote", id], queryFn: () => api.get<Quote>(`/quotes/${id}`), enabled: id !== undefined });
}

export function useStatus(): UseQueryResult<Status> {
  return useQuery({ queryKey: ["status"], queryFn: () => api.get<Status>("/status"), refetchInterval: 30_000 });
}

/** The registry changes only with a deploy, so it is read once a session. */
export function useChains(): UseQueryResult<Chain[]> {
  return useQuery({ queryKey: ["chains"], queryFn: () => api.get<Chain[]>("/chains"), staleTime: Infinity });
}

export function useSchedules(vault: string | null): UseQueryResult<Schedule[]> {
  return useQuery({
    queryKey: ["vault", vault, "schedules"],
    queryFn: () => api.get<Schedule[]>(`/vaults/${vault}/schedules`),
    enabled: vault !== null,
    refetchInterval: QUIET_MS,
  });
}

/** Rechecked every few seconds while a transfer is on its way, and left alone once it landed. */
export function useStarter(account: string | null): UseQueryResult<StarterStatus> {
  return useQuery({
    queryKey: ["starter", account],
    queryFn: () => api.get<StarterStatus>(`/accounts/${account}/starter`),
    enabled: account !== null,
    refetchInterval: (query) => (query.state.data?.sent && !query.state.data.sent.landed ? 5_000 : false),
  });
}

export function useRepayRule(vault: string | null): UseQueryResult<RepayRuleReading> {
  return useQuery({
    queryKey: ["vault", vault, "repay-rule"],
    queryFn: () => api.get<RepayRuleReading>(`/vaults/${vault}/repay-rule`),
    enabled: vault !== null,
    refetchInterval: QUIET_MS,
  });
}
