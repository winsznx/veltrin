import type { ReactNode } from "react";
import { useParams } from "react-router";
import { TransferDetail } from "../../ui/transfer-detail.tsx";
import "../../styles/activity.css";

export function ActivityDetail(): ReactNode {
  const { id } = useParams();
  return <TransferDetail id={id} mode="receipt" />;
}
