//! The vault on a pool set up the way Veltrin's own deployment of Blend v2.1 is: a factory, a
//! backstop and a Comet v1.1 LP token of its own, all running the code pinned from Blend's v2.1
//! deployment on testnet, fetched by `node scripts/fetch-testnet-wasm.ts`. The comet pairs two
//! test tokens at the starting balances `scripts/gates/lib/blend-pool.ts` works out. Only the
//! oracle is Blend's mock, priced by hand, since the real pool's oracle (Blend's aggregator over
//! Reflector) has its own recorded testnet read.
//!
//! The order is the deploy's: both reserves are set while the pool is still in setup (status 6),
//! every LP token is staked, then the admin sets the pool on ice (3), the one status `update_status`
//! may lift, and `update_status` makes it active (1) because the backstop meets the threshold.

extern crate std;

use crate::{
    blend::ReserveConfig,
    test_testnet_code::{
        testnet_code, OracleAdminClient, OracleAsset, PoolAdminClient, PoolBackstopData,
        PoolRequest, BLEND_ORACLE, BLEND_POOL, SUPPLY, USDC, XLM,
    },
    Config, Vault, VaultClient,
};
use soroban_sdk::{
    contractclient, contracttype,
    testutils::Address as _,
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, Error, String, Symbol, Vec,
};

const BLEND_FACTORY: (&str, &str) = (
    "blend-pool-factory-v2.1.wasm",
    "31328050548831f63d2b72e37bcfd0bb7371b7907135755dbe09ed434d755ca9",
);
const BLEND_BACKSTOP: (&str, &str) = (
    "blend-backstop-v2.1.wasm",
    "c1f4502a757e25c611f5a159bc1ab0eef64085adac6c68123dca66e87faffbc2",
);
const BLEND_COMET: (&str, &str) = (
    "blend-comet-v2.1.wasm",
    "d735c3395f59510172cf5cf838823a1389b97cfec6bf24e580e9bd77d2b3e687",
);

/// Blend's errors as the v2.1 code numbers them (pool/src/errors.rs, backstop/src/errors.rs).
const STATUS_NOT_ALLOWED: u32 = 1204;
const NOT_POOL: u32 = 1004;
const SETUP: u32 = 6;
const ADMIN_ACTIVE: u32 = 0;
const ACTIVE: u32 = 1;
const ON_ICE: u32 = 3;
/// The comet's starting balances, four test stake tokens to each test pair token, 5% over the
/// threshold: `COMET_START` in scripts/gates/lib/blend-pool.ts.
const COMET_STAKE: i128 = 133_248 * XLM;
const COMET_PAIR: i128 = 33_312 * USDC;

/// Copied from Blend's own Testnet v2.1 pool, CB3447A4…A52Q, read with `get_reserve` on 28 Dec 2026.
/// Its XLM reserve, at index 1 here as on the official v2.1 pool the vaults use.
fn blend_v21_xlm(index: u32) -> ReserveConfig {
    ReserveConfig {
        index,
        decimals: 7,
        c_factor: 9_000_000,
        l_factor: 9_000_000,
        util: 5_000_000,
        max_util: 9_500_000,
        r_base: 5_000,
        r_one: 300_000,
        r_two: 2_000_000,
        r_three: 10_000_000,
        reactivity: 50,
        supply_cap: i128::MAX,
        enabled: true,
    }
}

/// Blend's Testnet v2.1 pool lends its own test USDC. Veltrin's lends Circle's with that reserve's settings.
fn blend_v21_usdc(index: u32) -> ReserveConfig {
    ReserveConfig {
        index,
        decimals: 7,
        c_factor: 9_500_000,
        l_factor: 9_500_000,
        util: 7_000_000,
        max_util: 9_500_000,
        r_base: 5_000,
        r_one: 300_000,
        r_two: 1_000_000,
        r_three: 10_000_000,
        reactivity: 20,
        supply_cap: i128::MAX,
        enabled: true,
    }
}

#[contracttype]
#[derive(Clone)]
struct PoolInitMeta {
    pool_hash: BytesN<32>,
    backstop: Address,
    blnd_id: Address,
}

#[contracttype]
#[derive(Clone)]
struct PoolConfig {
    oracle: Address,
    min_collateral: i128,
    bstop_rate: u32,
    status: u32,
    max_positions: u32,
}

#[contracttype]
#[derive(Clone)]
struct Q4W {
    amount: i128,
    exp: u64,
}

#[allow(dead_code)]
#[contractclient(name = "FactoryClient")]
trait Factory {
    fn deploy(
        env: Env,
        admin: Address,
        name: String,
        salt: BytesN<32>,
        oracle: Address,
        backstop_take_rate: u32,
        max_positions: u32,
        min_collateral: i128,
    ) -> Address;
    fn is_pool(env: Env, pool_id: Address) -> bool;
}

#[allow(dead_code)]
#[contractclient(name = "BackstopClient")]
trait Backstop {
    fn deposit(env: Env, from: Address, pool_address: Address, amount: i128) -> i128;
    fn queue_withdrawal(env: Env, from: Address, pool_address: Address, amount: i128) -> Q4W;
    fn pool_data(env: Env, pool: Address) -> PoolBackstopData;
}

#[allow(dead_code)]
#[contractclient(name = "CometClient")]
trait Comet {
    fn init(
        env: Env,
        controller: Address,
        tokens: Vec<Address>,
        weights: Vec<i128>,
        balances: Vec<i128>,
        swap_fee: i128,
    );
    fn get_total_supply(env: Env) -> i128;
}

#[allow(dead_code)]
#[contractclient(name = "PoolStatusClient")]
trait PoolStatus {
    fn get_config(env: Env) -> PoolConfig;
    fn update_status(env: Env) -> u32;
}

/// Blend's v2.1 factory, backstop and comet wired as on testnet, with no pool deployed yet.
struct BlendV21 {
    env: Env,
    admin: Address,
    /// The comet's controller, holding every LP token, as the pool admin does before staking.
    funder: Address,
    usdc: Address,
    xlm: Address,
    oracle: Address,
    factory: FactoryClient<'static>,
    backstop: BackstopClient<'static>,
    comet: CometClient<'static>,
}

impl BlendV21 {
    fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths_allowing_non_root_auth();
        env.cost_estimate().budget().reset_unlimited();
        let admin = Address::generate(&env);
        let funder = Address::generate(&env);
        let asset = |env: &Env| {
            env.register_stellar_asset_contract_v2(Address::generate(env))
                .address()
        };
        let (stake, pair, usdc, xlm) = (asset(&env), asset(&env), asset(&env), asset(&env));

        let comet = CometClient::new(&env, &env.register(testnet_code(&env, BLEND_COMET), ()));
        StellarAssetClient::new(&env, &stake).mint(&funder, &COMET_STAKE);
        StellarAssetClient::new(&env, &pair).mint(&funder, &COMET_PAIR);
        comet.init(
            &funder,
            &vec![&env, stake.clone(), pair.clone()],
            &vec![&env, 8_000_000, 2_000_000],
            &vec![&env, COMET_STAKE, COMET_PAIR],
            &30_000,
        );

        // The factory and the backstop each name the other, so both addresses are fixed first.
        let factory = Address::generate(&env);
        let backstop = Address::generate(&env);
        let pool_wasm = testnet_code(&env, BLEND_POOL);
        let pool_hash = env.deployer().upload_contract_wasm(pool_wasm);
        env.register_at(
            &backstop,
            testnet_code(&env, BLEND_BACKSTOP),
            (
                comet.address.clone(),
                Address::generate(&env),
                stake.clone(),
                pair,
                factory.clone(),
                Vec::<(Address, i128)>::new(&env),
            ),
        );
        env.register_at(
            &factory,
            testnet_code(&env, BLEND_FACTORY),
            (PoolInitMeta {
                pool_hash,
                backstop: backstop.clone(),
                blnd_id: stake,
            },),
        );

        let oracle = env.register(testnet_code(&env, BLEND_ORACLE), ());
        let oracle_admin = OracleAdminClient::new(&env, &oracle);
        oracle_admin.set_data(
            &admin,
            &OracleAsset::Other(Symbol::new(&env, "USD")),
            &vec![
                &env,
                OracleAsset::Stellar(usdc.clone()),
                OracleAsset::Stellar(xlm.clone()),
            ],
            &7,
            &300,
        );
        oracle_admin.set_price_stable(&vec![&env, USDC, XLM / 5]);

        BlendV21 {
            factory: FactoryClient::new(&env, &factory),
            backstop: BackstopClient::new(&env, &backstop),
            env,
            admin,
            funder,
            usdc,
            xlm,
            oracle,
            comet,
        }
    }

    /// Deploys a pool through the factory with Blend's Testnet v2.1 pool settings, and sets both
    /// reserves while it's still in setup, the only time they take effect without a week's wait.
    fn deploy_pool(&self) -> Address {
        let pool = self.factory.deploy(
            &self.admin,
            &String::from_str(&self.env, "Veltrin"),
            &BytesN::from_array(&self.env, &[3; 32]),
            &self.oracle,
            &1_000_000,
            &8,
            &0,
        );
        let admin = PoolAdminClient::new(&self.env, &pool);
        admin.queue_set_reserve(&self.usdc, &blend_v21_usdc(0));
        admin.set_reserve(&self.usdc);
        admin.queue_set_reserve(&self.xlm, &blend_v21_xlm(1));
        admin.set_reserve(&self.xlm);
        pool
    }

    fn status(&self, pool: &Address) -> u32 {
        PoolStatusClient::new(&self.env, pool).get_config().status
    }

    /// The admin's shortcut, `set_status(0)`, which the deploy doesn't use.
    fn admin_open(&self, pool: &Address) -> Result<(), Error> {
        match PoolAdminClient::new(&self.env, pool).try_set_status(&ADMIN_ACTIVE) {
            Ok(_) => Ok(()),
            Err(Ok(error)) => Err(error),
            Err(Err(invoke)) => panic!("set_status failed outside Blend's own errors: {invoke:?}"),
        }
    }

    /// The deploy's way out of setup: on ice by the admin, then `update_status`, which anyone may call.
    fn open(&self, pool: &Address) -> u32 {
        PoolAdminClient::new(&self.env, pool).set_status(&ON_ICE);
        PoolStatusClient::new(&self.env, pool).update_status()
    }

    /// Every LP token the comet minted at its start, all held by the funder.
    fn all_lp(&self) -> i128 {
        self.comet.get_total_supply()
    }

    /// A Veltrin vault on `pool`, its owner holding 1,000 XLM, after a lender supplies 1,000 USDC.
    fn vault_on(&self, pool: &Address) -> (Address, VaultClient<'static>) {
        let lender = Address::generate(&self.env);
        StellarAssetClient::new(&self.env, &self.usdc).mint(&lender, &(1_000 * USDC));
        PoolAdminClient::new(&self.env, pool).submit(
            &lender,
            &lender,
            &lender,
            &vec![
                &self.env,
                PoolRequest {
                    request_type: SUPPLY,
                    address: self.usdc.clone(),
                    amount: 1_000 * USDC,
                },
            ],
        );
        let owner = Address::generate(&self.env);
        let collection_wasm = self.env.deployer().upload_contract_wasm(
            include_bytes!("../../../../target/wasm32v1-none/release/veltrin_collection.wasm")
                .as_slice(),
        );
        let vault = self.env.register(
            Vault,
            (Config {
                owner: owner.clone(),
                pool: pool.clone(),
                usdc: self.usdc.clone(),
                messenger: Address::generate(&self.env),
                router: Address::generate(&self.env),
                collection_wasm,
            },),
        );
        StellarAssetClient::new(&self.env, &self.xlm).mint(&owner, &(1_000 * XLM));
        (owner, VaultClient::new(&self.env, &vault))
    }
}

#[test]
fn the_v21_factory_deploys_a_pool_that_takes_both_reserves_at_once_while_in_setup() {
    // #given Blend's v2.1 factory, backstop and comet
    let blend = BlendV21::new();

    // #when the admin deploys a pool and sets the USDC and XLM reserves with no time passing
    let pool = blend.deploy_pool();

    // #then the factory vouches for the pool, which is still in setup with both reserves in place
    let listed = PoolStatusClient::new(&blend.env, &pool).get_config();
    assert_eq!(
        (
            blend.factory.is_pool(&pool),
            listed.status,
            listed.bstop_rate,
            listed.max_positions
        ),
        (true, SETUP, 1_000_000, 8)
    );
}

#[test]
fn an_empty_backstop_counts_nothing_queued_so_only_the_threshold_can_refuse() {
    // #given a pool from the factory whose backstop holds nothing
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();

    // #when the backstop reports on it and the admin tries the shortcut to active
    let data = blend.backstop.pool_data(&pool);
    let opened = blend.admin_open(&pool);

    // #then nothing is queued, so only the missing threshold refuses, and the pool stays in setup
    assert_eq!((data.shares, data.q4w_pct), (0, 0));
    assert_eq!(opened, Err(Error::from_contract_error(STATUS_NOT_ALLOWED)));
    assert_eq!(blend.status(&pool), SETUP);
}

#[test]
fn update_status_cannot_move_a_pool_out_of_setup() {
    // #given a fresh pool in setup
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();

    // #when anyone asks the pool to update its own status
    let updated = PoolStatusClient::new(&blend.env, &pool).try_update_status();

    // #then it refuses, so the admin has to set it on ice first
    assert!(updated.is_err());
}

#[test]
fn the_v21_backstop_refuses_a_deposit_for_a_pool_its_factory_didnt_deploy() {
    // #given LP tokens and an address no factory deployed
    let blend = BlendV21::new();
    let stranger = Address::generate(&blend.env);

    // #when the funder tries to stake for it
    let staked = blend.backstop.try_deposit(&blend.funder, &stranger, &XLM);

    // #then the backstop refuses it as not a pool
    assert_eq!(
        staked.err().and_then(Result::ok),
        Some(Error::from_contract_error(NOT_POOL))
    );
}

#[test]
fn all_but_one_lp_token_staked_leaves_the_pool_on_ice() {
    // #given a pool whose backstop holds 99 of the comet's 100 LP tokens, 0.99^5 x 1.05 of the threshold
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    blend
        .backstop
        .deposit(&blend.funder, &pool, &(blend.all_lp() - XLM));

    // #when the admin sets it on ice and anyone updates its status
    let status = blend.open(&pool);

    // #then the backstop falls short, so it stays on ice and lends nothing
    assert_eq!((status, blend.status(&pool)), (ON_ICE, ON_ICE));
}

#[test]
fn every_lp_token_staked_lets_update_status_make_the_pool_active() {
    // #given a pool whose backstop holds all 100 of the comet's LP tokens
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    blend
        .backstop
        .deposit(&blend.funder, &pool, &blend.all_lp());

    // #when the admin sets it on ice and anyone updates its status
    let status = blend.open(&pool);

    // #then the backstop meets the threshold and the pool is active, with no admin shortcut
    assert_eq!((status, blend.status(&pool)), (ACTIVE, ACTIVE));
}

#[test]
fn a_backstop_a_third_queued_to_leave_keeps_the_pool_on_ice() {
    // #given every LP token staked, a third of the shares queued to withdraw
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    let shares = blend
        .backstop
        .deposit(&blend.funder, &pool, &blend.all_lp());
    blend
        .backstop
        .queue_withdrawal(&blend.funder, &pool, &(shares / 3));

    // #when the admin sets it on ice and anyone updates its status
    let status = blend.open(&pool);

    // #then 30% or more queued keeps it on ice, threshold or not
    assert!(blend.backstop.pool_data(&pool).q4w_pct >= 3_000_000);
    assert_eq!(status, ON_ICE);
}

#[test]
fn a_vault_on_the_active_v21_pool_borrows_within_its_factors_repays_and_takes_its_xlm_back() {
    // #given an active pool, and a vault with 500 XLM of collateral at 0.20 USD, worth 100 USD
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    blend
        .backstop
        .deposit(&blend.funder, &pool, &blend.all_lp());
    assert_eq!(blend.open(&pool), ACTIVE);
    let (owner, vault) = blend.vault_on(&pool);
    vault.deposit(&blend.xlm, &(500 * XLM));

    // #when the owner asks for 86 USDC, then 85: XLM counts at 0.90 and USDC owed at 1/0.95, so 85.5 is the most
    let over = vault.try_borrow(&(86 * USDC)).is_err();
    let within = vault.try_borrow(&(85 * USDC)).is_ok();

    // #then the pool refuses the first and lends the second
    assert_eq!((over, within, vault.debt()), (true, true, 85 * USDC));

    // #when the vault repays from its cash and the owner takes the collateral back
    vault.repay(&(85 * USDC));
    vault.withdraw(&blend.xlm, &(500 * XLM));

    // #then nothing is owed and the owner holds all 1,000 XLM again
    assert_eq!(
        (
            vault.debt(),
            TokenClient::new(&blend.env, &blend.xlm).balance(&owner)
        ),
        (0, 1_000 * XLM)
    );
}
