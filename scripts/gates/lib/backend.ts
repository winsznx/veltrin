import { SETTLED, type State } from "@veltrin/domain/transfer";
import { assert, sleep } from "@veltrin/chains/util";
import { connect, LOCAL_DATABASE_URL } from "@veltrin/store/database";
import { find, history } from "@veltrin/store/transfers";
import { startApi, type Reply } from "./api.ts";
import { startWorker, waitForState } from "./worker.ts";

const POLL_MS = 2_000;

/** A transfer as a gate records it, whichever backend settled it. */
export interface Settled {
  id: string;
  state: State;
  sourceTx: string;
  destinationTx: string | null;
  allocationTx: string | null;
  /** Stellar units, as the vault reported the split. */
  allocation: Record<string, string> | null;
  timeline: { state: State; at: Date }[];
}

export interface Backend {
  /** Where the gate's calls go, for the evidence. */
  api: string;
  call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<Reply<T>>;
  /** Waits until the transfer is in one of `states`, or fails if it settles anywhere else. */
  waitFor(id: string, states: State[], timeoutMs: number): Promise<Settled>;
  stateOf(id: string): Promise<State>;
  stop(): Promise<void>;
}

interface ReceiptBody {
  state: State;
  problem: string | null;
  transactions: { burn: { hash: string }; mint: { hash: string } | null; allocation: { hash: string } | null };
  allocation: Record<string, string> | null;
  timeline: { state: State; at: string }[];
}

/**
 * With `VELTRIN_API` set, a gate runs against that deployed API and its own worker, as a user's browser would, and
 * follows each transfer through the public receipt. A rate-limited call waits as long as the API asks and goes again. Otherwise it starts the API and worker from this tree on a local
 * database, which is what the crash and race runs need.
 */
export async function backend(readAccount: string): Promise<Backend> {
  const remote = process.env.VELTRIN_API?.replace(/\/$/, "");
  return remote ? deployed(remote) : local(process.env.DATABASE_URL ?? LOCAL_DATABASE_URL, readAccount);
}

function deployed(base: string): Backend {
  async function call<T>(method: "GET" | "POST", path: string, body?: unknown): Promise<Reply<T>> {
    for (;;) {
      const response = await fetch(`${base}${path}`, {
        method,
        headers: body === undefined ? {} : { "content-type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
      });
      const reply: T & { error?: string } = await response.json();
      if (response.status !== 429) return { status: response.status, body: reply };
      await sleep(Number(response.headers.get("retry-after") ?? 5) * 1_000);
    }
  }
  return {
    api: base,
    call,
    async waitFor(id, states, timeoutMs) {
      const deadline = performance.now() + timeoutMs;
      while (performance.now() < deadline) {
        const receipt = await call<ReceiptBody>("GET", `/receipts/${id}`);
        assert(receipt.status === 200, `receipt ${id}: ${JSON.stringify(receipt.body)}`);
        const { state } = receipt.body;
        if (states.includes(state)) {
          const { transactions, allocation, timeline } = receipt.body;
          return {
            id,
            state,
            sourceTx: transactions.burn.hash,
            destinationTx: transactions.mint?.hash ?? null,
            allocationTx: transactions.allocation?.hash ?? null,
            allocation,
            timeline: timeline.map((step) => ({ state: step.state, at: new Date(step.at) })),
          };
        }
        assert(!SETTLED.includes(state), `transfer ${id} ended as ${state}: ${receipt.body.problem}`);
        await sleep(POLL_MS);
      }
      throw new Error(`transfer ${id} did not reach ${states.join(" or ")} within ${timeoutMs} ms`);
    },
    async stateOf(id) {
      const receipt = await call<ReceiptBody>("GET", `/receipts/${id}`);
      assert(receipt.status === 200, `receipt ${id}: ${JSON.stringify(receipt.body)}`);
      return receipt.body.state;
    },
    async stop() {},
  };
}

async function local(databaseUrl: string, readAccount: string): Promise<Backend> {
  const api = await startApi(databaseUrl, readAccount);
  const worker = startWorker(databaseUrl);
  const sql = connect(databaseUrl);
  return {
    api: "this tree, on a local database",
    call: api.call,
    async waitFor(id, states, timeoutMs) {
      const transfer = await waitForState(sql, id, states, timeoutMs);
      const events = await history(sql, id);
      return {
        id,
        state: transfer.state,
        sourceTx: transfer.sourceTx,
        destinationTx: transfer.destinationTx,
        allocationTx: transfer.allocationTx,
        allocation: transfer.allocation,
        timeline: events.map(({ to, at }) => ({ state: to, at })),
      };
    },
    async stateOf(id) {
      const transfer = await find(sql, id);
      assert(transfer !== undefined, `no transfer ${id}`);
      return transfer.state;
    },
    async stop() {
      await worker.stop();
      await api.stop();
      await sql.end();
    },
  };
}
