#![no_std]
//! An owner's vault. It holds the owner's Blend position itself, pays out over
//! CCTP, and divides incoming payments by a rule only the owner can set.

mod blend;
mod cctp;
mod rule;

use blend::{PoolClient, Request};
use cctp::MessengerClient;
pub use rule::{Rule, Split};
use soroban_sdk::{
    auth::{ContractContext, InvokerContractAuthEntry, SubContractInvocation},
    contract, contractclient, contracterror, contractevent, contractimpl, contracttype,
    panic_with_error, symbol_short,
    token::TokenClient,
    vec, Address, BytesN, ContractExecutable, Env, IntoVal,
};

const DAY_IN_LEDGERS: u32 = 17_280;
const TTL_THRESHOLD: u32 = 30 * DAY_IN_LEDGERS;
const TTL_EXTEND_TO: u32 = 90 * DAY_IN_LEDGERS;
const APPROVAL_LEDGERS: u32 = 50;

/// CCTP messages carry six decimals while Stellar USDC has seven.
const CCTP_UNIT: i128 = 10;

#[contracterror]
#[derive(Copy, Clone, Debug, PartialEq)]
#[repr(u32)]
pub enum Error {
    InvalidAmount = 1,
    InvalidRule = 2,
    RuleNotSet = 3,
    RulePaused = 4,
    NothingToAllocate = 5,
    InsufficientCash = 6,
    InsufficientReserve = 7,
    NotCctpPrecision = 8,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub owner: Address,
    pub pool: Address,
    pub usdc: Address,
    pub messenger: Address,
    pub collection_wasm: BytesN<32>,
}

#[contracttype]
#[derive(Clone)]
pub struct Payout {
    pub amount: i128,
    pub max_fee: i128,
    pub domain: u32,
    pub recipient: BytesN<32>,
    /// Whether Circle's forwarding service should submit the destination mint.
    pub forward: bool,
}

#[contracttype]
enum DataKey {
    Config,
    Rule,
    Paused,
    Reserve,
}

#[contractevent]
pub struct Allocated {
    #[topic]
    pub invoice: BytesN<32>,
    pub received: i128,
    pub repaid: i128,
    pub reserved: i128,
    pub released: i128,
}

#[contractevent]
pub struct PaidOut {
    #[topic]
    pub domain: u32,
    #[topic]
    pub recipient: BytesN<32>,
    pub amount: i128,
    pub borrowed: i128,
}

#[allow(dead_code)]
#[contractclient(name = "CollectionClient")]
trait Collection {
    fn sweep(env: Env, asset: Address) -> i128;
}

#[contract]
pub struct Vault;

#[contractimpl]
impl Vault {
    pub fn __constructor(env: Env, config: Config) {
        env.storage().instance().set(&DataKey::Config, &config);
    }

    pub fn config(env: Env) -> Config {
        config(&env)
    }

    pub fn rule(env: Env) -> Option<Rule> {
        env.storage().instance().get(&DataKey::Rule)
    }

    pub fn paused(env: Env) -> bool {
        paused(&env)
    }

    pub fn reserve(env: Env) -> i128 {
        reserve(&env)
    }

    /// Settlement cash the vault holds outside the reserve.
    pub fn cash(env: Env) -> i128 {
        cash(&env, &config(&env))
    }

    /// What the vault owes the pool now, including accrued interest.
    pub fn debt(env: Env) -> i128 {
        debt(&env, &config(&env))
    }

    pub fn set_rule(env: Env, rule: Rule) {
        authorize_owner(&env);
        if !rule.is_valid() {
            panic_with_error!(&env, Error::InvalidRule);
        }
        env.storage().instance().set(&DataKey::Rule, &rule);
    }

    pub fn set_paused(env: Env, paused: bool) {
        authorize_owner(&env);
        env.storage().instance().set(&DataKey::Paused, &paused);
    }

    /// Moves `amount` of `asset` from the owner into the pool as the vault's collateral.
    pub fn deposit(env: Env, asset: Address, amount: i128) {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        let vault = env.current_contract_address();
        TokenClient::new(&env, &asset).transfer(&config.owner, &vault, &amount);
        submit_spending(&env, &config, blend::DEPOSIT_COLLATERAL, &asset, amount);
    }

    /// Withdraws collateral to the owner, subject to the pool's health check.
    pub fn withdraw(env: Env, asset: Address, amount: i128) {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        let vault = env.current_contract_address();
        let token = TokenClient::new(&env, &asset);
        let before = token.balance(&vault);
        submit(&env, &config, blend::WITHDRAW_COLLATERAL, &asset, amount);
        let withdrawn = token.balance(&vault) - before;
        token.transfer(&vault, &config.owner, &withdrawn);
    }

    pub fn borrow(env: Env, amount: i128) {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        submit(&env, &config, blend::BORROW, &config.usdc, amount);
    }

    /// Repays up to `amount` of the vault's debt from its own cash.
    pub fn repay(env: Env, amount: i128) -> i128 {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        let repayment = amount.min(debt(&env, &config));
        require_cash(&env, &config, repayment);
        repay(&env, &config, repayment);
        repayment
    }

    /// Burns cash for delivery on another chain.
    pub fn pay_out(env: Env, payout: Payout) {
        let config = authorize_owner(&env);
        pay_out(&env, &config, &payout, 0);
    }

    /// Borrows and burns in one invocation, so a failed payment leaves no debt behind.
    pub fn borrow_and_pay_out(env: Env, borrow: i128, payout: Payout) {
        let config = authorize_owner(&env);
        require_positive(&env, borrow);
        submit(&env, &config, blend::BORROW, &config.usdc, borrow);
        pay_out(&env, &config, &payout, borrow);
    }

    /// Sends cash, never the reserve, to the owner.
    pub fn withdraw_cash(env: Env, amount: i128) {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        require_cash(&env, &config, amount);
        release(&env, &config, amount);
    }

    /// Turns part of the reserve back into spendable cash.
    pub fn release_reserve(env: Env, amount: i128) {
        authorize_owner(&env);
        require_positive(&env, amount);
        let held = reserve(&env);
        if amount > held {
            panic_with_error!(&env, Error::InsufficientReserve);
        }
        env.storage()
            .instance()
            .set(&DataKey::Reserve, &(held - amount));
    }

    /// Deploys the receiving address for an invoice.
    pub fn open_collection(env: Env, invoice: BytesN<32>) -> Address {
        let config = authorize_owner(&env);
        env.deployer()
            .with_current_contract(invoice)
            .deploy_contract(
                ContractExecutable::Wasm(config.collection_wasm),
                (env.current_contract_address(),),
            )
    }

    pub fn collection(env: Env, invoice: BytesN<32>) -> Address {
        collection(&env, &invoice)
    }

    /// Applies the owner's rule to whatever an invoice has collected. Anyone may
    /// call it: the rule alone decides where the money goes.
    pub fn allocate(env: Env, invoice: BytesN<32>) -> Split {
        extend_ttl(&env);
        let config = config(&env);
        if paused(&env) {
            panic_with_error!(&env, Error::RulePaused);
        }
        let rule: Rule = env
            .storage()
            .instance()
            .get(&DataKey::Rule)
            .unwrap_or_else(|| panic_with_error!(&env, Error::RuleNotSet));

        let source = collection(&env, &invoice);
        let received = CollectionClient::new(&env, &source).sweep(&config.usdc);
        if received == 0 {
            panic_with_error!(&env, Error::NothingToAllocate);
        }

        let split = rule.split(received, debt(&env, &config));
        if split.repaid > 0 {
            repay(&env, &config, split.repaid);
        }
        env.storage()
            .instance()
            .set(&DataKey::Reserve, &(reserve(&env) + split.reserved));
        if split.released > 0 {
            release(&env, &config, split.released);
        }

        Allocated {
            invoice,
            received,
            repaid: split.repaid,
            reserved: split.reserved,
            released: split.released,
        }
        .publish(&env);
        split
    }

    /// Returns any asset held by an invoice address to the owner, bypassing the rule.
    pub fn recover(env: Env, invoice: BytesN<32>, asset: Address) -> i128 {
        let config = authorize_owner(&env);
        let source = collection(&env, &invoice);
        let amount = CollectionClient::new(&env, &source).sweep(&asset);
        if amount > 0 {
            TokenClient::new(&env, &asset).transfer(
                &env.current_contract_address(),
                &config.owner,
                &amount,
            );
        }
        amount
    }
}

fn config(env: &Env) -> Config {
    env.storage().instance().get(&DataKey::Config).unwrap()
}

fn paused(env: &Env) -> bool {
    env.storage()
        .instance()
        .get(&DataKey::Paused)
        .unwrap_or(false)
}

fn reserve(env: &Env) -> i128 {
    env.storage().instance().get(&DataKey::Reserve).unwrap_or(0)
}

fn cash(env: &Env, config: &Config) -> i128 {
    TokenClient::new(env, &config.usdc).balance(&env.current_contract_address()) - reserve(env)
}

fn debt(env: &Env, config: &Config) -> i128 {
    let pool = PoolClient::new(env, &config.pool);
    let reserve = pool.get_reserve(&config.usdc);
    let shares = pool
        .get_positions(&env.current_contract_address())
        .liabilities
        .get(reserve.config.index)
        .unwrap_or(0);
    reserve.debt_value(shares)
}

fn collection(env: &Env, invoice: &BytesN<32>) -> Address {
    env.deployer()
        .with_current_contract(invoice.clone())
        .deployed_address()
}

/// Extends this vault only. The contract code is shared by every vault, so its
/// rent is paid once by the deployer instead of by whichever owner calls next.
fn extend_ttl(env: &Env) {
    env.deployer().extend_ttl_for_contract_instance(
        env.current_contract_address(),
        TTL_THRESHOLD,
        TTL_EXTEND_TO,
    );
}

fn authorize_owner(env: &Env) -> Config {
    let config = config(env);
    config.owner.require_auth();
    extend_ttl(env);
    config
}

fn require_positive(env: &Env, amount: i128) {
    if amount <= 0 {
        panic_with_error!(env, Error::InvalidAmount);
    }
}

fn require_cash(env: &Env, config: &Config, amount: i128) {
    if amount > cash(env, config) {
        panic_with_error!(env, Error::InsufficientCash);
    }
}

fn release(env: &Env, config: &Config, amount: i128) {
    TokenClient::new(env, &config.usdc).transfer(
        &env.current_contract_address(),
        &config.owner,
        &amount,
    );
}

fn submit(env: &Env, config: &Config, request_type: u32, asset: &Address, amount: i128) {
    let vault = env.current_contract_address();
    PoolClient::new(env, &config.pool).submit(
        &vault,
        &vault,
        &vault,
        &vec![
            env,
            Request {
                request_type,
                address: asset.clone(),
                amount,
            },
        ],
    );
}

fn submit_spending(env: &Env, config: &Config, request_type: u32, asset: &Address, amount: i128) {
    let vault = env.current_contract_address();
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: asset.clone(),
                fn_name: symbol_short!("transfer"),
                args: (vault, config.pool.clone(), amount).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
    submit(env, config, request_type, asset, amount);
}

fn repay(env: &Env, config: &Config, amount: i128) {
    if amount > 0 {
        submit_spending(env, config, blend::REPAY, &config.usdc, amount);
    }
}

fn pay_out(env: &Env, config: &Config, payout: &Payout, borrowed: i128) {
    require_positive(env, payout.amount);
    if payout.amount % CCTP_UNIT != 0 || payout.max_fee % CCTP_UNIT != 0 {
        panic_with_error!(env, Error::NotCctpPrecision);
    }
    require_cash(env, config, payout.amount);

    let vault = env.current_contract_address();
    let approval_end = env.ledger().sequence() + APPROVAL_LEDGERS;
    TokenClient::new(env, &config.usdc).approve(
        &vault,
        &config.messenger,
        &payout.amount,
        &approval_end,
    );

    let messenger = MessengerClient::new(env, &config.messenger);
    if payout.forward {
        messenger.deposit_for_burn_with_hook(
            &vault,
            &payout.amount,
            &payout.domain,
            &payout.recipient,
            &config.usdc,
            &cctp::any_caller(env),
            &payout.max_fee,
            &cctp::STANDARD_FINALITY,
            &cctp::forward_hook(env),
        );
    } else {
        messenger.deposit_for_burn(
            &vault,
            &payout.amount,
            &payout.domain,
            &payout.recipient,
            &config.usdc,
            &cctp::any_caller(env),
            &payout.max_fee,
            &cctp::STANDARD_FINALITY,
        );
    }

    PaidOut {
        domain: payout.domain,
        recipient: payout.recipient.clone(),
        amount: payout.amount,
        borrowed,
    }
    .publish(env);
}

#[cfg(test)]
mod test;
