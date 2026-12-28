//! The types OpenZeppelin's smart account (stellar-accounts v0.8.0) passes to a policy.
//!
//! stellar-accounts 0.8.0 is built on soroban-sdk 28 and this workspace is on 30, so the
//! crate can't be a dependency. These are copies of its `#[contracttype]`s with the same
//! names, variants, fields and field order, from `packages/accounts/src/smart_account/storage.rs`
//! at commit ddc327eb92d63709436da3a8455f641c2d5476c5. A contracttype's XDR follows from its
//! names and field types, so the copies encode exactly as the originals. `test_account.rs`
//! runs them against the deployed account wasm.

use soroban_sdk::{contracttype, Address, Bytes, BytesN, String, Vec};

/// Who can sign for a smart account under a context rule.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq, PartialOrd, Ord)]
pub enum Signer {
    /// A Soroban address the account authenticates with `require_auth_for_args`.
    Delegated(Address),
    /// A public key checked by the verifier contract at the address.
    External(Address, Bytes),
}

/// What a context rule may authorize.
#[contracttype]
#[derive(Clone, Debug, PartialEq, Eq)]
pub enum ContextRuleType {
    Default,
    CallContract(Address),
    CreateContract(BytesN<32>),
    CreateContractExternalRef(Address, String),
}

/// A context rule as the account stores it and hands it to its policies.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ContextRule {
    pub id: u32,
    pub context_type: ContextRuleType,
    pub name: String,
    pub signers: Vec<Signer>,
    pub signer_ids: Vec<u32>,
    pub policies: Vec<Address>,
    pub policy_ids: Vec<u32>,
    /// The last ledger sequence the rule is valid in. The account checks it, not the policy.
    pub valid_until: Option<u32>,
}
