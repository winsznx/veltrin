use crate::{
    blend::{
        Positions, Request, Reserve, ReserveConfig, ReserveData, BORROW, DEPOSIT_COLLATERAL, REPAY,
    },
    Config, Error, Payout, Rule, Split, Vault, VaultClient,
};
use soroban_sdk::{
    contract, contractimpl, contracttype, map,
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    Address, Bytes, BytesN, Env, Map, Vec,
};
use veltrin_collection::Collection;

const BASE_DOMAIN: u32 = 6;
const USDC: i128 = 10_000_000;

#[contracttype]
enum PoolKey {
    Usdc,
    Debt,
}

/// Stands in for Blend: one share is one unit, and cash moves the way the pool moves it.
#[contract]
struct TestPool;

#[contractimpl]
impl TestPool {
    pub fn __constructor(env: Env, usdc: Address) {
        env.storage().instance().set(&PoolKey::Usdc, &usdc);
    }

    pub fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        spender.require_auth();
        let pool = env.current_contract_address();
        for request in requests.iter() {
            let token = TokenClient::new(&env, &request.address);
            let owed = Self::owed(&env);
            match request.request_type {
                DEPOSIT_COLLATERAL => token.transfer(&spender, &pool, &request.amount),
                BORROW => {
                    Self::set_owed(&env, owed + request.amount);
                    token.transfer(&pool, &to, &request.amount);
                }
                REPAY => {
                    Self::set_owed(&env, owed - request.amount);
                    token.transfer(&spender, &pool, &request.amount);
                }
                _ => panic!("unexpected request"),
            }
        }
        Self::get_positions(env, from)
    }

    pub fn get_positions(env: Env, _address: Address) -> Positions {
        Positions {
            liabilities: map![&env, (1, Self::owed(&env))],
            collateral: Map::new(&env),
            supply: Map::new(&env),
        }
    }

    pub fn get_reserve(env: Env, asset: Address) -> Reserve {
        let _ = &env;
        Reserve {
            asset,
            config: ReserveConfig {
                index: 1,
                decimals: 7,
                c_factor: 0,
                l_factor: 0,
                util: 0,
                max_util: 0,
                r_base: 0,
                r_one: 0,
                r_two: 0,
                r_three: 0,
                reactivity: 0,
                supply_cap: 0,
                enabled: true,
            },
            data: ReserveData {
                d_rate: 1_000_000_000_000,
                b_rate: 1_000_000_000_000,
                ir_mod: 0,
                b_supply: 0,
                d_supply: 0,
                backstop_credit: 0,
                last_time: 0,
            },
            scalar: USDC,
        }
    }
}

impl TestPool {
    fn owed(env: &Env) -> i128 {
        env.storage().instance().get(&PoolKey::Debt).unwrap_or(0)
    }

    fn set_owed(env: &Env, amount: i128) {
        env.storage().instance().set(&PoolKey::Debt, &amount);
    }
}

#[contract]
struct TestMessenger;

#[contractimpl]
impl TestMessenger {
    pub fn deposit_for_burn_with_hook(
        env: Env,
        caller: Address,
        amount: i128,
        _destination_domain: u32,
        _mint_recipient: BytesN<32>,
        burn_token: Address,
        _destination_caller: BytesN<32>,
        max_fee: i128,
        _min_finality_threshold: u32,
        _hook_data: Bytes,
    ) {
        caller.require_auth();
        assert!(max_fee < amount, "fee must be below the amount");
        let messenger = env.current_contract_address();
        TokenClient::new(&env, &burn_token).transfer_from(&messenger, &caller, &messenger, &amount);
    }
}

struct Setup {
    env: Env,
    owner: Address,
    pool: Address,
    messenger: Address,
    usdc: Address,
    vault: VaultClient<'static>,
}

impl Setup {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let usdc = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let pool = env.register(TestPool, (usdc.clone(),));
        let messenger = env.register(TestMessenger, ());
        StellarAssetClient::new(&env, &usdc).mint(&pool, &(1_000 * USDC));
        let vault = env.register(
            Vault,
            (Config {
                owner: owner.clone(),
                pool: pool.clone(),
                usdc: usdc.clone(),
                messenger: messenger.clone(),
                collection_wasm: BytesN::from_array(&env, &[0; 32]),
            },),
        );
        let vault = VaultClient::new(&env, &vault);
        Setup {
            env,
            owner,
            pool,
            messenger,
            usdc,
            vault,
        }
    }

    fn balance(&self, address: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(address)
    }

    /// Places a collection at the address the vault derives for the invoice, then funds it.
    fn receive(&self, invoice: &BytesN<32>, amount: i128) {
        let address = self.vault.collection(invoice);
        self.env
            .register_at(&address, Collection, (self.vault.address.clone(),));
        StellarAssetClient::new(&self.env, &self.usdc).mint(&address, &amount);
    }

    fn invoice(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &[7; 32])
    }

    fn payout(&self, amount: i128, max_fee: i128) -> Payout {
        Payout {
            amount,
            max_fee,
            domain: BASE_DOMAIN,
            recipient: BytesN::from_array(&self.env, &[9; 32]),
            forward: true,
        }
    }

    fn rule(repay_bps: u32, reserve_bps: u32, max_repay: i128) -> Rule {
        Rule {
            repay_bps,
            reserve_bps,
            max_repay,
        }
    }
}

#[test]
fn rule_splits_a_receipt_without_losing_a_unit() {
    let rule = Setup::rule(3_333, 3_333, i128::MAX);
    for received in [1, 2, 3, 9_999, 10_001, 123_456_789] {
        let split = rule.split(received, i128::MAX);
        assert_eq!(split.repaid + split.reserved + split.released, received);
    }
}

#[test]
fn repayment_is_capped_by_debt_and_by_the_rule() {
    let rule = Setup::rule(5_000, 2_000, 30);
    assert_eq!(
        rule.split(100, 1_000),
        Split {
            repaid: 30,
            reserved: 20,
            released: 50
        }
    );
    assert_eq!(
        rule.split(100, 10),
        Split {
            repaid: 10,
            reserved: 20,
            released: 70
        }
    );
    assert_eq!(
        rule.split(100, 0),
        Split {
            repaid: 0,
            reserved: 20,
            released: 80
        }
    );
}

#[test]
fn rejects_a_rule_over_one_hundred_percent() {
    let s = Setup::new();
    assert_eq!(
        s.vault.try_set_rule(&Setup::rule(6_000, 4_001, 1)),
        Err(Ok(Error::InvalidRule.into()))
    );
}

#[test]
fn allocate_repays_reserves_and_releases_for_any_caller() {
    let s = Setup::new();
    s.vault.borrow(&(50 * USDC));
    s.vault.set_rule(&Setup::rule(5_000, 2_000, 100 * USDC));
    s.receive(&s.invoice(), 20 * USDC);

    s.env.set_auths(&[]);
    let split = s.vault.allocate(&s.invoice());

    assert_eq!(
        split,
        Split {
            repaid: 10 * USDC,
            reserved: 4 * USDC,
            released: 6 * USDC
        }
    );
    assert_eq!(s.vault.debt(), 40 * USDC);
    assert_eq!(s.vault.reserve(), 4 * USDC);
    assert_eq!(s.vault.cash(), 50 * USDC);
    assert_eq!(s.balance(&s.owner), 6 * USDC);
}

#[test]
fn a_receipt_is_allocated_once() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(0, 0, 0));
    s.receive(&s.invoice(), USDC);
    s.vault.allocate(&s.invoice());

    assert_eq!(
        s.vault.try_allocate(&s.invoice()),
        Err(Ok(Error::NothingToAllocate.into()))
    );
}

#[test]
fn a_paused_rule_leaves_funds_for_the_owner_to_recover() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(5_000, 0, USDC));
    s.receive(&s.invoice(), USDC);
    s.vault.set_paused(&true);

    assert_eq!(
        s.vault.try_allocate(&s.invoice()),
        Err(Ok(Error::RulePaused.into()))
    );
    assert_eq!(s.vault.recover(&s.invoice(), &s.usdc), USDC);
    assert_eq!(s.balance(&s.owner), USDC);
}

#[test]
fn borrow_and_pay_out_moves_credit_to_the_messenger() {
    let s = Setup::new();
    s.vault
        .borrow_and_pay_out(&(20 * USDC), &s.payout(20 * USDC, USDC));

    assert_eq!(s.vault.debt(), 20 * USDC);
    assert_eq!(s.vault.cash(), 0);
    assert_eq!(s.balance(&s.messenger), 20 * USDC);
}

#[test]
fn a_failed_burn_leaves_no_debt() {
    let s = Setup::new();
    let result = s
        .vault
        .try_borrow_and_pay_out(&(20 * USDC), &s.payout(20 * USDC, 20 * USDC));

    assert!(result.is_err());
    assert_eq!(s.vault.debt(), 0);
    assert_eq!(s.balance(&s.pool), 1_000 * USDC);
}

#[test]
fn payouts_never_touch_the_reserve() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(0, 10_000, 0));
    s.receive(&s.invoice(), 5 * USDC);
    s.vault.allocate(&s.invoice());

    assert_eq!(
        s.vault.try_pay_out(&s.payout(USDC, 0)),
        Err(Ok(Error::InsufficientCash.into()))
    );
    s.vault.release_reserve(&USDC);
    s.vault.pay_out(&s.payout(USDC, 0));
    assert_eq!(s.vault.reserve(), 4 * USDC);
}

#[test]
fn rejects_amounts_cctp_cannot_represent() {
    let s = Setup::new();
    assert_eq!(
        s.vault
            .try_borrow_and_pay_out(&(USDC + 1), &s.payout(USDC + 1, 0)),
        Err(Ok(Error::NotCctpPrecision.into()))
    );
}

#[test]
fn every_money_path_except_allocate_needs_the_owner() {
    let s = Setup::new();
    s.vault.borrow(&USDC);
    s.env.set_auths(&[]);

    assert!(s.vault.try_set_rule(&Setup::rule(0, 0, 0)).is_err());
    assert!(s.vault.try_set_paused(&true).is_err());
    assert!(s.vault.try_deposit(&s.usdc, &1).is_err());
    assert!(s.vault.try_withdraw(&s.usdc, &1).is_err());
    assert!(s.vault.try_borrow(&1).is_err());
    assert!(s.vault.try_repay(&1).is_err());
    assert!(s.vault.try_pay_out(&s.payout(10, 0)).is_err());
    assert!(s
        .vault
        .try_borrow_and_pay_out(&10, &s.payout(10, 0))
        .is_err());
    assert!(s.vault.try_withdraw_cash(&1).is_err());
    assert!(s.vault.try_release_reserve(&1).is_err());
    assert!(s.vault.try_open_collection(&s.invoice()).is_err());
    assert!(s.vault.try_recover(&s.invoice(), &s.usdc).is_err());
}
