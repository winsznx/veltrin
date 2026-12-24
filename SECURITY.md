# Security

Veltrin runs on testnets only. No
real money moves, and nothing here has been audited by a third party.

## Reporting a problem

Open a private security advisory on this repository, or contact the owner through their GitHub
profile. Please include the contract or route, the inputs, and what happened.

## What counts

- Any way to move a vault's money without the owner's signature, beyond what `allocate` does
  with the owner's own rule.
- Any way to make the API send a transaction it didn't build, or one signed by someone else.
- Any way to make the worker burn twice, borrow twice, or mark a transfer delivered without a
  mint on the destination chain.

`docs/THREAT_MODEL.md` lists what each actor can and can't do, and the risks already accepted.
