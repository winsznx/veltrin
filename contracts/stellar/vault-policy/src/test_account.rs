//! The policy under the smart account code Veltrin deploys: OpenZeppelin's stellar-accounts
//! v0.8.0 multisig account, wasm c514d35e…, which `node scripts/fetch-testnet-wasm.ts` fetches
//! by hash and every test checks again before it runs it. The vault is the real one.
//!
//! No authorization is mocked for the account. Each call carries the auth entries a wallet
//! would send: the account's own, with an `AuthPayload` naming the context rule and the signer,
//! and the signer's nested entry authorizing the account's `__check_auth` with the
//! `AuthDigestPreimage`, as `src/smart_account/test/auth_entries.rs` builds them at that
//! commit. So the account's `__check_auth` runs, and calls the policy's `enforce`, for real.
//! The two signers are key-holder contracts that approve any request carrying their entry, the
//! stand-in OpenZeppelin's own tests use for a delegated signer.

extern crate std;

use crate::{
    ContextRule, ContextRuleType, Error, PayOutLimits, RepayLimits, Schedule, ScheduleState,
    Signer, VaultPolicy,
};
use core::cell::Cell;
use soroban_sdk::{
    auth::{Context, CustomAccountInterface},
    contract, contractimpl, contracttype,
    crypto::Hash,
    map,
    testutils::{Address as _, Ledger, MockAuth, MockAuthInvoke},
    token::{StellarAssetClient, TokenClient},
    vec,
    xdr::{
        ContractEventBody, EnvelopeType, InvokeContractArgs, Limits, ScAddress, ScError,
        ScErrorCode, ScErrorType, ScVal, SorobanAddressCredentials, SorobanAuthorizationEntry,
        SorobanAuthorizedFunction, SorobanAuthorizedInvocation, SorobanCredentials, VecM, WriteXdr,
    },
    Address, Bytes, BytesN, Env, IntoVal, Map, String, Symbol, TryFromVal, Val, Vec,
};
use std::{boxed::Box, format};
use veltrin_vault::{Config, Payout, Vault, VaultClient};

const SMART_ACCOUNT: (&str, &str) = (
    "smart-account.wasm",
    "c514d35ea67eaea9bfc1fb3327854c0c06111bc1ddebd4fe217c504c1004b9e1",
);
const USDC: i128 = 10_000_000;
const BASE_DOMAIN: u32 = 6;
const MONTH: u64 = 30 * 24 * 60 * 60;
const START: u64 = 1_800_000_000;
const LEDGER: u32 = 1_000;
const EXPIRATION_LEDGER: u32 = LEDGER + 100;
/// The rule the account's constructor adds for the owner.
const OWNER_RULE: u32 = 0;
const REPAY: u32 = 5;

/// The pinned code, read from where the fetch script put it, after checking its hash.
fn testnet_code(env: &Env, (file, hash): (&str, &str)) -> &'static [u8] {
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

/// The policy as `pnpm build:contracts` builds it, read when a test runs.
fn built_policy() -> &'static [u8] {
    let path = format!(
        "{}/../../../target/wasm32v1-none/release/veltrin_vault_policy.wasm",
        env!("CARGO_MANIFEST_DIR")
    );
    let bytes = std::fs::read(&path)
        .unwrap_or_else(|_| panic!("{path} is missing. Run `pnpm build:contracts`"));
    Box::leak(bytes.into_boxed_slice())
}

/// The signature the account's `__check_auth` takes, as stellar-accounts v0.8.0 defines it.
#[contracttype]
#[derive(Clone)]
struct AuthPayload {
    signers: Map<Signer, Bytes>,
    context_rule_ids: Vec<u32>,
}

/// What a delegated signer authorizes, as stellar-accounts v0.8.0 defines it.
#[contracttype]
#[derive(Clone)]
struct AuthDigestPreimage {
    account: Address,
    signature_payload: BytesN<32>,
    context_rule_ids: Vec<u32>,
}

/// Stands in for whoever holds a delegated signer's key: it approves whatever it is asked,
/// but the host only asks it when the transaction carries an auth entry for it.
#[contract]
struct KeyHolder;

#[contractimpl]
impl CustomAccountInterface for KeyHolder {
    type Error = soroban_sdk::Error;
    type Signature = Val;

    fn __check_auth(
        _env: Env,
        _signature_payload: Hash<32>,
        _signature: Val,
        _auth_contexts: Vec<Context>,
    ) -> Result<(), Self::Error> {
        Ok(())
    }
}

/// Stands in for Circle's messenger: it takes the burn the vault approved.
#[contract]
struct TestMessenger;

#[contractimpl]
impl TestMessenger {
    pub fn deposit_for_burn(
        env: Env,
        caller: Address,
        amount: i128,
        _destination_domain: u32,
        _mint_recipient: BytesN<32>,
        burn_token: Address,
        _destination_caller: BytesN<32>,
        _max_fee: i128,
        _min_finality_threshold: u32,
    ) {
        caller.require_auth();
        let messenger = env.current_contract_address();
        TokenClient::new(&env, &burn_token).transfer_from(&messenger, &caller, &messenger, &amount);
    }
}

/// The parts of Blend's types the vault's `repay` reads, with Blend's names.
#[contracttype]
#[derive(Clone)]
struct Request {
    request_type: u32,
    address: Address,
    amount: i128,
}

#[contracttype]
#[derive(Clone)]
struct Positions {
    liabilities: Map<u32, i128>,
    collateral: Map<u32, i128>,
    supply: Map<u32, i128>,
}

#[contracttype]
#[derive(Clone)]
struct ReserveConfig {
    index: u32,
    decimals: u32,
    c_factor: u32,
    l_factor: u32,
    util: u32,
    max_util: u32,
    r_base: u32,
    r_one: u32,
    r_two: u32,
    r_three: u32,
    reactivity: u32,
    supply_cap: i128,
    enabled: bool,
}

#[contracttype]
#[derive(Clone)]
struct ReserveData {
    d_rate: i128,
    b_rate: i128,
    ir_mod: i128,
    b_supply: i128,
    d_supply: i128,
    backstop_credit: i128,
    last_time: u64,
}

#[contracttype]
#[derive(Clone)]
struct Reserve {
    asset: Address,
    config: ReserveConfig,
    data: ReserveData,
    scalar: i128,
}

#[contracttype]
enum PoolKey {
    Usdc,
    Debt,
}

/// Stands in for Blend: the vault owes `debt`, one debt share is one unit, and a repayment
/// moves the USDC the way the pool does.
#[contract]
struct TestPool;

#[contractimpl]
impl TestPool {
    pub fn __constructor(env: Env, usdc: Address, debt: i128) {
        env.storage().instance().set(&PoolKey::Usdc, &usdc);
        env.storage().instance().set(&PoolKey::Debt, &debt);
    }

    pub fn submit(
        env: Env,
        from: Address,
        spender: Address,
        _to: Address,
        requests: Vec<Request>,
    ) -> Positions {
        spender.require_auth();
        for request in requests.iter() {
            assert_eq!(request.request_type, REPAY, "only repayments are expected");
            let debt: i128 = env.storage().instance().get(&PoolKey::Debt).unwrap();
            env.storage()
                .instance()
                .set(&PoolKey::Debt, &(debt - request.amount));
            TokenClient::new(&env, &request.address).transfer(
                &spender,
                env.current_contract_address(),
                &request.amount,
            );
        }
        Self::get_positions(env, from)
    }

    pub fn get_positions(env: Env, _address: Address) -> Positions {
        let debt: i128 = env.storage().instance().get(&PoolKey::Debt).unwrap();
        Positions {
            liabilities: map![&env, (1, debt)],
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

    pub fn debt(env: Env) -> i128 {
        env.storage().instance().get(&PoolKey::Debt).unwrap()
    }
}

fn to_scval(env: &Env, value: impl IntoVal<Env, Val>) -> ScVal {
    ScVal::try_from_val(env, &value.into_val(env)).unwrap()
}

fn invocation(
    contract: &Address,
    function: &str,
    args: std::vec::Vec<ScVal>,
) -> SorobanAuthorizedInvocation {
    SorobanAuthorizedInvocation {
        function: SorobanAuthorizedFunction::ContractFn(InvokeContractArgs {
            contract_address: contract.into(),
            function_name: function.try_into().unwrap(),
            args: args.try_into().unwrap(),
        }),
        sub_invocations: VecM::default(),
    }
}

/// The payload the host hands an account's `__check_auth`: the SHA-256 of the XDR of the
/// Soroban authorization preimage, which is the envelope type's discriminant followed by the
/// network id, the nonce, the expiration ledger and the invocation.
fn signature_payload(
    env: &Env,
    nonce: i64,
    invocation: &SorobanAuthorizedInvocation,
) -> BytesN<32> {
    let mut preimage = std::vec::Vec::new();
    preimage.extend((EnvelopeType::SorobanAuthorization as i32).to_be_bytes());
    preimage.extend(env.ledger().get().network_id);
    preimage.extend(nonce.to_be_bytes());
    preimage.extend(EXPIRATION_LEDGER.to_be_bytes());
    preimage.extend(invocation.to_xdr(Limits::none()).unwrap());
    env.crypto()
        .sha256(&Bytes::from_slice(env, &preimage))
        .to_bytes()
}

fn auth_entry(
    address: &Address,
    nonce: i64,
    signature: ScVal,
    root_invocation: SorobanAuthorizedInvocation,
) -> SorobanAuthorizationEntry {
    SorobanAuthorizationEntry {
        credentials: SorobanCredentials::Address(SorobanAddressCredentials {
            address: address.into(),
            nonce,
            signature_expiration_ledger: EXPIRATION_LEDGER,
            signature,
        }),
        root_invocation,
    }
}

/// What the caller gets when the account's `__check_auth` refuses, whatever the reason: the
/// host reports the call as unauthorized. The reason is in the diagnostic events, which
/// [`Harness::refusal`] reads.
fn auth_refused() -> soroban_sdk::Error {
    soroban_sdk::Error::from_type_and_code(ScErrorType::Context, ScErrorCode::InvalidAction)
}

/// The account's own error codes, from `packages/accounts/src/smart_account/mod.rs`.
const CONTEXT_RULE_NOT_FOUND: u32 = 3000;
const UNVALIDATED_CONTEXT: u32 = 3002;

#[derive(Debug, PartialEq)]
enum Outcome {
    Done,
    RefusedByPolicy(Error),
    /// Refused by the account before the policy was asked, with the account's error code.
    RefusedByAccount(u32),
    /// Failed in neither the policy nor the account.
    Failed(soroban_sdk::Error),
}

struct Harness {
    env: Env,
    account: Address,
    owner: Address,
    scheduler: Address,
    policy: Address,
    pool: Address,
    messenger: Address,
    vault: VaultClient<'static>,
    nonce: Cell<i64>,
}

impl Harness {
    fn new() -> Self {
        Self::running(None)
    }

    fn running(policy_code: Option<&'static [u8]>) -> Self {
        let env = Env::default();
        env.ledger().set_sequence_number(LEDGER);
        env.ledger().set_timestamp(START);
        let owner = env.register(KeyHolder, ());
        let scheduler = env.register(KeyHolder, ());
        let account = env.register(
            testnet_code(&env, SMART_ACCOUNT),
            (
                vec![&env, Signer::Delegated(owner.clone())],
                Map::<Address, Val>::new(&env),
            ),
        );
        let policy = match policy_code {
            Some(wasm) => env.register(wasm, ()),
            None => env.register(VaultPolicy, ()),
        };

        let usdc_admin = Address::generate(&env);
        let usdc = env
            .register_stellar_asset_contract_v2(usdc_admin.clone())
            .address();
        let pool = env.register(TestPool, (usdc.clone(), 50 * USDC));
        let messenger = env.register(TestMessenger, ());
        let vault = VaultClient::new(
            &env,
            &env.register(
                Vault,
                (Config {
                    owner: account.clone(),
                    pool: pool.clone(),
                    usdc: usdc.clone(),
                    messenger: messenger.clone(),
                    router: Address::generate(&env),
                    collection_wasm: BytesN::from_array(&env, &[0; 32]),
                },),
            ),
        );
        let cash = 1_000 * USDC;
        StellarAssetClient::new(&env, &usdc)
            .mock_auths(&[MockAuth {
                address: &usdc_admin,
                invoke: &MockAuthInvoke {
                    contract: &usdc,
                    fn_name: "mint",
                    args: (vault.address.clone(), cash).into_val(&env),
                    sub_invokes: &[],
                },
            }])
            .mint(&vault.address, &cash);

        Harness {
            env,
            account,
            owner,
            scheduler,
            policy,
            pool,
            messenger,
            vault,
            nonce: Cell::new(0),
        }
    }

    fn next_nonce(&self) -> i64 {
        self.nonce.set(self.nonce.get() + 1);
        self.nonce.get()
    }

    /// Calls `function` on `contract` with the auth entries of `signer` alone signing for the
    /// account under `rule`, and returns the host's own error if it fails.
    fn call_as(
        &self,
        signer: &Address,
        rule: u32,
        contract: &Address,
        function: &str,
        args: Vec<Val>,
    ) -> Result<Val, soroban_sdk::Error> {
        self.call_with_entries(signer, rule, contract, function, args, true)
    }

    fn call_with_entries(
        &self,
        signer: &Address,
        rule: u32,
        contract: &Address,
        function: &str,
        args: Vec<Val>,
        with_signer_entry: bool,
    ) -> Result<Val, soroban_sdk::Error> {
        let env = &self.env;
        let root = invocation(
            contract,
            function,
            args.iter().map(|arg| to_scval(env, arg)).collect(),
        );
        let account_nonce = self.next_nonce();
        let preimage = AuthDigestPreimage {
            account: self.account.clone(),
            signature_payload: signature_payload(env, account_nonce, &root),
            context_rule_ids: vec![env, rule],
        };
        let payload = AuthPayload {
            signers: map![env, (Signer::Delegated(signer.clone()), Bytes::new(env))],
            context_rule_ids: vec![env, rule],
        };
        let mut entries = std::vec![auth_entry(
            &self.account,
            account_nonce,
            to_scval(env, payload),
            root
        )];
        if with_signer_entry {
            entries.push(auth_entry(
                signer,
                self.next_nonce(),
                ScVal::Void,
                invocation(
                    &self.account,
                    "__check_auth",
                    std::vec![to_scval(env, preimage)],
                ),
            ));
        }
        env.set_auths(&entries);
        let result = env.try_invoke_contract::<Val, soroban_sdk::Error>(
            contract,
            &Symbol::new(env, function),
            args,
        );
        match result {
            Ok(Ok(value)) => Ok(value),
            Err(Ok(error)) => Err(error),
            _ => panic!("{function} returned something that is not a value or an error"),
        }
    }

    /// The owner adds a rule scoped to the vault, signed by the scheduler, with `schedule`
    /// installed on it, and gets the rule back from the account.
    fn add_schedule(&self, schedule: Schedule) -> ContextRule {
        let env = &self.env;
        let policies: Map<Address, Val> = map![env, (self.policy.clone(), schedule.into_val(env))];
        let added = self
            .call_as(
                &self.owner,
                OWNER_RULE,
                &self.account,
                "add_context_rule",
                vec![
                    env,
                    ContextRuleType::CallContract(self.vault.address.clone()).into_val(env),
                    String::from_str(env, "schedule").into_val(env),
                    Option::<u32>::None.into_val(env),
                    vec![env, Signer::Delegated(self.scheduler.clone())].into_val(env),
                    policies.into_val(env),
                ],
            )
            .expect("the owner couldn't add the schedule");
        ContextRule::try_from_val(env, &added).expect("the account's rule doesn't decode")
    }

    /// The recovery rule `/start` adds: over calls to the account itself, with one key.
    fn add_recovery(&self) -> (Address, u32) {
        let env = &self.env;
        let key = env.register(KeyHolder, ());
        let added = self
            .call_as(
                &self.owner,
                OWNER_RULE,
                &self.account,
                "add_context_rule",
                self.rule_args(ContextRuleType::CallContract(self.account.clone()), &key),
            )
            .expect("the owner couldn't add the recovery key");
        let rule = ContextRule::try_from_val(env, &added).expect("the rule doesn't decode");
        (key, rule.id)
    }

    fn rule_args(&self, context: ContextRuleType, signer: &Address) -> Vec<Val> {
        let env = &self.env;
        vec![
            env,
            context.into_val(env),
            String::from_str(env, "Passkey").into_val(env),
            Option::<u32>::None.into_val(env),
            vec![env, Signer::Delegated(signer.clone())].into_val(env),
            Map::<Address, Val>::new(env).into_val(env),
        ]
    }

    /// The recovery key alone gives `device` a rule of its own over everything the account does.
    fn recover_onto(&self, device: &Address, (key, rule): &(Address, u32)) -> u32 {
        let env = &self.env;
        let added = self
            .call_as(
                key,
                *rule,
                &self.account,
                "add_context_rule",
                self.rule_args(ContextRuleType::Default, device),
            )
            .expect("the recovery key couldn't add the device");
        ContextRule::try_from_val(env, &added)
            .expect("the rule doesn't decode")
            .id
    }

    /// Adds `device` as a second signer of the first rule and returns its signer id.
    fn join_first_rule(&self, device: &Address) -> u32 {
        let env = &self.env;
        let added = self
            .call_as(
                &self.owner,
                OWNER_RULE,
                &self.account,
                "add_signer",
                vec![
                    env,
                    OWNER_RULE.into_val(env),
                    Signer::Delegated(device.clone()).into_val(env),
                ],
            )
            .expect("the owner couldn't add the device");
        u32::try_from_val(env, &added).expect("the signer id doesn't decode")
    }

    /// `signer` alone takes 10 USDC of the vault's cash out under `rule`.
    fn withdraws_cash(&self, signer: &Address, rule: u32) -> Outcome {
        let env = &self.env;
        let result = self.call_as(
            signer,
            rule,
            &self.vault.address,
            "withdraw_cash",
            vec![env, (10 * USDC).into_val(env)],
        );
        self.outcome(result)
    }

    fn remove_rule(&self, rule: u32) {
        let env = &self.env;
        self.call_as(
            &self.owner,
            OWNER_RULE,
            &self.account,
            "remove_context_rule",
            vec![env, rule.into_val(env)],
        )
        .expect("the owner couldn't remove the rule");
    }

    fn remove_policy(&self, rule: u32, policy_id: u32) {
        let env = &self.env;
        self.call_as(
            &self.owner,
            OWNER_RULE,
            &self.account,
            "remove_policy",
            vec![env, rule.into_val(env), policy_id.into_val(env)],
        )
        .expect("the owner couldn't remove the policy");
    }

    fn recipient(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &[9; 32])
    }

    fn payout_schedule(&self) -> Schedule {
        Schedule::PayOut(PayOutLimits {
            vault: self.vault.address.clone(),
            recipient: self.recipient(),
            domain: BASE_DOMAIN,
            max_amount: 100 * USDC,
            max_fee: USDC,
            period_seconds: MONTH,
            not_before: START,
            scheduler: Signer::Delegated(self.scheduler.clone()),
        })
    }

    fn repay_schedule(&self) -> Schedule {
        Schedule::Repay(RepayLimits {
            vault: self.vault.address.clone(),
            max_amount: 20 * USDC,
            period_seconds: MONTH,
            not_before: START,
            scheduler: Signer::Delegated(self.scheduler.clone()),
        })
    }

    fn payout(&self, amount: i128) -> Payout {
        Payout {
            amount,
            max_fee: 0,
            domain: BASE_DOMAIN,
            recipient: self.recipient(),
            forward: false,
        }
    }

    /// The scheduler alone pays `payout` out of the vault under `rule`.
    fn scheduler_pays(&self, rule: u32, payout: &Payout) -> Outcome {
        self.scheduler_calls(rule, "pay_out", vec![&self.env, payout.into_val(&self.env)])
    }

    /// The scheduler alone calls the vault's `function` under `rule`.
    fn scheduler_calls(&self, rule: u32, function: &str, args: Vec<Val>) -> Outcome {
        let result = self.call_as(&self.scheduler, rule, &self.vault.address, function, args);
        self.outcome(result)
    }

    /// Who refused the last call and why, from the diagnostic events. A refusal by the
    /// policy or the account must reach the caller as the host's authorization failure.
    fn outcome(&self, result: Result<Val, soroban_sdk::Error>) -> Outcome {
        let Err(error) = result else {
            return Outcome::Done;
        };
        let refused = match (self.policy_refusal(), self.account_refusal()) {
            (Some(code), _) => Outcome::RefusedByPolicy(
                Error::try_from(soroban_sdk::Error::from_contract_error(code))
                    .unwrap_or_else(|_| panic!("the policy failed with unknown code {code}")),
            ),
            (None, Some(code)) => Outcome::RefusedByAccount(code),
            (None, None) => return Outcome::Failed(error),
        };
        assert_eq!(
            error,
            auth_refused(),
            "{refused:?} reached the caller as {error:?}"
        );
        refused
    }

    fn burned(&self) -> i128 {
        TokenClient::new(&self.env, &self.vault.config().usdc).balance(&self.messenger)
    }

    fn state(&self, rule: u32) -> Option<ScheduleState> {
        crate::VaultPolicyClient::new(&self.env, &self.policy).schedule(&self.account, &rule)
    }

    /// The contract error `contract` failed with during the last call, read from the
    /// diagnostic events, so a test can tell the policy's refusals from the account's.
    fn refusal(&self, contract: &Address) -> Option<u32> {
        let id = match ScAddress::from(contract) {
            ScAddress::Contract(id) => id,
            _ => panic!("not a contract"),
        };
        self.env
            .host()
            .get_diagnostic_events()
            .unwrap()
            .0
            .iter()
            .filter(|event| event.event.contract_id.as_ref() == Some(&id))
            .find_map(|event| {
                let ContractEventBody::V0(body) = &event.event.body;
                match body.topics.as_slice() {
                    [ScVal::Symbol(name), ScVal::Error(ScError::Contract(code))]
                        if name.as_vec() == b"error" =>
                    {
                        Some(*code)
                    }
                    _ => None,
                }
            })
    }

    fn policy_refusal(&self) -> Option<u32> {
        self.refusal(&self.policy)
    }

    fn account_refusal(&self) -> Option<u32> {
        self.refusal(&self.account)
    }

    fn at(&self, timestamp: u64) -> &Self {
        self.env.ledger().set_timestamp(timestamp);
        self
    }
}

#[test]
fn the_real_account_hands_the_policy_a_rule_it_reads() {
    // #given the deployed account code with one owner
    let h = Harness::new();
    // #when the owner adds a pay_out schedule for the scheduler
    let rule = h.add_schedule(h.payout_schedule());
    // #then the account installed it on a new rule scoped to the vault, and the policy holds it
    assert_eq!(rule.id, OWNER_RULE + 1);
    assert_eq!(
        rule.context_type,
        ContextRuleType::CallContract(h.vault.address.clone())
    );
    assert_eq!(
        rule.signers,
        vec![&h.env, Signer::Delegated(h.scheduler.clone())]
    );
    assert_eq!(rule.policies, vec![&h.env, h.policy.clone()]);
    assert_eq!(
        h.state(rule.id),
        Some(ScheduleState {
            schedule: h.payout_schedule(),
            last_paid: None,
        })
    );
}

#[test]
fn the_scheduler_alone_gets_a_pay_out_through() {
    // #given a pay_out schedule on the real account
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    // #when the scheduler, with no owner signature, pays 25 USDC to the recipient
    let paid = h.scheduler_pays(rule.id, &h.payout(25 * USDC));
    // #then the vault burned it and the policy recorded the payment
    assert_eq!(paid, Outcome::Done);
    assert_eq!(h.burned(), 25 * USDC);
    assert_eq!(h.state(rule.id).and_then(|s| s.last_paid), Some(START));
}

#[test]
fn a_second_pay_out_in_the_period_is_refused() {
    // #given a schedule that paid at START
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    assert_eq!(
        h.scheduler_pays(rule.id, &h.payout(25 * USDC)),
        Outcome::Done
    );
    // #when the scheduler pays again a second before the period ends, then when it ends
    let early = h
        .at(START + MONTH - 1)
        .scheduler_pays(rule.id, &h.payout(25 * USDC));
    let burned_after_early = h.burned();
    let due = h
        .at(START + MONTH)
        .scheduler_pays(rule.id, &h.payout(25 * USDC));
    // #then the early one is refused and burns nothing, and the one on time goes through
    assert_eq!(early, Outcome::RefusedByPolicy(Error::PeriodNotElapsed));
    assert_eq!(burned_after_early, 25 * USDC);
    assert_eq!(due, Outcome::Done);
    assert_eq!(h.burned(), 50 * USDC);
}

#[test]
fn a_pay_out_over_the_cap_is_refused() {
    // #given a schedule capped at 100 USDC
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    // #when the scheduler pays 100 USDC and the smallest CCTP unit more
    let result = h.scheduler_pays(rule.id, &h.payout(100 * USDC + 10));
    // #then it is refused and nothing is burned
    assert_eq!(result, Outcome::RefusedByPolicy(Error::AmountOverCap));
    assert_eq!(h.burned(), 0);
}

#[test]
fn a_pay_out_to_another_recipient_is_refused() {
    // #given a schedule for one recipient
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    let mut payout = h.payout(25 * USDC);
    payout.recipient = BytesN::from_array(&h.env, &[8; 32]);
    // #when the scheduler pays someone else
    let result = h.scheduler_pays(rule.id, &payout);
    // #then it is refused and nothing is burned
    assert_eq!(result, Outcome::RefusedByPolicy(Error::WrongRecipient));
    assert_eq!(h.burned(), 0);
}

#[test]
fn a_pay_out_before_not_before_is_refused() {
    // #given a schedule that opens at START
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    // #when the scheduler pays a second earlier
    let result = h
        .at(START - 1)
        .scheduler_pays(rule.id, &h.payout(25 * USDC));
    // #then it is refused
    assert_eq!(result, Outcome::RefusedByPolicy(Error::TooEarly));
    assert_eq!(h.burned(), 0);
}

#[test]
fn another_vault_function_is_refused() {
    // #given a pay_out schedule
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    let env = &h.env;
    // #when the scheduler withdraws the vault's cash, repays, pauses it and borrows to pay out
    let attempts = [
        ("withdraw_cash", vec![env, (10 * USDC).into_val(env)]),
        ("repay", vec![env, (10 * USDC).into_val(env)]),
        ("set_paused", vec![env, true.into_val(env)]),
        (
            "borrow_and_pay_out",
            vec![env, USDC.into_val(env), h.payout(USDC).into_val(env)],
        ),
    ];
    // #then the policy refuses every one, and the vault's cash and the record are untouched
    for (function, args) in attempts {
        assert_eq!(
            h.scheduler_calls(rule.id, function, args),
            Outcome::RefusedByPolicy(Error::WrongFunction),
            "{function} was not refused as another function"
        );
    }
    let usdc = h.vault.config().usdc;
    assert_eq!(
        TokenClient::new(env, &usdc).balance(&h.vault.address),
        1_000 * USDC
    );
    assert_eq!(h.state(rule.id).and_then(|s| s.last_paid), None);
}

#[test]
fn the_schedule_rule_cannot_change_the_account() {
    // #given a pay_out schedule
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    // #when the scheduler uses the rule to remove the owner's rule from the account
    let result = h.call_as(
        &h.scheduler,
        rule.id,
        &h.account,
        "remove_context_rule",
        vec![&h.env, OWNER_RULE.into_val(&h.env)],
    );
    // #then the account refuses it, since the rule only covers the vault, and both rules stay
    assert_eq!(
        h.outcome(result),
        Outcome::RefusedByAccount(UNVALIDATED_CONTEXT)
    );
    let rules: u32 = h.env.invoke_contract(
        &h.account,
        &Symbol::new(&h.env, "get_context_rules_count"),
        Vec::new(&h.env),
    );
    assert_eq!(rules, 2);
}

#[test]
fn the_scheduler_cannot_use_the_owners_rule() {
    // #given a pay_out schedule
    let h = Harness::new();
    h.add_schedule(h.payout_schedule());
    // #when the scheduler signs a payment under the owner's rule instead
    let result = h.scheduler_pays(OWNER_RULE, &h.payout(25 * USDC));
    // #then the account refuses it: that rule has no policy, so it needs every one of its
    // signers, and the owner didn't sign
    assert_eq!(result, Outcome::RefusedByAccount(UNVALIDATED_CONTEXT));
    assert_eq!(h.burned(), 0);
}

#[test]
fn a_pay_out_without_the_schedulers_own_entry_is_refused() {
    // #given a pay_out schedule
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    // #when a payment names the scheduler but carries no entry from the scheduler
    let result = h.call_with_entries(
        &h.scheduler,
        rule.id,
        &h.vault.address,
        "pay_out",
        vec![&h.env, h.payout(25 * USDC).into_val(&h.env)],
        false,
    );
    // #then it fails before the policy is asked: naming the scheduler is not its signature
    assert!(
        result.is_err(),
        "a payment with no scheduler signature went through"
    );
    assert_eq!(h.policy_refusal(), None);
    assert_eq!(h.burned(), 0);
}

#[test]
fn after_the_owner_removes_the_rule_the_scheduler_is_refused() {
    // #given a schedule that paid once
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    assert_eq!(
        h.scheduler_pays(rule.id, &h.payout(25 * USDC)),
        Outcome::Done
    );
    // #when the owner removes the rule, and a period later the scheduler pays again
    h.remove_rule(rule.id);
    let result = h
        .at(START + MONTH)
        .scheduler_pays(rule.id, &h.payout(25 * USDC));
    // #then the account refuses it, as the rule is gone, and so is the policy's record
    assert_eq!(result, Outcome::RefusedByAccount(CONTEXT_RULE_NOT_FOUND));
    assert_eq!(h.burned(), 25 * USDC);
    assert_eq!(h.state(rule.id), None);
}

/// Revoking must remove the whole rule. Removing only the policy leaves the scheduler a plain
/// signer of a rule scoped to the vault, and a rule without policies needs nothing but its
/// signers, so the scheduler alone could then call any vault function with any arguments.
#[test]
fn removing_only_the_policy_would_leave_the_scheduler_unrestricted() {
    // #given a pay_out schedule capped at 100 USDC to one recipient
    let h = Harness::new();
    let rule = h.add_schedule(h.payout_schedule());
    // #when the owner removes the policy but keeps the rule
    h.remove_policy(rule.id, rule.policy_ids.get(0).unwrap());
    let mut payout = h.payout(500 * USDC);
    payout.recipient = BytesN::from_array(&h.env, &[8; 32]);
    let paid = h.scheduler_pays(rule.id, &payout);
    // #then the scheduler alone can pay 500 USDC to anyone
    assert_eq!(paid, Outcome::Done);
    assert_eq!(h.burned(), 500 * USDC);
    assert_eq!(h.state(rule.id), None);
}

#[test]
fn the_scheduler_alone_repays_within_the_cap() {
    // #given a repay schedule capped at 20 USDC, on a vault owing 50
    let h = Harness::new();
    let rule = h.add_schedule(h.repay_schedule());
    let env = &h.env;
    // #when the scheduler alone repays 21 USDC, then 20, then 20 again a day later
    let over = h.scheduler_calls(rule.id, "repay", vec![env, (21 * USDC).into_val(env)]);
    let within = h.scheduler_calls(rule.id, "repay", vec![env, (20 * USDC).into_val(env)]);
    let again = h.at(START + 24 * 60 * 60).scheduler_calls(
        rule.id,
        "repay",
        vec![env, (20 * USDC).into_val(env)],
    );
    // #then only the repayment within the cap went through, once in the period
    assert_eq!(over, Outcome::RefusedByPolicy(Error::AmountOverCap));
    assert_eq!(within, Outcome::Done);
    assert_eq!(again, Outcome::RefusedByPolicy(Error::PeriodNotElapsed));
    assert_eq!(TestPoolClient::new(env, &h.pool).debt(), 30 * USDC);
}

#[test]
fn the_release_build_behaves_the_same_under_the_real_account() {
    // #given the policy as built for the network, installed on the real account
    let h = Harness::running(Some(built_policy()));
    let rule = h.add_schedule(h.payout_schedule());
    // #when the scheduler pays, pays again too soon, pays over the cap a period later,
    // calls another function, and pays after the owner removed the rule
    let first = h.scheduler_pays(rule.id, &h.payout(25 * USDC));
    let too_soon = h.scheduler_pays(rule.id, &h.payout(25 * USDC));
    let over_cap = h
        .at(START + MONTH)
        .scheduler_pays(rule.id, &h.payout(100 * USDC + 10));
    let other = h.scheduler_calls(
        rule.id,
        "withdraw_cash",
        vec![&h.env, USDC.into_val(&h.env)],
    );
    h.remove_rule(rule.id);
    let revoked = h.scheduler_pays(rule.id, &h.payout(25 * USDC));
    // #then only the first went through, and each refusal has the same reason as natively
    assert_eq!(first, Outcome::Done);
    assert_eq!(too_soon, Outcome::RefusedByPolicy(Error::PeriodNotElapsed));
    assert_eq!(over_cap, Outcome::RefusedByPolicy(Error::AmountOverCap));
    assert_eq!(other, Outcome::RefusedByPolicy(Error::WrongFunction));
    assert_eq!(revoked, Outcome::RefusedByAccount(CONTEXT_RULE_NOT_FOUND));
    assert_eq!(h.burned(), 25 * USDC);
}

#[test]
fn a_device_added_by_the_recovery_key_moves_vault_cash_alone() {
    // #given an account whose recovery key put a new device on a rule of its own
    let h = Harness::new();
    let recovery = h.add_recovery();
    let device = h.env.register(KeyHolder, ());
    let rule = h.recover_onto(&device, &recovery);
    // #when the new device alone withdraws vault cash
    let moved = h.withdraws_cash(&device, rule);
    // #then it goes through
    assert_eq!(moved, Outcome::Done);
}

#[test]
fn the_first_device_still_signs_alone_after_a_recovery() {
    // #given an account whose recovery key put a new device on a rule of its own
    let h = Harness::new();
    let recovery = h.add_recovery();
    let device = h.env.register(KeyHolder, ());
    h.recover_onto(&device, &recovery);
    // #when the device the account was made with withdraws vault cash alone
    let moved = h.withdraws_cash(&h.owner, OWNER_RULE);
    // #then it goes through
    assert_eq!(moved, Outcome::Done);
}

#[test]
fn a_device_joined_to_the_first_rule_leaves_neither_able_to_sign_alone() {
    // #given a second device added as a signer of the first rule, which has no policy
    let h = Harness::new();
    let device = h.env.register(KeyHolder, ());
    h.join_first_rule(&device);
    // #when each device withdraws alone
    let alone = [&device, &h.owner].map(|signer| h.withdraws_cash(signer, OWNER_RULE));
    // #then the account refuses both, since it wants every signer of a rule with no policy
    let refused = || Outcome::RefusedByAccount(UNVALIDATED_CONTEXT);
    assert_eq!(alone, [refused(), refused()]);
}

#[test]
fn the_recovery_key_separates_two_devices_that_share_the_first_rule() {
    // #given two devices sharing the first rule
    let h = Harness::new();
    let recovery = h.add_recovery();
    let device = h.env.register(KeyHolder, ());
    let signer_id = h.join_first_rule(&device);
    // #when the recovery key gives the second its own rule and takes it off the first
    let rule = h.recover_onto(&device, &recovery);
    h.call_as(
        &recovery.0,
        recovery.1,
        &h.account,
        "remove_signer",
        vec![
            &h.env,
            OWNER_RULE.into_val(&h.env),
            signer_id.into_val(&h.env),
        ],
    )
    .expect("the recovery key couldn't take the device off the first rule");
    // #then each signs alone again
    assert_eq!(
        [
            h.withdraws_cash(&device, rule),
            h.withdraws_cash(&h.owner, OWNER_RULE)
        ],
        [Outcome::Done, Outcome::Done]
    );
}
