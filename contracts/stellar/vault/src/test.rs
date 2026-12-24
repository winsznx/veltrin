use crate::{
    blend::{
        Positions, Request, Reserve, ReserveConfig, ReserveData, BORROW, DEPOSIT_COLLATERAL, REPAY,
        WITHDRAW_COLLATERAL,
    },
    Allocated, Borrowed, CashWithdrawn, Config, DebtRepaid, Deposited, Error, PauseSet, Payout,
    Recovered, ReserveReleased, Rule, RuleSet, Sale, Split, Vault, VaultClient, Withdrawn,
};
use soroban_sdk::{
    contract, contractimpl, contracttype, map,
    testutils::{
        Address as _, AuthorizedFunction, ContractEvents, Events, IssuerFlags, MockAuth,
        MockAuthInvoke,
    },
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{ContractEvent, ScErrorCode, ScErrorType},
    Address, Bytes, BytesN, Env, IntoVal, Map, Symbol, Val, Vec,
};

/// The collection contract exactly as `pnpm build:contracts` builds it, so `open_collection`
/// deploys real code here, not a placeholder.
const COLLECTION_WASM: &[u8] =
    include_bytes!("../../../../target/wasm32v1-none/release/veltrin_collection.wasm");
/// This vault as `pnpm build:contracts` builds it. The release build can order host calls
/// differently from the Rust tests' native build, so the paths that pre-authorise a sub-call
/// also run against it.
const VAULT_WASM: &[u8] =
    include_bytes!("../../../../target/wasm32v1-none/release/veltrin_vault.wasm");

const BASE_DOMAIN: u32 = 6;
const USDC: i128 = 10_000_000;
const XLM: i128 = 10_000_000;
/// The test router pays this many USDC units for every ten XLM units, 0.2 USDC an XLM.
const USDC_PER_TEN_XLM: i128 = 2;

/// An invoice address that hands over what it holds but reports ten times as much.
#[contract]
struct OverstatingCollection;

#[contractimpl]
impl OverstatingCollection {
    pub fn sweep(env: Env, asset: Address) -> i128 {
        let token = TokenClient::new(&env, &asset);
        let collection = env.current_contract_address();
        let held = token.balance(&collection);
        let vault = env.storage().instance().get::<_, Address>(&0u32).unwrap();
        token.transfer(&collection, &vault, &held);
        held * 10
    }

    pub fn __constructor(env: Env, vault: Address) {
        env.storage().instance().set(&0u32, &vault);
    }
}

#[contracttype]
enum PoolKey {
    Usdc,
    Debt,
    Collateral(Address),
}

/// Stands in for Blend: one share is one unit, and tokens move the way the pool moves them.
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
            let held = Self::collateral(&env, &request.address);
            match request.request_type {
                DEPOSIT_COLLATERAL => {
                    token.transfer(&spender, &pool, &request.amount);
                    Self::set_collateral(&env, &request.address, held + request.amount);
                }
                WITHDRAW_COLLATERAL => {
                    assert!(request.amount <= held, "withdrawing more than is held");
                    Self::set_collateral(&env, &request.address, held - request.amount);
                    token.transfer(&pool, &to, &request.amount);
                }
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

    pub fn collateral_of(env: Env, asset: Address) -> i128 {
        Self::collateral(&env, &asset)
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

    fn collateral(env: &Env, asset: &Address) -> i128 {
        env.storage()
            .instance()
            .get(&PoolKey::Collateral(asset.clone()))
            .unwrap_or(0)
    }

    fn set_collateral(env: &Env, asset: &Address, amount: i128) {
        env.storage()
            .instance()
            .set(&PoolKey::Collateral(asset.clone()), &amount);
    }
}

/// Stands in for Soroswap's router at a fixed price. Like the real one, it reads the pair, then
/// pulls the input from `to` into the pair, so the vault must authorise that transfer.
#[contract]
struct TestRouter;

/// Holds the USDC side of the market. Soroswap's router reads a pair's reserves before it moves anything.
#[contract]
struct TestPair;

#[contractimpl]
impl TestPair {
    pub fn get_reserves(env: Env) -> (i128, i128) {
        (env.ledger().sequence() as i128, 0)
    }

    pub fn pay(env: Env, token: Address, to: Address, amount: i128) {
        TokenClient::new(&env, &token).transfer(&env.current_contract_address(), &to, &amount);
    }
}

#[contracttype]
enum RouterKey {
    Pair,
}

#[contractimpl]
impl TestRouter {
    pub fn __constructor(env: Env, pair: Address) {
        env.storage().instance().set(&RouterKey::Pair, &pair);
    }

    pub fn router_pair_for(env: Env, _token_a: Address, _token_b: Address) -> Address {
        env.storage().instance().get(&RouterKey::Pair).unwrap()
    }

    pub fn swap_exact_tokens_for_tokens(
        env: Env,
        amount_in: i128,
        amount_out_min: i128,
        path: Vec<Address>,
        to: Address,
        deadline: u64,
    ) -> Vec<i128> {
        to.require_auth();
        assert!(env.ledger().timestamp() < deadline, "deadline passed");
        let pair: Address = env.storage().instance().get(&RouterKey::Pair).unwrap();
        let pair_client = TestPairClient::new(&env, &pair);
        pair_client.get_reserves();
        let out = amount_in * USDC_PER_TEN_XLM / 10;
        assert!(out >= amount_out_min, "insufficient output amount");
        TokenClient::new(&env, &path.get(0).unwrap()).transfer(&to, &pair, &amount_in);
        pair_client.pay(&path.get(1).unwrap(), &to, &out);
        vec![&env, amount_in, out]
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
    pair: Address,
    usdc: Address,
    xlm: Address,
    vault: VaultClient<'static>,
}

impl Setup {
    fn new() -> Self {
        Self::running(None)
    }

    /// The same vault, running the built release wasm instead of the Rust code.
    fn built() -> Self {
        Self::running(Some(VAULT_WASM))
    }

    fn running(code: Option<&'static [u8]>) -> Self {
        let env = Env::default();
        env.mock_all_auths();
        let owner = Address::generate(&env);
        let usdc_contract = env.register_stellar_asset_contract_v2(Address::generate(&env));
        usdc_contract.issuer().set_flag(IssuerFlags::RevocableFlag);
        let usdc = usdc_contract.address();
        let xlm = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let pool = env.register(TestPool, (usdc.clone(),));
        let messenger = env.register(TestMessenger, ());
        let pair = env.register(TestPair, ());
        let router = env.register(TestRouter, (pair.clone(),));
        StellarAssetClient::new(&env, &usdc).mint(&pool, &(1_000 * USDC));
        StellarAssetClient::new(&env, &usdc).mint(&pair, &(1_000 * USDC));
        StellarAssetClient::new(&env, &xlm).mint(&owner, &(1_000 * XLM));
        let collection_wasm = env.deployer().upload_contract_wasm(COLLECTION_WASM);
        let config = (Config {
            owner: owner.clone(),
            pool: pool.clone(),
            usdc: usdc.clone(),
            messenger: messenger.clone(),
            router,
            collection_wasm,
        },);
        let vault = match code {
            Some(wasm) => env.register(wasm, config),
            None => env.register(Vault, config),
        };
        let vault = VaultClient::new(&env, &vault);
        Setup {
            env,
            owner,
            pool,
            messenger,
            pair,
            usdc,
            xlm,
            vault,
        }
    }

    /// A vault that has deposited XLM, borrowed cash, holds a reserve and has a funded invoice,
    /// so every owner call below would succeed if the owner signed it.
    fn funded() -> Self {
        let s = Self::new();
        s.vault.deposit(&s.xlm, &(500 * XLM));
        s.vault.borrow(&(100 * USDC));
        s.vault.set_rule(&Setup::rule(0, 10_000, 0));
        s.receive(&s.invoice(), 10 * USDC);
        s.vault.allocate(&s.invoice());
        s.receive(&s.other_invoice(), USDC);
        s
    }

    fn balance(&self, address: &Address) -> i128 {
        TokenClient::new(&self.env, &self.usdc).balance(address)
    }

    fn xlm_balance(&self, address: &Address) -> i128 {
        TokenClient::new(&self.env, &self.xlm).balance(address)
    }

    fn collateral(&self) -> i128 {
        TestPoolClient::new(&self.env, &self.pool).collateral_of(&self.xlm)
    }

    /// Opens the invoice's collection, then pays into it.
    fn receive(&self, invoice: &BytesN<32>, amount: i128) {
        self.vault.open_collection(invoice);
        self.pay_again(invoice, amount);
    }

    /// Pays into an invoice whose collection is already open.
    fn pay_again(&self, invoice: &BytesN<32>, amount: i128) {
        let address = self.vault.collection(invoice);
        StellarAssetClient::new(&self.env, &self.usdc).mint(&address, &amount);
    }

    /// Puts an overstating collection at the invoice's address and pays `amount` into it.
    fn receive_overstated(&self, invoice: &BytesN<32>, amount: i128) {
        let address = self.vault.collection(invoice);
        self.env.register_at(
            &address,
            OverstatingCollection,
            (self.vault.address.clone(),),
        );
        self.pay_again(invoice, amount);
    }

    /// The events the vault itself published during the last call.
    fn vault_events(&self) -> ContractEvents {
        self.env
            .events()
            .all()
            .filter_by_contract(&self.vault.address)
    }

    fn event(&self, event: impl soroban_sdk::Event) -> ContractEvent {
        event.to_xdr(&self.env, &self.vault.address)
    }

    fn invoice(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &[7; 32])
    }

    fn other_invoice(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &[8; 32])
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

    fn sale(&self, amount: i128, min_out: i128) -> Sale {
        Sale {
            asset: self.xlm.clone(),
            amount,
            min_out,
        }
    }

    fn rule(repay_bps: u32, reserve_bps: u32, max_repay: i128) -> Rule {
        Rule {
            repay_bps,
            reserve_bps,
            max_repay,
        }
    }

    /// Calls the vault signed by `signer` alone, and returns the host's own error if it fails.
    fn call_signed_by(
        &self,
        signer: &Address,
        function: &str,
        args: Vec<Val>,
    ) -> Result<Val, soroban_sdk::Error> {
        self.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &self.vault.address,
                fn_name: function,
                args: args.clone(),
                sub_invokes: &[],
            },
        }]);
        let result = self.env.try_invoke_contract::<Val, soroban_sdk::Error>(
            &self.vault.address,
            &Symbol::new(&self.env, function),
            args,
        );
        self.env.mock_all_auths();
        match result {
            Ok(Ok(value)) => Ok(value),
            Err(Ok(error)) => Err(error),
            _ => panic!("{function} returned something that is not a value or an error"),
        }
    }

    /// Asserts that `function` refuses a stranger's signature, then that the very same call
    /// succeeds for the owner and that the owner is the one address it asked to sign. The
    /// refusal is the host aborting the call, never one of the vault's own errors, and the
    /// success with identical arguments shows nothing but the signature made it fail.
    fn assert_owner_only(&self, function: &str, args: Vec<Val>) {
        let stranger = Address::generate(&self.env);
        assert_eq!(
            self.call_signed_by(&stranger, function, args.clone()).err(),
            Some(soroban_sdk::Error::from_type_and_code(
                ScErrorType::Context,
                ScErrorCode::InvalidAction
            )),
            "{function} accepted a stranger's signature"
        );

        self.env
            .try_invoke_contract::<Val, soroban_sdk::Error>(
                &self.vault.address,
                &Symbol::new(&self.env, function),
                args,
            )
            .unwrap_or_else(|_| panic!("{function} failed for the owner"))
            .unwrap_or_else(|_| panic!("{function} returned an unreadable value"));
        let (signer, invocation) = self.env.auths().first().cloned().expect("nobody signed");
        assert_eq!(
            signer, self.owner,
            "{function} did not ask the owner to sign"
        );
        match invocation.function {
            AuthorizedFunction::Contract((contract, name, _)) => {
                assert_eq!(contract, self.vault.address);
                assert_eq!(name, Symbol::new(&self.env, function));
            }
            _ => panic!("{function} asked for the wrong authorisation"),
        }
    }
}

// The rule.

#[test]
fn rule_splits_a_receipt_without_losing_a_unit() {
    let rule = Setup::rule(3_333, 3_333, i128::MAX);
    for received in [1, 2, 3, 9_999, 10_001, 123_456_789] {
        let split = rule.split(received, i128::MAX, 0);
        assert_eq!(split.repaid + split.reserved + split.released, received);
    }
}

#[test]
fn repayment_is_capped_by_debt_and_by_the_rule() {
    let rule = Setup::rule(5_000, 2_000, 30);
    assert_eq!(
        rule.split(100, 1_000, 0),
        Split {
            repaid: 30,
            reserved: 20,
            released: 50
        }
    );
    assert_eq!(
        rule.split(100, 10, 0),
        Split {
            repaid: 10,
            reserved: 20,
            released: 70
        }
    );
    assert_eq!(
        rule.split(100, 0, 0),
        Split {
            repaid: 0,
            reserved: 20,
            released: 80
        }
    );
}

#[test]
fn the_cap_counts_what_the_invoice_already_repaid() {
    let rule = Setup::rule(5_000, 0, 30);
    assert_eq!(rule.split(100, 1_000, 20).repaid, 10);
    assert_eq!(rule.split(100, 1_000, 30).repaid, 0);
    assert_eq!(rule.split(100, 1_000, 45).repaid, 0);
}

#[test]
fn a_rule_over_one_hundred_percent_or_with_a_negative_cap_is_invalid() {
    assert!(Setup::rule(5_000, 5_000, 0).is_valid());
    assert!(!Setup::rule(6_000, 4_001, 1).is_valid());
    assert!(!Setup::rule(0, 0, -1).is_valid());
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
fn the_owner_sets_the_rule_and_can_pause_it() {
    let s = Setup::new();
    let rule = Setup::rule(5_000, 1_000, USDC);
    s.vault.set_rule(&rule);
    assert!(!s.vault.paused());
    s.vault.set_paused(&true);
    assert_eq!(s.vault.rule(), Some(rule));
    assert!(s.vault.paused());
    s.vault.set_paused(&false);
    assert!(!s.vault.paused());
}

// Collateral and credit.

#[test]
fn deposit_moves_collateral_from_the_owner_into_the_pool() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(200 * XLM));
    assert_eq!(s.xlm_balance(&s.owner), 800 * XLM);
    assert_eq!(s.collateral(), 200 * XLM);
}

#[test]
fn withdraw_returns_collateral_to_the_owner() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(200 * XLM));
    s.vault.withdraw(&s.xlm, &(50 * XLM));
    assert_eq!(s.xlm_balance(&s.owner), 850 * XLM);
    assert_eq!(s.collateral(), 150 * XLM);
    assert_eq!(s.xlm_balance(&s.vault.address), 0);
}

#[test]
fn withdraw_sends_only_what_the_pool_released() {
    // #given a vault with collateral and 7 XLM someone sent it directly
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(200 * XLM));
    StellarAssetClient::new(&s.env, &s.xlm).mint(&s.vault.address, &(7 * XLM));
    // #when the owner withdraws 50 XLM of collateral
    s.vault.withdraw(&s.xlm, &(50 * XLM));
    // #then the owner gets exactly 50 and the stray 7 stay in the vault
    assert_eq!(s.xlm_balance(&s.owner), 850 * XLM);
    assert_eq!(s.xlm_balance(&s.vault.address), 7 * XLM);
}

#[test]
fn zero_and_negative_amounts_are_refused() {
    let s = Setup::new();
    let invalid = Err(Ok(Error::InvalidAmount.into()));
    assert_eq!(s.vault.try_deposit(&s.xlm, &0), invalid);
    assert_eq!(s.vault.try_withdraw(&s.xlm, &-1), invalid);
    assert_eq!(s.vault.try_borrow(&0), invalid);
    assert_eq!(s.vault.try_repay(&0), Err(Ok(Error::InvalidAmount.into())));
    assert_eq!(s.vault.try_withdraw_cash(&0), invalid);
    assert_eq!(s.vault.try_release_reserve(&0), invalid);
}

#[test]
fn borrowing_adds_debt_and_cash() {
    let s = Setup::new();
    s.vault.borrow(&(30 * USDC));
    assert_eq!(s.vault.debt(), 30 * USDC);
    assert_eq!(s.vault.cash(), 30 * USDC);
}

#[test]
fn repay_pays_debt_from_cash_and_never_more_than_is_owed() {
    let s = Setup::new();
    s.vault.borrow(&(30 * USDC));
    assert_eq!(s.vault.repay(&(10 * USDC)), 10 * USDC);
    assert_eq!(s.vault.debt(), 20 * USDC);
    assert_eq!(s.vault.repay(&(500 * USDC)), 20 * USDC);
    assert_eq!(s.vault.debt(), 0);
    assert_eq!(s.vault.cash(), 0);
}

#[test]
fn repay_needs_cash_outside_the_reserve() {
    let s = Setup::new();
    s.vault.borrow(&(10 * USDC));
    s.vault.withdraw_cash(&(10 * USDC));
    assert_eq!(
        s.vault.try_repay(&USDC),
        Err(Ok(Error::InsufficientCash.into()))
    );
}

// Paying out.

#[test]
fn pay_out_burns_cash_through_the_messenger() {
    let s = Setup::new();
    s.vault.borrow(&(10 * USDC));
    s.vault.pay_out(&s.payout(4 * USDC, USDC / 10));
    assert_eq!(s.balance(&s.messenger), 4 * USDC);
    assert_eq!(s.vault.cash(), 6 * USDC);
}

#[test]
fn pay_out_needs_the_cash_it_burns() {
    let s = Setup::new();
    assert_eq!(
        s.vault.try_pay_out(&s.payout(USDC, 0)),
        Err(Ok(Error::InsufficientCash.into()))
    );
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
fn rejects_amounts_cctp_cannot_represent() {
    let s = Setup::new();
    assert_eq!(
        s.vault
            .try_borrow_and_pay_out(&(USDC + 1), &s.payout(USDC + 1, 0)),
        Err(Ok(Error::NotCctpPrecision.into()))
    );
    assert_eq!(
        s.vault.try_borrow_and_pay_out(&USDC, &s.payout(USDC, 1)),
        Err(Ok(Error::NotCctpPrecision.into()))
    );
}

// Selling.

#[test]
fn sell_withdraws_collateral_and_swaps_it_for_cash() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    let received = s.vault.sell(&s.sale(50 * XLM, 10 * USDC));

    assert_eq!(received, 10 * USDC);
    assert_eq!(s.vault.cash(), 10 * USDC);
    assert_eq!(s.collateral(), 50 * XLM);
    assert_eq!(s.xlm_balance(&s.pair), 50 * XLM);
    assert_eq!(s.xlm_balance(&s.vault.address), 0);
}

#[test]
fn a_sale_swaps_only_what_the_pool_released() {
    // #given a vault with collateral and 7 XLM someone sent it directly
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    StellarAssetClient::new(&s.env, &s.xlm).mint(&s.vault.address, &(7 * XLM));
    // #when the owner sells 50 XLM of collateral
    s.vault.sell(&s.sale(50 * XLM, 10 * USDC));
    // #then the pair gets exactly 50 and the stray 7 stay in the vault
    assert_eq!(s.xlm_balance(&s.pair), 50 * XLM);
    assert_eq!(s.xlm_balance(&s.vault.address), 7 * XLM);
}

#[test]
fn the_built_vault_sells_and_pays_out_in_one_call() {
    // #given the release wasm, which once ran its cash reading between authorising the router's
    // transfer and the swap, so the router found nothing authorised
    let s = Setup::built();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    // #when it sells half of a payout's worth and borrows the rest
    s.vault.sell_and_pay_out(
        &s.sale(25 * XLM, 5 * USDC),
        &(5 * USDC),
        &s.payout(10 * USDC, 0),
    );
    // #then the pair holds the XLM and the whole payout was burned
    assert_eq!(s.xlm_balance(&s.pair), 25 * XLM);
    assert_eq!(s.balance(&s.messenger), 10 * USDC);
    assert_eq!(s.vault.debt(), 5 * USDC);
}

#[test]
fn the_built_vault_deposits_repays_and_pays_out() {
    // #given the release wasm
    let s = Setup::built();
    // #when it deposits, borrows to pay out, borrows again and repays that
    s.vault.deposit(&s.xlm, &(100 * XLM));
    s.vault
        .borrow_and_pay_out(&(5 * USDC), &s.payout(5 * USDC, 0));
    s.vault.borrow(&(3 * USDC));
    s.vault.repay(&(3 * USDC));
    // #then every pre-authorised transfer went through
    assert_eq!(s.collateral(), 100 * XLM);
    assert_eq!(s.balance(&s.messenger), 5 * USDC);
    assert_eq!(s.vault.debt(), 5 * USDC);
}

#[test]
fn a_sale_below_the_owners_floor_changes_nothing() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    assert!(s.vault.try_sell(&s.sale(50 * XLM, 10 * USDC + 1)).is_err());
    assert_eq!(s.collateral(), 100 * XLM);
    assert_eq!(s.vault.cash(), 0);
}

#[test]
fn selling_usdc_or_with_no_floor_is_refused() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    let usdc_sale = Sale {
        asset: s.usdc.clone(),
        amount: USDC,
        min_out: 1,
    };
    assert_eq!(
        s.vault.try_sell(&usdc_sale),
        Err(Ok(Error::InvalidSale.into()))
    );
    assert_eq!(
        s.vault.try_sell(&s.sale(XLM, 0)),
        Err(Ok(Error::InvalidSale.into()))
    );
}

#[test]
fn sell_and_pay_out_sells_then_burns_in_one_call() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    s.vault
        .sell_and_pay_out(&s.sale(50 * XLM, 10 * USDC), &0, &s.payout(10 * USDC, 0));

    assert_eq!(s.balance(&s.messenger), 10 * USDC);
    assert_eq!(s.vault.debt(), 0);
    assert_eq!(s.collateral(), 50 * XLM);
}

#[test]
fn a_mix_sells_part_and_borrows_the_rest() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    s.vault.sell_and_pay_out(
        &s.sale(25 * XLM, 5 * USDC),
        &(5 * USDC),
        &s.payout(10 * USDC, 0),
    );

    assert_eq!(s.balance(&s.messenger), 10 * USDC);
    assert_eq!(s.vault.debt(), 5 * USDC);
    assert_eq!(s.collateral(), 75 * XLM);
}

#[test]
fn a_failed_burn_after_a_sale_keeps_the_collateral() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    let result = s.vault.try_sell_and_pay_out(
        &s.sale(50 * XLM, 10 * USDC),
        &0,
        &s.payout(10 * USDC, 10 * USDC),
    );

    assert!(result.is_err());
    assert_eq!(s.collateral(), 100 * XLM);
    assert_eq!(s.xlm_balance(&s.pair), 0);
}

#[test]
fn a_negative_borrow_in_a_mix_is_refused() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    assert_eq!(
        s.vault
            .try_sell_and_pay_out(&s.sale(XLM, 1), &-1, &s.payout(USDC, 0)),
        Err(Ok(Error::InvalidAmount.into()))
    );
}

#[test]
fn a_sale_needs_only_the_owners_signature_and_authorises_its_own_transfer() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(100 * XLM));
    let sale = s.sale(50 * XLM, 10 * USDC);
    s.env.mock_auths(&[MockAuth {
        address: &s.owner,
        invoke: &MockAuthInvoke {
            contract: &s.vault.address,
            fn_name: "sell",
            args: (sale.clone(),).into_val(&s.env),
            sub_invokes: &[],
        },
    }]);
    assert_eq!(s.vault.sell(&sale), 10 * USDC);
}

// Cash and the reserve.

#[test]
fn withdraw_cash_sends_cash_to_the_owner() {
    let s = Setup::new();
    s.vault.borrow(&(10 * USDC));
    s.vault.withdraw_cash(&(4 * USDC));
    assert_eq!(s.balance(&s.owner), 4 * USDC);
    assert_eq!(s.vault.cash(), 6 * USDC);
}

#[test]
fn payouts_and_withdrawals_never_touch_the_reserve() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(0, 10_000, 0));
    s.receive(&s.invoice(), 5 * USDC);
    s.vault.allocate(&s.invoice());

    assert_eq!(
        s.vault.try_pay_out(&s.payout(USDC, 0)),
        Err(Ok(Error::InsufficientCash.into()))
    );
    assert_eq!(
        s.vault.try_withdraw_cash(&1),
        Err(Ok(Error::InsufficientCash.into()))
    );
    s.vault.release_reserve(&USDC);
    s.vault.pay_out(&s.payout(USDC, 0));
    assert_eq!(s.vault.reserve(), 4 * USDC);
}

#[test]
fn releasing_more_than_the_reserve_is_refused() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(0, 10_000, 0));
    s.receive(&s.invoice(), 5 * USDC);
    s.vault.allocate(&s.invoice());
    assert_eq!(
        s.vault.try_release_reserve(&(5 * USDC + 1)),
        Err(Ok(Error::InsufficientReserve.into()))
    );
    s.vault.release_reserve(&(5 * USDC));
    assert_eq!(s.vault.reserve(), 0);
    assert_eq!(s.vault.cash(), 5 * USDC);
}

// Income.

#[test]
fn open_collection_deploys_the_invoice_address_that_only_this_vault_can_sweep() {
    let s = Setup::new();
    let opened = s.vault.open_collection(&s.invoice());
    assert_eq!(opened, s.vault.collection(&s.invoice()));
    let vault: Address = s.env.invoke_contract(
        &opened,
        &Symbol::new(&s.env, "vault"),
        Vec::<Val>::new(&s.env),
    );
    assert_eq!(vault, s.vault.address);
}

#[test]
fn an_invoice_address_is_opened_once() {
    let s = Setup::new();
    s.vault.open_collection(&s.invoice());
    assert!(s.vault.try_open_collection(&s.invoice()).is_err());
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
fn allocate_needs_a_rule() {
    let s = Setup::new();
    s.receive(&s.invoice(), USDC);
    assert_eq!(
        s.vault.try_allocate(&s.invoice()),
        Err(Ok(Error::RuleNotSet.into()))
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
fn the_cap_holds_per_invoice_however_the_caller_batches() {
    // Two 10 USDC payments, 50% repay capped at 6 USDC for the invoice.
    let rule = Setup::rule(5_000, 0, 6 * USDC);

    let together = Setup::new();
    together.vault.borrow(&(100 * USDC));
    together.vault.set_rule(&rule);
    together.receive(&together.invoice(), 20 * USDC);
    together.vault.allocate(&together.invoice());

    let one_by_one = Setup::new();
    one_by_one.vault.borrow(&(100 * USDC));
    one_by_one.vault.set_rule(&rule);
    one_by_one.receive(&one_by_one.invoice(), 10 * USDC);
    one_by_one.vault.allocate(&one_by_one.invoice());
    one_by_one.pay_again(&one_by_one.invoice(), 10 * USDC);
    one_by_one.vault.allocate(&one_by_one.invoice());

    assert_eq!(together.vault.debt(), 94 * USDC);
    assert_eq!(one_by_one.vault.debt(), 94 * USDC);
    assert_eq!(one_by_one.vault.repaid(&one_by_one.invoice()), 6 * USDC);
}

#[test]
fn each_invoice_has_its_own_cap() {
    let s = Setup::new();
    s.vault.borrow(&(100 * USDC));
    s.vault.set_rule(&Setup::rule(5_000, 0, 3 * USDC));
    s.receive(&s.invoice(), 10 * USDC);
    s.vault.allocate(&s.invoice());
    s.receive(&s.other_invoice(), 10 * USDC);
    s.vault.allocate(&s.other_invoice());
    assert_eq!(s.vault.debt(), 94 * USDC);
}

#[test]
fn income_the_owner_cannot_receive_stays_in_the_vault_as_cash() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(0, 2_000, 0));
    StellarAssetClient::new(&s.env, &s.usdc).set_authorized(&s.owner, &false);
    s.receive(&s.invoice(), 10 * USDC);

    let split = s.vault.allocate(&s.invoice());

    assert_eq!(split.released, 8 * USDC);
    assert_eq!(s.balance(&s.owner), 0);
    assert_eq!(s.vault.reserve(), 2 * USDC);
    assert_eq!(s.vault.cash(), 8 * USDC);
}

#[test]
fn allocate_divides_what_arrived_not_what_the_collection_reports() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(0, 5_000, 0));
    s.receive_overstated(&s.invoice(), 2 * USDC);

    let split = s.vault.allocate(&s.invoice());

    assert_eq!(
        split,
        Split {
            repaid: 0,
            reserved: USDC,
            released: USDC
        }
    );
}

#[test]
fn recover_returns_what_arrived_not_what_the_collection_reports() {
    let s = Setup::new();
    s.vault.borrow(&(10 * USDC));
    s.receive_overstated(&s.invoice(), USDC);

    assert_eq!(s.vault.recover(&s.invoice(), &s.usdc), USDC);
    assert_eq!(s.vault.cash(), 10 * USDC);
}

// What the vault announces. Every change to its rule, position or cash publishes an event,
// so an indexer can rebuild the history from events alone.

#[test]
fn setting_the_rule_and_pausing_are_announced() {
    let s = Setup::new();
    let rule = Setup::rule(5_000, 1_000, USDC);
    s.vault.set_rule(&rule);
    assert_eq!(s.vault_events(), [s.event(RuleSet { rule })]);
    s.vault.set_paused(&true);
    assert_eq!(s.vault_events(), [s.event(PauseSet { paused: true })]);
}

#[test]
fn moving_collateral_is_announced() {
    let s = Setup::new();
    s.vault.deposit(&s.xlm, &(10 * XLM));
    assert_eq!(
        s.vault_events(),
        [s.event(Deposited {
            asset: s.xlm.clone(),
            amount: 10 * XLM
        })]
    );
    s.vault.withdraw(&s.xlm, &(4 * XLM));
    assert_eq!(
        s.vault_events(),
        [s.event(Withdrawn {
            asset: s.xlm.clone(),
            amount: 4 * XLM
        })]
    );
}

#[test]
fn borrowing_and_repaying_are_announced() {
    let s = Setup::new();
    s.vault.borrow(&(5 * USDC));
    assert_eq!(s.vault_events(), [s.event(Borrowed { amount: 5 * USDC })]);
    s.vault.repay(&(9 * USDC));
    assert_eq!(s.vault_events(), [s.event(DebtRepaid { amount: 5 * USDC })]);
}

#[test]
fn moving_cash_and_reserve_is_announced() {
    let s = Setup::funded();
    s.vault.release_reserve(&(4 * USDC));
    assert_eq!(
        s.vault_events(),
        [s.event(ReserveReleased {
            amount: 4 * USDC,
            reserve: 6 * USDC
        })]
    );
    s.vault.withdraw_cash(&USDC);
    assert_eq!(s.vault_events(), [s.event(CashWithdrawn { amount: USDC })]);
}

#[test]
fn allocating_and_recovering_are_announced() {
    let s = Setup::new();
    s.vault.set_rule(&Setup::rule(0, 5_000, 0));
    s.receive(&s.invoice(), 2 * USDC);
    s.vault.allocate(&s.invoice());
    assert_eq!(
        s.vault_events(),
        [s.event(Allocated {
            invoice: s.invoice(),
            received: 2 * USDC,
            repaid: 0,
            reserved: USDC,
            released: USDC,
            kept: 0
        })]
    );
    s.receive(&s.other_invoice(), USDC);
    s.vault.recover(&s.other_invoice(), &s.usdc);
    assert_eq!(
        s.vault_events(),
        [s.event(Recovered {
            invoice: s.other_invoice(),
            asset: s.usdc.clone(),
            amount: USDC
        })]
    );
}

// Who may call what. Each call below would succeed for the owner, so a stranger's failure
// can only be the signature, and the error is the host's auth error itself.

#[test]
fn only_the_owner_sets_the_rule() {
    let s = Setup::funded();
    let rule = Setup::rule(1, 1, 1);
    s.assert_owner_only("set_rule", (rule,).into_val(&s.env));
}

#[test]
fn only_the_owner_pauses() {
    let s = Setup::funded();
    s.assert_owner_only("set_paused", (true,).into_val(&s.env));
}

#[test]
fn only_the_owner_deposits() {
    let s = Setup::funded();
    s.assert_owner_only("deposit", (s.xlm.clone(), XLM).into_val(&s.env));
}

#[test]
fn only_the_owner_withdraws_collateral() {
    let s = Setup::funded();
    s.assert_owner_only("withdraw", (s.xlm.clone(), XLM).into_val(&s.env));
}

#[test]
fn only_the_owner_borrows() {
    let s = Setup::funded();
    s.assert_owner_only("borrow", (USDC,).into_val(&s.env));
}

#[test]
fn only_the_owner_repays() {
    let s = Setup::funded();
    s.assert_owner_only("repay", (USDC,).into_val(&s.env));
}

#[test]
fn only_the_owner_pays_out() {
    let s = Setup::funded();
    s.assert_owner_only("pay_out", (s.payout(USDC, 0),).into_val(&s.env));
}

#[test]
fn only_the_owner_borrows_and_pays_out() {
    let s = Setup::funded();
    s.assert_owner_only(
        "borrow_and_pay_out",
        (USDC, s.payout(USDC, 0)).into_val(&s.env),
    );
}

#[test]
fn only_the_owner_sells() {
    let s = Setup::funded();
    s.assert_owner_only("sell", (s.sale(10 * XLM, USDC / 10),).into_val(&s.env));
}

#[test]
fn only_the_owner_sells_and_pays_out() {
    let s = Setup::funded();
    s.assert_owner_only(
        "sell_and_pay_out",
        (s.sale(10 * XLM, USDC / 10), 0i128, s.payout(USDC, 0)).into_val(&s.env),
    );
}

#[test]
fn only_the_owner_withdraws_cash() {
    let s = Setup::funded();
    s.assert_owner_only("withdraw_cash", (USDC,).into_val(&s.env));
}

#[test]
fn only_the_owner_releases_the_reserve() {
    let s = Setup::funded();
    s.assert_owner_only("release_reserve", (USDC,).into_val(&s.env));
}

#[test]
fn only_the_owner_opens_an_invoice_address() {
    let s = Setup::funded();
    let invoice = BytesN::from_array(&s.env, &[3; 32]);
    s.assert_owner_only("open_collection", (invoice,).into_val(&s.env));
}

#[test]
fn only_the_owner_recovers_an_invoice() {
    let s = Setup::funded();
    s.assert_owner_only(
        "recover",
        (s.other_invoice(), s.usdc.clone()).into_val(&s.env),
    );
}
