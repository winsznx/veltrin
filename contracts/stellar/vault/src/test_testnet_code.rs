//! The vault against the code Blend and Circle run on Stellar testnet, next to the stand-ins in
//! `test.rs`. `node scripts/fetch-testnet-wasm.ts` fetches each contract by its pinned wasm hash
//! into `target/testnet-wasm`, and every test checks the hash again before it runs the code. Only
//! Blend's backstop is a stand-in here: the pool asks it whether enough is staked to lend.

extern crate std;

use crate::{
    blend::{Positions, ReserveConfig},
    Config, Payout, Vault, VaultClient,
};
use soroban_sdk::{
    contract, contractclient, contractimpl, contracttype,
    testutils::{Address as _, Events, Ledger},
    token::{StellarAssetClient, TokenClient},
    vec, Address, BytesN, Env, String, Symbol, Vec,
};
use std::{boxed::Box, format};

pub(super) const USDC: i128 = 10_000_000;
pub(super) const XLM: i128 = 10_000_000;
const BASE_DOMAIN: u32 = 6;
const STELLAR_DOMAIN: u32 = 27;
pub(super) const SUPPLY: u32 = 0;
/// Blend queues a new reserve for a week before it can be set.
const RESERVE_QUEUE_SECONDS: u64 = 8 * 24 * 60 * 60;

pub(super) const BLEND_POOL: (&str, &str) = (
    "blend-pool.wasm",
    "a41fc53d6753b6c04eb15b021c55052366a4c8e0e21bc72700f461264ec1350e",
);
pub(super) const BLEND_ORACLE: (&str, &str) = (
    "blend-oracle.wasm",
    "66c0b87b5eb481be594175d59e66ec9a9ac8945be0fec4e09f6c28bf7a1708be",
);
const CCTP_MESSENGER: (&str, &str) = (
    "cctp-token-messenger-minter.wasm",
    "a04c09f4bf064cfafb7e4e931752de15a216af1d59373bdd9d53908e7d29a9fe",
);
const CCTP_TRANSMITTER: (&str, &str) = (
    "cctp-message-transmitter.wasm",
    "8927f7389410044b35b1d3d0d7d42ea4ed0677dea18cb1bd89be4a980566c614",
);

/// The pinned code, read from where the fetch script put it, after checking its hash.
pub(super) fn testnet_code(env: &Env, (file, hash): (&str, &str)) -> &'static [u8] {
    let path = format!(
        "{}/../../../target/testnet-wasm/{file}",
        env!("CARGO_MANIFEST_DIR")
    );
    let bytes = std::fs::read(&path)
        .unwrap_or_else(|_| panic!("{path} is missing. Run `node scripts/fetch-testnet-wasm.ts`"));
    let uploaded = env.deployer().upload_contract_wasm(bytes.as_slice());
    let pinned: [u8; 32] = (0..32)
        .map(|at| u8::from_str_radix(&hash[at * 2..at * 2 + 2], 16).unwrap())
        .collect::<std::vec::Vec<u8>>()
        .try_into()
        .unwrap();
    assert_eq!(uploaded.to_array(), pinned, "{file} isn't the pinned code");
    Box::leak(bytes.into_boxed_slice())
}

#[contracttype]
#[derive(Clone)]
pub(super) struct PoolBackstopData {
    pub(super) blnd: i128,
    pub(super) q4w_pct: i128,
    pub(super) shares: i128,
    pub(super) token_spot_price: i128,
    pub(super) tokens: i128,
    pub(super) usdc: i128,
}

/// Reports a well-staked backstop with nothing queued to leave, so the pool may open.
#[contract]
struct StakedBackstop;

#[contractimpl]
impl StakedBackstop {
    pub fn pool_data(_env: Env, _pool: Address) -> PoolBackstopData {
        PoolBackstopData {
            blnd: 1_000_000 * XLM,
            q4w_pct: 0,
            shares: 100_000 * XLM,
            token_spot_price: XLM,
            tokens: 100_000 * XLM,
            usdc: 100_000 * USDC,
        }
    }
}

#[contracttype]
#[derive(Clone)]
pub(super) enum OracleAsset {
    Stellar(Address),
    Other(Symbol),
}

#[contracttype]
#[derive(Clone)]
pub(super) struct PoolRequest {
    pub(super) request_type: u32,
    pub(super) address: Address,
    pub(super) amount: i128,
}

#[allow(dead_code)]
#[contractclient(name = "OracleAdminClient")]
trait OracleAdmin {
    fn set_data(
        env: Env,
        admin: Address,
        base: OracleAsset,
        assets: Vec<OracleAsset>,
        decimals: u32,
        resolution: u32,
    );
    fn set_price_stable(env: Env, prices: Vec<i128>);
}

#[allow(dead_code)]
#[contractclient(name = "PoolAdminClient")]
trait PoolAdmin {
    fn queue_set_reserve(env: Env, asset: Address, metadata: ReserveConfig);
    fn set_reserve(env: Env, asset: Address) -> u32;
    fn set_status(env: Env, pool_status: u32);
    fn submit(
        env: Env,
        from: Address,
        spender: Address,
        to: Address,
        requests: Vec<PoolRequest>,
    ) -> Positions;
    fn get_positions(env: Env, address: Address) -> Positions;
}

#[contracttype]
#[derive(Clone)]
struct MessengerParams {
    admin: Address,
    denylister: Address,
    fee_recipient: Address,
    message_body_version: u32,
    message_transmitter: Address,
    min_fee_controller: Address,
    owner: Address,
    pauser: Address,
    remote_domains: Vec<u32>,
    remote_token_messengers: Vec<BytesN<32>>,
    rescuer: Address,
    token_controller: Address,
}

#[contracttype]
#[derive(Clone)]
struct TransmitterParams {
    admin: Address,
    attester_manager: Address,
    attesters: Vec<BytesN<20>>,
    local_domain: u32,
    max_message_body_size: u32,
    owner: Address,
    pauser: Address,
    rescuer: Address,
    signature_threshold: u32,
    version: u32,
}

#[allow(dead_code)]
#[contractclient(name = "MessengerAdminClient")]
trait MessengerAdmin {
    fn link_token_pair(
        env: Env,
        local_token: Address,
        remote_domain: u32,
        remote_token: BytesN<32>,
    );
    fn set_max_burn_amount_per_message(
        env: Env,
        local_token: Address,
        burn_limit_per_message: i128,
    );
    fn set_token_decimal_config(
        env: Env,
        local_token: Address,
        local_decimals: u32,
        canonical_decimals: u32,
    );
}

/// The reserve settings of the Blend testnet pool CAPBMXIQ, read with `get_reserve` on 25 Dec 2026.
fn testnet_reserve(index: u32) -> ReserveConfig {
    ReserveConfig {
        index,
        decimals: 7,
        c_factor: 9_800_000,
        l_factor: 9_800_000,
        util: 9_000_000,
        max_util: 9_800_000,
        r_base: 50_000,
        r_one: 500_000,
        r_two: 1_000_000,
        r_three: 10_000_000,
        reactivity: 1_000,
        supply_cap: i128::MAX,
        enabled: true,
    }
}

struct Testnet {
    env: Env,
    owner: Address,
    usdc: Address,
    xlm: Address,
    pool: Address,
    transmitter: Address,
    vault: VaultClient<'static>,
}

impl Testnet {
    fn new() -> Self {
        let env = Env::default();
        // Blend's pool and Circle's contracts ask their admin to sign inside their constructors.
        env.mock_all_auths_allowing_non_root_auth();
        env.cost_estimate().budget().reset_unlimited();
        let admin = Address::generate(&env);
        let owner = Address::generate(&env);
        let usdc = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();
        let xlm = env
            .register_stellar_asset_contract_v2(Address::generate(&env))
            .address();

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

        let backstop = env.register(StakedBackstop, ());
        let pool = env.register(
            testnet_code(&env, BLEND_POOL),
            (
                admin.clone(),
                String::from_str(&env, "Veltrin test"),
                oracle.clone(),
                5_000_000u32,
                6u32,
                0i128,
                backstop,
                Address::generate(&env),
            ),
        );
        let pool_admin = PoolAdminClient::new(&env, &pool);
        pool_admin.queue_set_reserve(&usdc, &testnet_reserve(0));
        pool_admin.queue_set_reserve(&xlm, &testnet_reserve(1));
        env.ledger()
            .with_mut(|ledger| ledger.timestamp += RESERVE_QUEUE_SECONDS);
        pool_admin.set_reserve(&usdc);
        pool_admin.set_reserve(&xlm);
        oracle_admin.set_price_stable(&vec![&env, USDC, XLM / 5]);
        pool_admin.set_status(&0);

        let lender = Address::generate(&env);
        StellarAssetClient::new(&env, &usdc).mint(&lender, &(1_000 * USDC));
        pool_admin.submit(
            &lender,
            &lender,
            &lender,
            &vec![
                &env,
                PoolRequest {
                    request_type: SUPPLY,
                    address: usdc.clone(),
                    amount: 1_000 * USDC,
                },
            ],
        );

        let transmitter = env.register(
            testnet_code(&env, CCTP_TRANSMITTER),
            (TransmitterParams {
                admin: admin.clone(),
                attester_manager: admin.clone(),
                attesters: vec![&env, BytesN::from_array(&env, &[7; 20])],
                local_domain: STELLAR_DOMAIN,
                max_message_body_size: 8_192,
                owner: admin.clone(),
                pauser: admin.clone(),
                rescuer: admin.clone(),
                signature_threshold: 1,
                version: 1,
            },),
        );
        let messenger = env.register(
            testnet_code(&env, CCTP_MESSENGER),
            (MessengerParams {
                admin: admin.clone(),
                denylister: admin.clone(),
                fee_recipient: admin.clone(),
                message_body_version: 1,
                message_transmitter: transmitter.clone(),
                min_fee_controller: admin.clone(),
                owner: admin.clone(),
                pauser: admin.clone(),
                remote_domains: vec![&env, BASE_DOMAIN],
                remote_token_messengers: vec![&env, BytesN::from_array(&env, &[1; 32])],
                rescuer: admin.clone(),
                token_controller: admin.clone(),
            },),
        );
        let messenger_admin = MessengerAdminClient::new(&env, &messenger);
        messenger_admin.link_token_pair(&usdc, &BASE_DOMAIN, &BytesN::from_array(&env, &[2; 32]));
        messenger_admin.set_max_burn_amount_per_message(&usdc, &(1_000 * USDC));
        messenger_admin.set_token_decimal_config(&usdc, &7, &6);

        let collection_wasm = env.deployer().upload_contract_wasm(
            include_bytes!("../../../../target/wasm32v1-none/release/veltrin_collection.wasm")
                .as_slice(),
        );
        let vault = env.register(
            Vault,
            (Config {
                owner: owner.clone(),
                pool: pool.clone(),
                usdc: usdc.clone(),
                messenger,
                router: Address::generate(&env),
                collection_wasm,
            },),
        );
        StellarAssetClient::new(&env, &xlm).mint(&owner, &(1_000 * XLM));
        let vault = VaultClient::new(&env, &vault);
        Testnet {
            env,
            owner,
            usdc,
            xlm,
            pool,
            transmitter,
            vault,
        }
    }

    fn positions(&self) -> Positions {
        PoolAdminClient::new(&self.env, &self.pool).get_positions(&self.vault.address)
    }
}

#[test]
fn blends_pool_takes_the_vaults_collateral_lends_against_it_and_releases_it_once_repaid() {
    // #given a vault on Blend's testnet pool code, with XLM at 0.20 USD
    let t = Testnet::new();

    // #when the owner deposits 500 XLM and borrows 20 USDC
    t.vault.deposit(&t.xlm, &(500 * XLM));
    t.vault.borrow(&(20 * USDC));
    let borrowed = (
        t.positions().collateral.get(1),
        t.vault.debt(),
        TokenClient::new(&t.env, &t.usdc).balance(&t.vault.address),
    );

    // #then the pool holds the collateral, and the vault owes and holds the 20 USDC
    assert_eq!(borrowed, (Some(500 * XLM), 20 * USDC, 20 * USDC));

    // #when the vault repays from its cash and the owner takes the collateral back
    t.vault.repay(&(20 * USDC));
    t.vault.withdraw(&t.xlm, &(500 * XLM));

    // #then nothing is owed and the owner has all 1,000 XLM again
    assert_eq!(
        (
            t.vault.debt(),
            TokenClient::new(&t.env, &t.xlm).balance(&t.owner)
        ),
        (0, 1_000 * XLM)
    );
}

#[test]
fn blends_pool_refuses_a_loan_its_own_health_check_wont_cover() {
    // #given 500 XLM of collateral, worth 100 USD and good for 96.04 USDC at the pool's factors
    let t = Testnet::new();
    t.vault.deposit(&t.xlm, &(500 * XLM));

    // #when the owner asks for 97 USDC, then for 96
    let over = t.vault.try_borrow(&(97 * USDC)).is_err();
    let within = t.vault.try_borrow(&(96 * USDC)).is_ok();

    // #then the pool refuses the first and lends the second
    assert_eq!((over, within, t.vault.debt()), (true, true, 96 * USDC));
}

#[test]
fn circles_messenger_burns_a_payout_and_its_transmitter_sends_the_message() {
    // #given a vault with 5 USDC of cash on Circle's testnet CCTP code
    let t = Testnet::new();
    StellarAssetClient::new(&t.env, &t.usdc).mint(&t.vault.address, &(5 * USDC));

    // #when the owner pays 1 USDC out to Base through Circle's forwarder
    t.vault.pay_out(&Payout {
        amount: USDC,
        max_fee: 0,
        domain: BASE_DOMAIN,
        recipient: BytesN::from_array(&t.env, &[9; 32]),
        forward: true,
    });

    // #then 1 USDC left the vault and the transmitter published one message for it
    let sent = t
        .env
        .events()
        .all()
        .filter_by_contract(&t.transmitter)
        .events()
        .len();
    assert_eq!(
        (
            TokenClient::new(&t.env, &t.usdc).balance(&t.vault.address),
            sent
        ),
        (4 * USDC, 1)
    );
}

#[test]
fn circles_messenger_refuses_a_payout_to_a_domain_it_doesnt_know() {
    // #given a vault with cash on Circle's testnet CCTP code, which knows only Base
    let t = Testnet::new();
    StellarAssetClient::new(&t.env, &t.usdc).mint(&t.vault.address, &(5 * USDC));

    // #when the owner pays out to domain 3
    let refused = t.vault.try_pay_out(&Payout {
        amount: USDC,
        max_fee: 0,
        domain: 3,
        recipient: BytesN::from_array(&t.env, &[9; 32]),
        forward: false,
    });

    // #then the messenger refuses and the vault keeps its cash
    assert!(refused.is_err());
    assert_eq!(
        TokenClient::new(&t.env, &t.usdc).balance(&t.vault.address),
        5 * USDC
    );
}
