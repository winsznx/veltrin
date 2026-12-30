import type { ReactNode } from "react";
import { Link } from "react-router";
import { REPO_URL } from "../../lib/repo.ts";
import { Mark } from "../../ui/brand.tsx";
import { InfoChapter, InfoPage } from "./info.tsx";

export function About(): ReactNode {
  return (
    <InfoPage label="About" title="Credit on Stellar, payments on Base." line="Veltrin lets you pay someone on Base with credit against the XLM you keep on Stellar, and splits what you're paid back by a rule you set.">
      <figure className="name-card" aria-label="Where the name comes from">
        <Mark size={44} />
        <dl>
          <div>
            <dt lang="la">vel</dt>
            <dd>and/or</dd>
          </div>
          <div>
            <dt lang="la">trinus</dt>
            <dd>threefold</dd>
          </div>
        </dl>
        <figcaption>Pay with cash or credit. Every payment back splits three ways.</figcaption>
      </figure>

      <InfoChapter id="what" title="What it is">
        <p>
          Your Veltrin vault is a Soroban contract on Stellar that answers to you, and to any rule a passkey account adds for automatic repayment or a schedule. You put XLM in it as collateral in a Blend pool, and it can borrow USDC against that. When you pay someone on Base, the vault spends its cash first, borrows the rest, and sends USDC over Circle CCTP. Your XLM stays pledged in the pool, in the vault's name.
        </p>
        <p>
          When someone pays you from Base, Veltrin's worker mints the USDC on Stellar, and your rule splits it once it reaches the vault: part repays the debt, part goes to a reserve, and the rest is yours to spend. You set the split in basis points, cap what one payment can repay, and can pause it.
        </p>
      </InfoChapter>

      <InfoChapter id="state" title="Where it stands">
        <p>
          It runs on testnets only: Stellar testnet, with Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy, and a funded demo vault anyone can open without signing up. The <Link to="/limits">limits</Link> page lists what it doesn't do yet, and the <Link to="/docs/evidence">evidence</Link> lists every run it was measured on.
        </p>
        <p>
          Every contract, the API, the worker and this site are in one repository.
          {REPO_URL && (
            <>
              {" "}
              <a href={REPO_URL} target="_blank" rel="noreferrer">
                Read the source
              </a>
              .
            </>
          )}
        </p>
      </InfoChapter>
    </InfoPage>
  );
}
