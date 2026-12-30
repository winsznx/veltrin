import type { ReactNode } from "react";
import { OFFICIAL_SOURCES } from "../../../../../packages/chains/src/sources.ts";
import { Explorer, InfoChapter, InfoPage } from "./info.tsx";

/** The site a source lives on, such as circle.com, short enough to stay on one line. */
const site = (url: string): string => new URL(url).host.split(".").slice(-2).join(".");

export function Sources(): ReactNode {
  return (
    <InfoPage
      label="Official sources"
      title="Every address Veltrin trusts and doesn't own."
      line="Each one with the official page it came from, beside the RPC nodes Veltrin reads through. pnpm check:sources reads every one and fails if any differs from this list, or if the code behind Circle's Stellar contracts or the signature verifiers has changed."
    >
      <InfoChapter id="sources" title="Addresses">
        <p>A docs table means the address is printed on the provider's own page. A published config means it's a value in the configuration Blend's own app ships with, and contract storage that a contract from this list stores it. A CLI derivation means the Stellar CLI computes it from the asset. The retired v2 pool's deploy transaction shows Blend's factory created it. Library source means the address is in the source of a library Veltrin ships.</p>
        <p>The two verifiers decide whether every passkey, recovery key and scheduler key signature is valid.</p>
      </InfoChapter>
      <div className="info-table-wrap">
        <table className="table info-table info-sources">
          <caption className="sr-only">Official sources</caption>
          <thead>
            <tr>
              <th scope="col">What</th>
              <th scope="col">Address</th>
              <th scope="col">Source</th>
              <th scope="col">Checked by</th>
            </tr>
          </thead>
          <tbody>
            {OFFICIAL_SOURCES.map(({ what, network, address, url, how }) => (
              <tr key={`${network}-${what}`}>
                <th scope="row">
                  {what}
                  <small>{network}</small>
                </th>
                <td>
                  <code>{address}</code>
                </td>
                <td>
                  <Explorer href={url}>{site(url)}</Explorer>
                </td>
                <td>{how}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </InfoPage>
  );
}
