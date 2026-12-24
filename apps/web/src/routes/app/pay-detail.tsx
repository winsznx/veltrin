import type { ReactNode } from "react";
import { useParams } from "react-router";
import { TransferDetail } from "../../ui/transfer-detail.tsx";
import "../../styles/activity.css";
import "../../styles/pay.css";

export function PayDetail(): ReactNode {
  const { id } = useParams();
  return <TransferDetail id={id} mode="track" />;
}
