/**
 * The wallets Veltrin offers, each imported by itself. The kit's own `defaultModules` also loads LOBSTR's
 * module, whose package is GPL-3.0 and can't ship in an Apache-2.0 app, and MetaMask's, which signs only on
 * Stellar's mainnet.
 */
import { AlbedoModule } from "@creit.tech/stellar-wallets-kit/modules/albedo";
import { BitgetModule } from "@creit.tech/stellar-wallets-kit/modules/bitget";
import { CactusLinkModule } from "@creit.tech/stellar-wallets-kit/modules/cactuslink";
import { DcentModule } from "@creit.tech/stellar-wallets-kit/modules/dcent";
import { FordefiModule } from "@creit.tech/stellar-wallets-kit/modules/fordefi";
import { GhostsigModule } from "@creit.tech/stellar-wallets-kit/modules/ghostsig";
import { HanaModule } from "@creit.tech/stellar-wallets-kit/modules/hana";
import { KleverModule } from "@creit.tech/stellar-wallets-kit/modules/klever";
import { OneKeyModule } from "@creit.tech/stellar-wallets-kit/modules/onekey";
import { RabetModule } from "@creit.tech/stellar-wallets-kit/modules/rabet";
import { ScopulyModule } from "@creit.tech/stellar-wallets-kit/modules/scopuly";
import { VarialModule } from "@creit.tech/stellar-wallets-kit/modules/varial";
import { xBullModule } from "@creit.tech/stellar-wallets-kit/modules/xbull";
import type { ModuleInterface } from "@creit.tech/stellar-wallets-kit/types";

export const walletModules = (): ModuleInterface[] => [
  new AlbedoModule(),
  new BitgetModule(),
  new CactusLinkModule(),
  new DcentModule(),
  new FordefiModule(),
  new GhostsigModule(),
  new HanaModule(),
  new KleverModule(),
  new OneKeyModule(),
  new RabetModule(),
  new ScopulyModule(),
  new VarialModule(),
  new xBullModule(),
];
