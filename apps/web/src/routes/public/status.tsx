import { Activity, CircleCheck, CircleMinus, CirclePause, CircleX, Database, Fuel, Satellite, Send, Workflow, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";
import type { Status } from "../../lib/api.ts";
import { ago, clock, money } from "../../lib/format.ts";
import { useStatus } from "../../lib/queries.ts";
import { verdict, workerState, type WorkerState } from "../../lib/system-status.ts";
import { ErrorState, Skeleton } from "../../ui/states.tsx";
import { Pill } from "../../ui/status.tsx";
import { InfoPage } from "./info.tsx";
import { UTC } from "../../lib/time-zone.tsx";

function Row({ icon: Icon, name, detail, pill }: { icon: LucideIcon; name: string; detail: ReactNode; pill: ReactNode }): ReactNode {
  return (
    <li className="status-row">
      <span className="status-icon">
        <Icon className="i" aria-hidden="true" />
      </span>
      <div>
        <b>{name}</b>
        <span>{detail}</span>
      </div>
      {pill}
    </li>
  );
}

function Health({ healthy }: { healthy: boolean }): ReactNode {
  return healthy ? (
    <Pill tone="done" icon={CircleCheck}>
      Working
    </Pill>
  ) : (
    <Pill tone="warn" icon={CircleX}>
      Down
    </Pill>
  );
}

const WORKER_PILL: Record<WorkerState, ReactNode> = {
  running: (
    <Pill tone="done" icon={CircleCheck}>
      Working
    </Pill>
  ),
  stopped: (
    <Pill tone="warn" icon={CircleX}>
      Stopped
    </Pill>
  ),
  unknown: (
    <Pill tone="split" icon={CirclePause}>
      Unknown
    </Pill>
  ),
};

function workerDetail({ checkedInSecondsAgo, lastStepAt }: Status["worker"], checkedAt: number): string {
  const seen = checkedInSecondsAgo === null || checkedInSecondsAgo === undefined ? "Hasn't checked in" : `Checked in ${ago(new Date(checkedAt - checkedInSecondsAgo * 1000).toISOString(), checkedAt)}`;
  return lastStepAt ? `${seen}. The last step on any transfer was ${ago(lastStepAt, checkedAt)}` : `${seen}. No transfer has moved yet`;
}

function Board({ status, checkedAt }: { status: Status; checkedAt: number }): ReactNode {
  const { ok: healthy, text } = verdict(status);
  return (
    <>
      <div className={`status-summary ${healthy ? "is-ok" : "is-warn"}`} role="status">
        {healthy ? <CircleCheck className="i" aria-hidden="true" /> : <CircleX className="i" aria-hidden="true" />}
        <div>
          <b>{text}</b>
          <span>Checked at {clock(new Date(checkedAt).toISOString(), UTC)} UTC. This page checks again every 30 seconds.</span>
        </div>
      </div>
      <ul className="status-list">
        <Row icon={Activity} name="API" detail={status.ready ? "Answering and ready" : "Answering, but not ready"} pill={<Health healthy={status.ready} />} />
        <Row icon={Database} name="Database" detail="Quotes, transfers, receipts and invoices" pill={<Health healthy={status.database.healthy} />} />
        <Row icon={Satellite} name="Stellar RPC" detail="Testnet reads and transaction submission" pill={<Health healthy={status.stellar.healthy} />} />
        <Row icon={Workflow} name="Settlement worker" detail={workerDetail(status.worker, checkedAt)} pill={WORKER_PILL[workerState(status.worker)]} />
        <Row
          icon={Send}
          name="Demo payer"
          detail={status.demoPayer.available ? `${money(status.demoPayer.leftToday)} USDC left today, up to ${money(status.demoPayer.perVault)} a day for each vault` : "Not set up on this server"}
          pill={status.demoPayer.available ? <Pill tone="done">Available</Pill> : <Pill tone="split" icon={CircleMinus}>Off</Pill>}
        />
        <Row
          icon={Fuel}
          name="Network fees"
          detail={status.feePayer ? feeDetail(status.feePayer) : "Not set up on this server"}
          pill={status.feePayer ? <Pill tone="done">Paying</Pill> : <Pill tone="split" icon={CircleMinus}>Off</Pill>}
        />
      </ul>
    </>
  );
}

function feeDetail({ balanceXlm, lastDay }: NonNullable<Status["feePayer"]>): string {
  const paid = `paid ${money(lastDay.feesXlm, 4)} XLM for ${lastDay.transactions} ${lastDay.transactions === 1 ? "transaction" : "transactions"} in the last day`;
  return balanceXlm === null ? `Veltrin's fee account ${paid}. Its balance couldn't be read` : `Veltrin's fee account holds ${money(balanceXlm)} XLM and ${paid}`;
}

function BoardSkeleton(): ReactNode {
  return (
    <div aria-busy="true" aria-label="Checking status">
      <Skeleton width="100%" height={72} radius={16} />
      <ul className="status-list">
        {[0, 1, 2, 3, 4, 5].map((row) => (
          <li key={row} className="status-row">
            <Skeleton width={40} height={40} radius={12} />
            <div>
              <Skeleton width={140} height={16} />
              <Skeleton width={220} height={13} />
            </div>
            <Skeleton width={84} height={24} radius={12} />
          </li>
        ))}
      </ul>
    </div>
  );
}

export function StatusPage(): ReactNode {
  const status = useStatus();
  return (
    <InfoPage label="Status" title="Every part of Veltrin, checked live." line="The API, its database, the Stellar RPC, the settlement worker, the demo payer and the account Veltrin pays network fees from, as the API sees them now.">
      <div className="status-board">
        {status.data && status.isError && (
          <p className="notice notice-warn" role="alert">
            <CircleX className="i" aria-hidden="true" />
            The latest check didn't get an answer. This is the one before it.
          </p>
        )}
        {status.data ? <Board status={status.data} checkedAt={status.dataUpdatedAt} /> : status.isError ? <ErrorState title="The API didn't answer" error={status.error} retry={() => void status.refetch()} /> : <BoardSkeleton />}
      </div>
    </InfoPage>
  );
}
