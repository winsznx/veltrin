//! The vault on a pool set up the way Veltrin's Blend v2.1 pool will be: deployed through Blend's
//! v2.1 pool factory, staked in Blend's v2.1 backstop, whose token is Blend's v2.1 comet. The
//! factory, backstop, comet and pool all run the code pinned from testnet, fetched by
//! `node scripts/fetch-testnet-wasm.ts`. Only the oracle is Blend's mock, priced by hand, since
//! the real pool's oracle (Blend's aggregator over Reflector) has its own recorded testnet read.
//!
//! The order matters on testnet and is the order here: both reserves are set while the pool is
//! still in setup (status 6), the backstop is funded, then one admin `set_status(0)` opens it.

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
/// The backstop threshold, in whole tokens: BLND to the fourth times USDC (pool/src/pool/status.rs).
const THRESHOLD: i128 = 10_i128.pow(25);
/// The testnet comet's balances when it was read on 28 Dec 2026, for an 80/20 BLND:USDC pool.
const COMET_BLND: i128 = 1_038_330 * XLM;
const COMET_USDC: i128 = 15_322 * USDC;

/// Copied from Blend's own Testnet v2.1 pool, CB3447A4…A52Q, read with `get_reserve` on 28 Dec 2026.
/// Its XLM reserve, at index 1 here as on the v2 pool the vaults use now.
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
    /// Holds every comet LP token, as Blend's team would before funding the backstop.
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
        let (blnd, blend_usdc, usdc, xlm) = (asset(&env), asset(&env), asset(&env), asset(&env));

        let comet = CometClient::new(&env, &env.register(testnet_code(&env, BLEND_COMET), ()));
        StellarAssetClient::new(&env, &blnd).mint(&funder, &COMET_BLND);
        StellarAssetClient::new(&env, &blend_usdc).mint(&funder, &COMET_USDC);
        comet.init(
            &funder,
            &vec![&env, blnd.clone(), blend_usdc.clone()],
            &vec![&env, 8_000_000, 2_000_000],
            &vec![&env, COMET_BLND, COMET_USDC],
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
                blnd.clone(),
                blend_usdc,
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
                blnd_id: blnd,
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

    fn open(&self, pool: &Address) -> Result<(), Error> {
        match PoolAdminClient::new(&self.env, pool).try_set_status(&ADMIN_ACTIVE) {
            Ok(_) => Ok(()),
            Err(Ok(error)) => Err(error),
            Err(Err(invoke)) => panic!("set_status failed outside Blend's own errors: {invoke:?}"),
        }
    }

    /// The fewest whole LP tokens whose BLND and USDC meet the threshold, worked out from the
    /// comet's balances the way the backstop does, flooring at each step.
    fn threshold_lp(&self) -> i128 {
        let supply = self.comet.get_total_supply();
        let met = |lp: i128| {
            let blnd = lp * COMET_BLND / supply / XLM;
            let usdc = lp * COMET_USDC / supply / USDC;
            blnd.pow(4).saturating_mul(usdc) >= THRESHOLD
        };
        (1..).map(|whole| whole * XLM).find(|lp| met(*lp)).unwrap()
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
fn an_empty_backstop_counts_nothing_queued_and_blocks_only_opening_the_pool() {
    // #given a pool from the factory whose backstop holds nothing
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();

    // #when the backstop reports on it and the admin tries to open it
    let data = blend.backstop.pool_data(&pool);
    let opened = blend.open(&pool);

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

    // #then it refuses, so only the admin's set_status leaves setup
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
fn a_backstop_one_lp_token_short_of_the_threshold_keeps_the_pool_shut() {
    // #given a pool whose backstop holds one whole LP token less than the threshold needs
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    blend
        .backstop
        .deposit(&blend.funder, &pool, &(blend.threshold_lp() - XLM));

    // #when the admin tries to open it
    let opened = blend.open(&pool);

    // #then the pool refuses and stays in setup
    assert_eq!(opened, Err(Error::from_contract_error(STATUS_NOT_ALLOWED)));
    assert_eq!(blend.status(&pool), SETUP);
}

#[test]
fn one_admin_call_opens_the_pool_once_the_backstop_meets_the_threshold() {
    // #given a pool whose backstop holds one LP token more than the threshold needs
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    blend
        .backstop
        .deposit(&blend.funder, &pool, &(blend.threshold_lp() + XLM));

    // #when the admin opens it
    let opened = blend.open(&pool);

    // #then the pool is active, straight from setup, with no reward zone and no update_status
    assert_eq!((opened, blend.status(&pool)), (Ok(()), ADMIN_ACTIVE));
}

#[test]
fn a_backstop_half_queued_to_leave_keeps_the_pool_from_opening() {
    // #given a backstop past the threshold, half of whose shares are queued to withdraw
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    let shares = blend
        .backstop
        .deposit(&blend.funder, &pool, &(blend.threshold_lp() * 2));
    blend
        .backstop
        .queue_withdrawal(&blend.funder, &pool, &(shares / 2));

    // #when the admin tries to open the pool
    let opened = blend.open(&pool);

    // #then 50% queued is too much to open, even with the threshold met
    assert_eq!(blend.backstop.pool_data(&pool).q4w_pct, 5_000_000);
    assert_eq!(opened, Err(Error::from_contract_error(STATUS_NOT_ALLOWED)));
}

#[test]
fn a_vault_on_the_opened_v21_pool_borrows_within_its_factors_repays_and_takes_its_xlm_back() {
    // #given an open pool, and a vault with 500 XLM of collateral at 0.20 USD, worth 100 USD
    let blend = BlendV21::new();
    let pool = blend.deploy_pool();
    blend
        .backstop
        .deposit(&blend.funder, &pool, &(blend.threshold_lp() + XLM));
    blend.open(&pool).unwrap();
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
