#![no_std]
//! A policy for OpenZeppelin's smart account (stellar-accounts v0.8.0) that lets one
//! scheduler signer call one function of one Veltrin vault, within limits the account set
//! when it installed the policy. The owner signs once, to add the context rule that carries
//! this policy, and the scheduler then pays on schedule without them.
//!
//! Once a context rule has a policy the account stops checking the rule's signers itself
//! and leaves that to its policies, so `enforce` checks the scheduler too.
//!
//! The policy has no admin and no upgrade, and holds no state that anything but the smart
//! account it belongs to can change. Each record is keyed by the account and its context
//! rule id, and every call that writes one requires that account's authorization.
//!
//! To revoke a schedule, the owner removes its whole context rule with `remove_context_rule`.
//! Removing only this policy with `remove_policy` would leave the scheduler a signer of a rule
//! scoped to the vault with no policy on it, and the account lets such a rule's signers alone
//! make any call to the vault. `test_account.rs` shows both.
//!
//! When `enforce` refuses inside the account's `__check_auth`, the caller sees only that
//! authorization failed. The policy's error code is in the transaction's diagnostic events.
//!
//! This is new Veltrin code and has not been audited.

mod account;

pub use account::{ContextRule, ContextRuleType, Signer};
use soroban_sdk::{
    auth::{Context, ContractContext},
    contract, contracterror, contractevent, contractimpl, contracttype, panic_with_error,
    symbol_short, Address, BytesN, Env, Symbol, TryFromVal, Val, Vec,
};

const DAY_IN_LEDGERS: u32 = 17_280;
/// A record is extended when fewer than 30 days are left, as the vault extends its own.
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
/// Extended to 90 days, so a monthly schedule that runs keeps its record live with room to
/// spare. A record that lapses anyway is archived, never deleted: the next call has to
/// restore it, `last_paid` included, so a lapse can't reopen a period.
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;

/// The one argument of the vault's `pay_out`, copied from `contracts/stellar/vault/src/lib.rs`
/// with the same name, fields and order, so the policy decodes exactly what the vault takes.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct Payout {
    pub amount: i128,
    pub max_fee: i128,
    pub domain: u32,
    pub recipient: BytesN<32>,
    /// Whether Circle's forwarding service should submit the destination mint.
    pub forward: bool,
}

/// Lets the scheduler call the vault's `pay_out` to one recipient on one CCTP domain.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct PayOutLimits {
    pub vault: Address,
    /// The CCTP mint recipient every payment must go to.
    pub recipient: BytesN<32>,
    /// The CCTP destination domain every payment must go to.
    pub domain: u32,
    /// The most one payment may burn. Above zero.
    pub max_amount: i128,
    /// The most CCTP fee one payment may allow. Zero or more; zero allows no fee.
    pub max_fee: i128,
    /// The least time, by ledger timestamp, between two payments. Above zero.
    pub period_seconds: u64,
    /// No payment before this ledger timestamp.
    pub not_before: u64,
    pub scheduler: Signer,
}

/// Lets the scheduler call the vault's `repay`.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct RepayLimits {
    pub vault: Address,
    /// The most one call may ask to repay. Above zero.
    pub max_amount: i128,
    /// The least time, by ledger timestamp, between two repayments. Above zero.
    pub period_seconds: u64,
    /// No repayment before this ledger timestamp.
    pub not_before: u64,
    pub scheduler: Signer,
}

/// The install parameter: which vault function the scheduler may call, and its limits.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub enum Schedule {
    PayOut(PayOutLimits),
    Repay(RepayLimits),
}

/// What the policy keeps for one context rule of one account.
#[contracttype]
#[derive(Clone, Debug, PartialEq)]
pub struct ScheduleState {
    pub schedule: Schedule,
    /// The ledger timestamp of the last call let through, if any.
    pub last_paid: Option<u64>,
}

#[contracttype]
enum DataKey {
    /// The record of one (smart account, context rule id). The account never reuses a rule
    /// id, so a record a failed uninstall left behind can't apply to a later rule.
    Schedule(Address, u32),
}

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    /// The rule already has a schedule from this policy.
    AlreadyInstalled = 4100,
    /// The rule has no schedule from this policy.
    NotInstalled = 4101,
    /// The rule isn't scoped to calls to exactly the schedule's vault.
    RuleNotScopedToVault = 4102,
    /// The schedule's scheduler isn't one of the rule's signers, so it could never sign.
    SchedulerNotInRule = 4103,
    /// The schedule's amount cap is zero or less.
    InvalidMaxAmount = 4104,
    /// The schedule's fee cap is below zero.
    InvalidMaxFee = 4105,
    /// The schedule's period is zero.
    InvalidPeriod = 4106,
    /// What's being authorized isn't a contract call.
    NotAContractCall = 4110,
    /// The call isn't to the schedule's vault.
    WrongContract = 4111,
    /// The call is to a vault function other than the one the schedule allows.
    WrongFunction = 4112,
    /// The scheduler didn't sign.
    SchedulerNotAuthenticated = 4113,
    /// The call's arguments aren't the one argument the function takes.
    InvalidArguments = 4114,
    /// The payment goes to another recipient.
    WrongRecipient = 4115,
    /// The payment goes to another CCTP domain.
    WrongDomain = 4116,
    /// The amount is zero or less.
    AmountNotPositive = 4117,
    /// The amount is above the schedule's cap.
    AmountOverCap = 4118,
    /// The payment's fee limit is below zero.
    FeeNegative = 4119,
    /// The payment's fee limit is above the schedule's cap.
    FeeOverCap = 4120,
    /// The ledger time is before the schedule's `not_before`.
    TooEarly = 4121,
    /// A period hasn't passed since the last call let through.
    PeriodNotElapsed = 4122,
    /// The last call's time plus the period is past the largest timestamp, so no later
    /// call can ever be let through.
    PeriodOverflow = 4123,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct ScheduleInstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    pub schedule: Schedule,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct ScheduleUsed {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
    /// The amount the call asked for, as the policy checked it.
    pub amount: i128,
    pub paid_at: u64,
}

#[contractevent]
#[derive(Clone, Debug, PartialEq)]
pub struct ScheduleUninstalled {
    #[topic]
    pub smart_account: Address,
    pub context_rule_id: u32,
}

#[contract]
pub struct VaultPolicy;

/// The policy interface of stellar-accounts v0.8.0 (`packages/accounts/src/policies/mod.rs`),
/// which the account calls as `enforce`, `install` and `uninstall`.
#[contractimpl]
impl VaultPolicy {
    /// Checks one call the account is authorizing under `context_rule`, and records it.
    ///
    /// The account calls this from its `__check_auth`, once per call that uses the rule,
    /// after it has authenticated every signer in the payload. Refusing panics with an
    /// [`Error`], which fails the account's authorization and so the whole transaction,
    /// the record included. A call let through records its ledger timestamp as `last_paid`.
    ///
    /// For `pay_out` the policy checks the recipient, the domain, the amount and the fee
    /// limit. It doesn't check `forward`, which only says who submits the mint on the
    /// destination chain: the recipient gets the payment either way.
    pub fn enforce(
        e: Env,
        context: Context,
        authenticated_signers: Vec<Signer>,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        let key = DataKey::Schedule(smart_account.clone(), context_rule.id);
        let mut state =
            read(&e, &key).unwrap_or_else(|| panic_with_error!(&e, Error::NotInstalled));

        let Context::Contract(ContractContext {
            contract,
            fn_name,
            args,
        }) = context
        else {
            panic_with_error!(&e, Error::NotAContractCall);
        };
        if contract != *state.schedule.vault() {
            panic_with_error!(&e, Error::WrongContract);
        }
        if fn_name != state.schedule.function() {
            panic_with_error!(&e, Error::WrongFunction);
        }
        if !authenticated_signers.contains(state.schedule.scheduler()) {
            panic_with_error!(&e, Error::SchedulerNotAuthenticated);
        }

        let amount = match &state.schedule {
            Schedule::PayOut(limits) => check_payout(&e, limits, &only_argument(&e, &args)),
            Schedule::Repay(limits) => check_repay(&e, limits, &only_argument(&e, &args)),
        };

        let now = e.ledger().timestamp();
        check_time(&e, &state, now);
        state.last_paid = Some(now);
        write(&e, &key, &state);

        ScheduleUsed {
            smart_account,
            context_rule_id: context_rule.id,
            amount,
            paid_at: now,
        }
        .publish(&e);
    }

    /// Stores `install_params` for `context_rule` of `smart_account`.
    ///
    /// The account calls this when the owner adds this policy to a rule, through
    /// `add_context_rule` or `add_policy`. The rule must be scoped to calls to exactly the
    /// schedule's vault and list the scheduler among its signers, and the limits must be
    /// usable: an amount cap above zero, a fee cap of zero or more, a period above zero.
    pub fn install(
        e: Env,
        install_params: Schedule,
        context_rule: ContextRule,
        smart_account: Address,
    ) {
        smart_account.require_auth();
        validate(&e, &install_params, &context_rule);
        let key = DataKey::Schedule(smart_account.clone(), context_rule.id);
        if e.storage().persistent().has(&key) {
            panic_with_error!(&e, Error::AlreadyInstalled);
        }
        write(
            &e,
            &key,
            &ScheduleState {
                schedule: install_params.clone(),
                last_paid: None,
            },
        );
        ScheduleInstalled {
            smart_account,
            context_rule_id: context_rule.id,
            schedule: install_params,
        }
        .publish(&e);
    }

    /// Deletes the schedule of `context_rule` of `smart_account`, `last_paid` with it.
    ///
    /// The account calls this when the owner removes the policy or the whole rule. After
    /// that the account refuses the scheduler's calls on its own: the rule or the policy
    /// is gone.
    pub fn uninstall(e: Env, context_rule: ContextRule, smart_account: Address) {
        smart_account.require_auth();
        let key = DataKey::Schedule(smart_account.clone(), context_rule.id);
        if !e.storage().persistent().has(&key) {
            panic_with_error!(&e, Error::NotInstalled);
        }
        e.storage().persistent().remove(&key);
        ScheduleUninstalled {
            smart_account,
            context_rule_id: context_rule.id,
        }
        .publish(&e);
    }

    /// The schedule of one context rule of one account and when it last let a call
    /// through, so a scheduler can tell when the next call is due. Reads only.
    pub fn schedule(e: Env, smart_account: Address, context_rule_id: u32) -> Option<ScheduleState> {
        e.storage()
            .persistent()
            .get(&DataKey::Schedule(smart_account, context_rule_id))
    }
}

impl Schedule {
    fn vault(&self) -> &Address {
        match self {
            Schedule::PayOut(limits) => &limits.vault,
            Schedule::Repay(limits) => &limits.vault,
        }
    }

    fn scheduler(&self) -> &Signer {
        match self {
            Schedule::PayOut(limits) => &limits.scheduler,
            Schedule::Repay(limits) => &limits.scheduler,
        }
    }

    fn function(&self) -> Symbol {
        match self {
            Schedule::PayOut(_) => symbol_short!("pay_out"),
            Schedule::Repay(_) => symbol_short!("repay"),
        }
    }

    fn max_amount(&self) -> i128 {
        match self {
            Schedule::PayOut(limits) => limits.max_amount,
            Schedule::Repay(limits) => limits.max_amount,
        }
    }

    fn period_seconds(&self) -> u64 {
        match self {
            Schedule::PayOut(limits) => limits.period_seconds,
            Schedule::Repay(limits) => limits.period_seconds,
        }
    }

    fn not_before(&self) -> u64 {
        match self {
            Schedule::PayOut(limits) => limits.not_before,
            Schedule::Repay(limits) => limits.not_before,
        }
    }
}

fn validate(e: &Env, schedule: &Schedule, context_rule: &ContextRule) {
    if context_rule.context_type != ContextRuleType::CallContract(schedule.vault().clone()) {
        panic_with_error!(e, Error::RuleNotScopedToVault);
    }
    if !context_rule.signers.contains(schedule.scheduler()) {
        panic_with_error!(e, Error::SchedulerNotInRule);
    }
    if schedule.max_amount() <= 0 {
        panic_with_error!(e, Error::InvalidMaxAmount);
    }
    if let Schedule::PayOut(limits) = schedule {
        if limits.max_fee < 0 {
            panic_with_error!(e, Error::InvalidMaxFee);
        }
    }
    if schedule.period_seconds() == 0 {
        panic_with_error!(e, Error::InvalidPeriod);
    }
}

/// The call's single argument. Both vault functions the policy allows take exactly one.
fn only_argument(e: &Env, args: &Vec<Val>) -> Val {
    match (args.len(), args.get(0)) {
        (1, Some(arg)) => arg,
        _ => panic_with_error!(e, Error::InvalidArguments),
    }
}

/// Returns the payout's amount if the payout is within `limits`.
fn check_payout(e: &Env, limits: &PayOutLimits, arg: &Val) -> i128 {
    let payout = Payout::try_from_val(e, arg)
        .unwrap_or_else(|_| panic_with_error!(e, Error::InvalidArguments));
    if payout.recipient != limits.recipient {
        panic_with_error!(e, Error::WrongRecipient);
    }
    if payout.domain != limits.domain {
        panic_with_error!(e, Error::WrongDomain);
    }
    check_amount(e, payout.amount, limits.max_amount);
    if payout.max_fee < 0 {
        panic_with_error!(e, Error::FeeNegative);
    }
    if payout.max_fee > limits.max_fee {
        panic_with_error!(e, Error::FeeOverCap);
    }
    payout.amount
}

/// Returns the amount asked for if it is within `limits`.
fn check_repay(e: &Env, limits: &RepayLimits, arg: &Val) -> i128 {
    let amount = i128::try_from_val(e, arg)
        .unwrap_or_else(|_| panic_with_error!(e, Error::InvalidArguments));
    check_amount(e, amount, limits.max_amount);
    amount
}

fn check_amount(e: &Env, amount: i128, max_amount: i128) {
    if amount <= 0 {
        panic_with_error!(e, Error::AmountNotPositive);
    }
    if amount > max_amount {
        panic_with_error!(e, Error::AmountOverCap);
    }
}

fn check_time(e: &Env, state: &ScheduleState, now: u64) {
    if now < state.schedule.not_before() {
        panic_with_error!(e, Error::TooEarly);
    }
    if let Some(last_paid) = state.last_paid {
        let next = last_paid
            .checked_add(state.schedule.period_seconds())
            .unwrap_or_else(|| panic_with_error!(e, Error::PeriodOverflow));
        if now < next {
            panic_with_error!(e, Error::PeriodNotElapsed);
        }
    }
}

fn read(e: &Env, key: &DataKey) -> Option<ScheduleState> {
    e.storage().persistent().get(key)
}

/// Writes the record and extends it and this contract's instance. The code entry is left to
/// whoever deployed the policy, as the vault leaves its own: every account using the policy
/// shares it, so no one account should pay for it.
fn write(e: &Env, key: &DataKey, state: &ScheduleState) {
    e.storage().persistent().set(key, state);
    e.storage()
        .persistent()
        .extend_ttl(key, TTL_THRESHOLD, TTL_EXTEND_TO);
    e.deployer().extend_ttl_for_contract_instance(
        e.current_contract_address(),
        TTL_THRESHOLD,
        TTL_EXTEND_TO,
    );
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_account;
#[cfg(test)]
mod test_properties;
