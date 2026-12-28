#![no_std]
//! An owner's vault. It holds the owner's Blend position itself, sells or borrows
//! against it to pay out over CCTP, and divides incoming payments by a rule only the
//! owner can set.

mod blend;
mod cctp;
mod rule;
mod swap;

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
use swap::RouterClient;
pub use swap::Sale;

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
    InvalidSale = 9,
}

#[contracttype]
#[derive(Clone)]
pub struct Config {
    pub owner: Address,
    pub pool: Address,
    pub usdc: Address,
    pub messenger: Address,
    /// The Soroswap router a sale goes through.
    pub router: Address,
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
    /// What allocations have repaid for one invoice so far, so the rule's cap holds per invoice.
    Repaid(BytesN<32>),
}

#[contractevent]
pub struct Allocated {
    #[topic]
    pub invoice: BytesN<32>,
    pub received: i128,
    pub repaid: i128,
    pub reserved: i128,
    pub released: i128,
    /// The part of `released` that stayed in the vault as cash because the owner could not receive it.
    pub kept: i128,
}

#[contractevent]
pub struct Sold {
    #[topic]
    pub asset: Address,
    pub amount: i128,
    pub received: i128,
}

#[contractevent]
pub struct PaidOut {
    #[topic]
    pub domain: u32,
    #[topic]
    pub recipient: BytesN<32>,
    pub amount: i128,
    pub borrowed: i128,
    pub sold: i128,
}

#[contractevent]
pub struct RuleSet {
    pub rule: Rule,
}

#[contractevent]
pub struct PauseSet {
    pub paused: bool,
}

#[contractevent]
pub struct Deposited {
    #[topic]
    pub asset: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Withdrawn {
    #[topic]
    pub asset: Address,
    pub amount: i128,
}

#[contractevent]
pub struct Borrowed {
    pub amount: i128,
}

#[contractevent]
pub struct DebtRepaid {
    pub amount: i128,
}

#[contractevent]
pub struct ReserveReleased {
    pub amount: i128,
    /// The reserve left after the release.
    pub reserve: i128,
}

#[contractevent]
pub struct CashWithdrawn {
    pub amount: i128,
}

#[contractevent]
pub struct Recovered {
    #[topic]
    pub invoice: BytesN<32>,
    #[topic]
    pub asset: Address,
    pub amount: i128,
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
        RuleSet { rule }.publish(&env);
    }

    pub fn set_paused(env: Env, paused: bool) {
        authorize_owner(&env);
        env.storage().instance().set(&DataKey::Paused, &paused);
        PauseSet { paused }.publish(&env);
    }

    /// Moves `amount` of `asset` from the owner into the pool as the vault's collateral.
    pub fn deposit(env: Env, asset: Address, amount: i128) {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        let vault = env.current_contract_address();
        TokenClient::new(&env, &asset).transfer(&config.owner, &vault, &amount);
        submit_spending(&env, &config, blend::DEPOSIT_COLLATERAL, &asset, amount);
        Deposited { asset, amount }.publish(&env);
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
        Withdrawn {
            asset,
            amount: withdrawn,
        }
        .publish(&env);
    }

    pub fn borrow(env: Env, amount: i128) {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        submit(&env, &config, blend::BORROW, &config.usdc, amount);
        Borrowed { amount }.publish(&env);
    }

    /// Repays up to `amount` of the vault's debt from its own cash.
    pub fn repay(env: Env, amount: i128) -> i128 {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        let repayment = amount.min(debt(&env, &config));
        require_cash(&env, &config, repayment);
        repay(&env, &config, repayment);
        DebtRepaid { amount: repayment }.publish(&env);
        repayment
    }

    /// Burns cash for delivery on another chain.
    pub fn pay_out(env: Env, payout: Payout) {
        let config = authorize_owner(&env);
        pay_out(&env, &config, &payout, 0, 0);
    }

    /// Borrows and burns in one invocation, so a failed payment leaves no debt behind.
    pub fn borrow_and_pay_out(env: Env, borrow: i128, payout: Payout) {
        let config = authorize_owner(&env);
        require_positive(&env, borrow);
        submit(&env, &config, blend::BORROW, &config.usdc, borrow);
        pay_out(&env, &config, &payout, borrow, 0);
    }

    /// Sells collateral for cash and returns the cash received, never less than `sale.min_out`.
    pub fn sell(env: Env, sale: Sale) -> i128 {
        let config = authorize_owner(&env);
        sell(&env, &config, &sale)
    }

    /// Sells, borrows the rest if `borrow` is above zero, and burns, all in one invocation.
    /// If any step fails nothing is sold, borrowed or sent.
    pub fn sell_and_pay_out(env: Env, sale: Sale, borrow: i128, payout: Payout) {
        let config = authorize_owner(&env);
        if borrow < 0 {
            panic_with_error!(&env, Error::InvalidAmount);
        }
        let sold = sell(&env, &config, &sale);
        if borrow > 0 {
            submit(&env, &config, blend::BORROW, &config.usdc, borrow);
        }
        pay_out(&env, &config, &payout, borrow, sold);
    }

    /// Sends cash, never the reserve, to the owner.
    pub fn withdraw_cash(env: Env, amount: i128) {
        let config = authorize_owner(&env);
        require_positive(&env, amount);
        require_cash(&env, &config, amount);
        release(&env, &config, amount);
        CashWithdrawn { amount }.publish(&env);
    }

    /// Turns part of the reserve back into spendable cash.
    pub fn release_reserve(env: Env, amount: i128) {
        authorize_owner(&env);
        require_positive(&env, amount);
        let held = reserve(&env);
        if amount > held {
            panic_with_error!(&env, Error::InsufficientReserve);
        }
        let reserve = held - amount;
        env.storage().instance().set(&DataKey::Reserve, &reserve);
        ReserveReleased { amount, reserve }.publish(&env);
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

    /// What allocations have repaid for an invoice so far.
    pub fn repaid(env: Env, invoice: BytesN<32>) -> i128 {
        repaid(&env, &invoice)
    }

    /// Applies the owner's rule to whatever an invoice has collected. Anyone may call it,
    /// and nothing they pass changes where money goes: the rule, the debt and the cap the
    /// invoice has left decide it. Calling it after each payment or after several gives the
    /// same total repayment for the invoice, because the cap counts what it repaid before.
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

        let received = sweep(&env, &invoice, &config.usdc);
        if received <= 0 {
            panic_with_error!(&env, Error::NothingToAllocate);
        }

        let repaid_before = repaid(&env, &invoice);
        let split = rule.split(received, debt(&env, &config), repaid_before);
        if split.repaid > 0 {
            repay(&env, &config, split.repaid);
            let key = DataKey::Repaid(invoice.clone());
            env.storage()
                .persistent()
                .set(&key, &(repaid_before + split.repaid));
            env.storage()
                .persistent()
                .extend_ttl(&key, TTL_THRESHOLD, TTL_EXTEND_TO);
        }
        env.storage()
            .instance()
            .set(&DataKey::Reserve, &(reserve(&env) + split.reserved));
        let kept = if split.released > 0 && !try_release(&env, &config, split.released) {
            split.released
        } else {
            0
        };

        Allocated {
            invoice,
            received,
            repaid: split.repaid,
            reserved: split.reserved,
            released: split.released,
            kept,
        }
        .publish(&env);
        split
    }

    /// Returns any asset held by an invoice address to the owner, bypassing the rule.
    pub fn recover(env: Env, invoice: BytesN<32>, asset: Address) -> i128 {
        let config = authorize_owner(&env);
        let amount = sweep(&env, &invoice, &asset);
        if amount > 0 {
            TokenClient::new(&env, &asset).transfer(
                &env.current_contract_address(),
                &config.owner,
                &amount,
            );
            Recovered {
                invoice,
                asset,
                amount,
            }
            .publish(&env);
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

fn repaid(env: &Env, invoice: &BytesN<32>) -> i128 {
    env.storage()
        .persistent()
        .get(&DataKey::Repaid(invoice.clone()))
        .unwrap_or(0)
}

fn collection(env: &Env, invoice: &BytesN<32>) -> Address {
    env.deployer()
        .with_current_contract(invoice.clone())
        .deployed_address()
}

/// Empties an invoice's collection into the vault and returns what the vault's own balance
/// gained, never the count the collection reports.
fn sweep(env: &Env, invoice: &BytesN<32>, asset: &Address) -> i128 {
    let vault = env.current_contract_address();
    let token = TokenClient::new(env, asset);
    let before = token.balance(&vault);
    CollectionClient::new(env, &collection(env, invoice)).sweep(asset);
    token.balance(&vault) - before
}

/// Extends this vault's instance only. The code entries are shared by every vault, so
/// owners are not charged for them: `scripts/extend-ttl.ts` extends them, and if one
/// lapses anyway the next call restores it and that caller pays the restore fee.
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

/// Pays the owner if they can receive it, as when they hold no USDC trustline, and says whether
/// it did. If not, the amount stays in the vault as cash so income is never stuck in a collection.
fn try_release(env: &Env, config: &Config, amount: i128) -> bool {
    TokenClient::new(env, &config.usdc)
        .try_transfer(&env.current_contract_address(), &config.owner, &amount)
        .is_ok()
}

fn sell(env: &Env, config: &Config, sale: &Sale) -> i128 {
    require_positive(env, sale.amount);
    if sale.asset == config.usdc || sale.min_out <= 0 {
        panic_with_error!(env, Error::InvalidSale);
    }
    let vault = env.current_contract_address();
    let asset = TokenClient::new(env, &sale.asset);

    let held = asset.balance(&vault);
    submit(
        env,
        config,
        blend::WITHDRAW_COLLATERAL,
        &sale.asset,
        sale.amount,
    );
    let freed = asset.balance(&vault) - held;

    let router = RouterClient::new(env, &config.router);
    let pair = router.router_pair_for(&sale.asset, &config.usdc);
    // This covers only the next call the vault makes. The release build may move a call whose
    // result is used later to just after it, so no call of any kind sits between it and the swap.
    env.authorize_as_current_contract(vec![
        env,
        InvokerContractAuthEntry::Contract(SubContractInvocation {
            context: ContractContext {
                contract: sale.asset.clone(),
                fn_name: symbol_short!("transfer"),
                args: (vault.clone(), pair, freed).into_val(env),
            },
            sub_invocations: vec![env],
        }),
    ]);
    let path = vec![env, sale.asset.clone(), config.usdc.clone()];
    let deadline = env.ledger().timestamp() + 1;
    let amounts =
        router.swap_exact_tokens_for_tokens(&freed, &sale.min_out, &path, &vault, &deadline);
    // The router's own count. A router that overstated it still couldn't make the vault overpay:
    // every payout is checked against the vault's real balance.
    let received = amounts.last().unwrap_or(0);
    if received < sale.min_out {
        panic_with_error!(env, Error::InvalidSale);
    }
    Sold {
        asset: sale.asset.clone(),
        amount: freed,
        received,
    }
    .publish(env);
    received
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

fn pay_out(env: &Env, config: &Config, payout: &Payout, borrowed: i128, sold: i128) {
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
        sold,
    }
    .publish(env);
}

#[cfg(test)]
mod test;
#[cfg(test)]
mod test_blend_v21;
#[cfg(test)]
mod test_testnet_code;
