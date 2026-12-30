# Security

Veltrin runs on testnets only. No real money moves, and no third party has audited any of its
contracts: the vault, the collection and the vault policy, which is the newest. The oracle-aggregator
that prices its pool is Blend's code, which Blend publishes as an example that hasn't been audited.

## Reporting a problem

Open a private security advisory on this repository, or contact the owner through their GitHub
profile. Please include the contract or route, the inputs, and what happened.

## What counts

- Any way to move a vault's money without the owner's authorization. Two things are allowed: what
  `allocate` does with the owner's own rule, and what Veltrin's scheduler key does under a rule a
  passkey account added.
- Any way for the scheduler key, or anyone using it, to go past such a rule: another function,
  recipient or chain, more than the cap or the fee limit, a second call in a period, or a payment past
  a schedule's total limit or last run.
- Any way to make a passkey or a recovery key sign something other than what the page showed, or to
  get a contract a stranger set up accepted as someone's passkey account.
- Any way to lock an owner out of their vault or their account.
- Any way to make the API send a transaction it didn't build, or one signed by someone else, or to
  make its fee relay pay for a call outside the ones `docs/THREAT_MODEL.md` lists.
- Any way to make the worker burn twice, borrow twice, or mark a transfer delivered without a
  mint on the destination chain.
- Any way to make an invoice read as paid without the money, or as unpaid once it has arrived.

`docs/THREAT_MODEL.md` lists what each actor can and can't do, and the risks already accepted.
`pnpm audit --prod` and `cargo audit` run in CI. The advisories they skip, each with its reason, are in
`pnpm-workspace.yaml` and `.cargo/audit.toml`.
