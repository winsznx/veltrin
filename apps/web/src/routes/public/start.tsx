import { ArrowDownLeft, ChevronRight, Eye, Send, Vault, Wallet as WalletIcon } from "lucide-react";
import { useState, type ReactNode } from "react";
import { Link } from "react-router";
import { BaseTag, Logo, StellarTag } from "../../ui/brand.tsx";
import { Pill } from "../../ui/status.tsx";
import { WalletPicker } from "../../ui/wallet-picker.tsx";
import { PasskeySetup } from "./passkey-setup.tsx";
import "../../styles/entry.css";

const STEPS = [
  { icon: Vault, title: "Create your vault and add XLM", body: "One transaction makes a vault only your account controls. XLM you add is pledged in a Blend pool and opens credit." },
  { icon: Send, title: "Pay anyone from cash, a sale or credit", body: "Pick a plan for each payment: spend cash, sell XLM for USDC, or borrow against it. Circle mints the USDC on Base, Arbitrum, Ethereum or Polygon." },
  { icon: ArrowDownLeft, title: "Get paid and let the rule repay", body: "Income from Base, Arbitrum, Ethereum or Polygon lands in your vault and splits by your rule: part repays the debt, part goes to reserve, the rest to you." },
] as const;

export function Start(): ReactNode {
  const [picker, setPicker] = useState(false);
  const [settingUp, setSettingUp] = useState(false);
  return (
    <div className="entry">
      <section className="public-head">
        <p className="label">Get started</p>
        <h1>Pay across chains. Keep control of your assets.</h1>
        <p>Veltrin runs on Stellar testnet and pays out on Base Sepolia, Arbitrum Sepolia, Ethereum Sepolia and Polygon PoS Amoy. There's no email to give. A passkey on your device signs for your account, or you connect a Stellar wallet.</p>
      </section>
      <div className={settingUp ? "entry-setup" : "entry-choices"}>
        <PasskeySetup onStart={() => setSettingUp(true)} />
        {!settingUp && (
          <div className="entry-side">
            <section className="entry-choice">
              <span className="entry-icon">
                <WalletIcon className="i" aria-hidden="true" />
              </span>
              <h2>Connect your own wallet</h2>
              <p>Create a vault, fund it with test XLM and pay a real address on Base. Every step asks your wallet first.</p>
              <div className="entry-tags">
                <StellarTag label="Stellar testnet" />
                <BaseTag label="Base Sepolia" />
              </div>
              <button type="button" className="btn btn-quiet btn-lg" onClick={() => setPicker(true)}>
                <WalletIcon className="i" aria-hidden="true" />
                Connect wallet
              </button>
              <Link className="link-quiet entry-sub" to="/connect">
                Which wallets work
                <ChevronRight className="i" aria-hidden="true" />
              </Link>
            </section>
            <section className="entry-choice">
              <span className="entry-icon">
                <Eye className="i" aria-hidden="true" />
              </span>
              <h2>Watch the demo vault</h2>
              <p>A vault funded on testnet with XLM, real debt from a payment to Base, and income that repaid part of it. Nothing to sign.</p>
              <div className="entry-tags">
                <Pill tone="split" icon={Eye}>
                  Watch-only
                </Pill>
              </div>
              <Link className="btn btn-quiet btn-lg" to="/demo">
                Open the demo
              </Link>
            </section>
          </div>
        )}
      </div>
      <section className="entry-how" aria-labelledby="how-title">
        <h2 id="how-title">How it works</h2>
        <ol className="entry-steps">
          {STEPS.map(({ icon: Icon, title, body }) => (
            <li key={title}>
              <span className="entry-step-icon">
                <Icon className="i" aria-hidden="true" />
              </span>
              <h3>{title}</h3>
              <p>{body}</p>
            </li>
          ))}
        </ol>
        <p className="hint entry-note">
          <Logo name="stellar" size={14} decorative />
          Testnet funds only. Veltrin never asks for a seed phrase or private key.
        </p>
      </section>
      <WalletPicker open={picker} onClose={() => setPicker(false)} />
    </div>
  );
}
