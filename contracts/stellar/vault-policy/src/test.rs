//! The policy called directly, the way the smart account calls it. `test_account.rs` runs it
//! under the deployed account code.

extern crate std;

use crate::{
    ContextRule, ContextRuleType, Error, PayOutLimits, Payout, RepayLimits, Schedule,
    ScheduleInstalled, ScheduleState, ScheduleUninstalled, ScheduleUsed, Signer, VaultPolicy,
    VaultPolicyClient,
};
use soroban_sdk::{
    auth::{
        Context, ContractContext, ContractExecutable, CreateContractHostFnContext,
        CreateContractWithConstructorHostFnContext,
    },
    map,
    testutils::{
        storage::{Instance as _, Persistent as _},
        Address as _, AuthorizedFunction, Events, Ledger, MockAuth, MockAuthInvoke,
    },
    vec,
    xdr::{ScErrorCode, ScErrorType},
    Address, BytesN, Env, IntoVal, Map, String, Symbol, Val, Vec,
};

const USDC: i128 = 10_000_000;
const BASE_DOMAIN: u32 = 6;
const DAY: u64 = 24 * 60 * 60;
const MONTH: u64 = 30 * DAY;
/// The ledger time the tests start at, with the first payment allowed from then on.
const START: u64 = 1_800_000_000;
const MAX_AMOUNT: i128 = 100 * USDC;
const MAX_FEE: i128 = USDC;
const RULE: u32 = 1;

pub(crate) struct Setup {
    pub env: Env,
    pub policy: VaultPolicyClient<'static>,
    pub account: Address,
    pub vault: Address,
    pub scheduler: Signer,
}

impl Setup {
    pub fn new() -> Self {
        let env = Env::default();
        env.mock_all_auths();
        env.ledger().set_timestamp(START);
        let policy = VaultPolicyClient::new(&env, &env.register(VaultPolicy, ()));
        Setup {
            account: Address::generate(&env),
            vault: Address::generate(&env),
            scheduler: Signer::Delegated(Address::generate(&env)),
            policy,
            env,
        }
    }

    /// A rule scoped to the vault, signed by the scheduler, carrying this policy.
    pub fn rule(&self, id: u32) -> ContextRule {
        self.rule_for(id, ContextRuleType::CallContract(self.vault.clone()))
    }

    pub fn rule_for(&self, id: u32, context_type: ContextRuleType) -> ContextRule {
        ContextRule {
            id,
            context_type,
            name: String::from_str(&self.env, "schedule"),
            signers: vec![&self.env, self.scheduler.clone()],
            signer_ids: vec![&self.env, 0],
            policies: vec![&self.env, self.policy.address.clone()],
            policy_ids: vec![&self.env, 0],
            valid_until: None,
        }
    }

    pub fn recipient(&self) -> BytesN<32> {
        BytesN::from_array(&self.env, &[9; 32])
    }

    pub fn payout_limits(&self) -> PayOutLimits {
        PayOutLimits {
            vault: self.vault.clone(),
            recipient: self.recipient(),
            domain: BASE_DOMAIN,
            max_amount: MAX_AMOUNT,
            max_fee: MAX_FEE,
            period_seconds: MONTH,
            not_before: START,
            scheduler: self.scheduler.clone(),
        }
    }

    pub fn repay_limits(&self) -> RepayLimits {
        RepayLimits {
            vault: self.vault.clone(),
            max_amount: MAX_AMOUNT,
            period_seconds: MONTH,
            not_before: START,
            scheduler: self.scheduler.clone(),
        }
    }

    /// Installs `schedule` for rule `RULE` of the account.
    pub fn install(&self, schedule: Schedule) {
        self.policy
            .install(&schedule, &self.rule(RULE), &self.account);
    }

    pub fn payout(&self, amount: i128, max_fee: i128) -> Payout {
        Payout {
            amount,
            max_fee,
            domain: BASE_DOMAIN,
            recipient: self.recipient(),
            forward: true,
        }
    }

    pub fn call(&self, contract: &Address, function: &str, args: Vec<Val>) -> Context {
        Context::Contract(ContractContext {
            contract: contract.clone(),
            fn_name: Symbol::new(&self.env, function),
            args,
        })
    }

    pub fn pay_out_call(&self, payout: &Payout) -> Context {
        self.call(
            &self.vault,
            "pay_out",
            vec![&self.env, payout.into_val(&self.env)],
        )
    }

    pub fn repay_call(&self, amount: i128) -> Context {
        self.call(
            &self.vault,
            "repay",
            vec![&self.env, amount.into_val(&self.env)],
        )
    }

    /// Enforces `context` under rule `RULE`, with only the scheduler authenticated.
    pub fn try_enforce(&self, context: &Context) -> Result<(), Error> {
        self.try_enforce_signed(context, vec![&self.env, self.scheduler.clone()])
    }

    pub fn try_enforce_signed(&self, context: &Context, signers: Vec<Signer>) -> Result<(), Error> {
        match self
            .policy
            .try_enforce(context, &signers, &self.rule(RULE), &self.account)
        {
            Ok(Ok(())) => Ok(()),
            Err(Ok(error)) => Err(policy_error(error)),
            other => panic!("enforce returned something that is not unit or an error: {other:?}"),
        }
    }

    pub fn try_install(&self, schedule: &Schedule, rule: &ContextRule) -> Result<(), Error> {
        match self.policy.try_install(schedule, rule, &self.account) {
            Ok(Ok(())) => Ok(()),
            Err(Ok(error)) => Err(policy_error(error)),
            other => panic!("install returned something that is not unit or an error: {other:?}"),
        }
    }

    pub fn state(&self, rule: u32) -> Option<ScheduleState> {
        self.policy.schedule(&self.account, &rule)
    }

    pub fn last_paid(&self) -> Option<u64> {
        self.state(RULE).expect("no schedule").last_paid
    }

    pub fn at(&self, timestamp: u64) -> &Self {
        self.env.ledger().set_timestamp(timestamp);
        self
    }

    fn policy_events(&self) -> std::vec::Vec<soroban_sdk::xdr::ContractEvent> {
        self.env
            .events()
            .all()
            .filter_by_contract(&self.policy.address)
            .events()
            .to_vec()
    }

    fn event(&self, event: impl soroban_sdk::Event) -> soroban_sdk::xdr::ContractEvent {
        event.to_xdr(&self.env, &self.policy.address)
    }

    /// Calls the policy with only `signer`'s authorization mocked, and returns the host's
    /// own error if it fails.
    fn call_signed_by(
        &self,
        signer: &Address,
        function: &str,
        args: Vec<Val>,
    ) -> Result<(), soroban_sdk::Error> {
        self.env.mock_auths(&[MockAuth {
            address: signer,
            invoke: &MockAuthInvoke {
                contract: &self.policy.address,
                fn_name: function,
                args: args.clone(),
                sub_invokes: &[],
            },
        }]);
        let result = self.env.try_invoke_contract::<(), soroban_sdk::Error>(
            &self.policy.address,
            &Symbol::new(&self.env, function),
            args,
        );
        self.env.mock_all_auths();
        match result {
            Ok(Ok(())) => Ok(()),
            Err(Ok(error)) => Err(error),
            _ => panic!("{function} returned something that is not unit or an error"),
        }
    }

    /// Asserts that `function` refuses a stranger's signature, then that the same call goes
    /// through signed by the account, and that the account is the one address it asked for.
    fn assert_account_only(&self, function: &str, args: Vec<Val>) {
        let stranger = Address::generate(&self.env);
        assert_eq!(
            self.call_signed_by(&stranger, function, args.clone()),
            Err(soroban_sdk::Error::from_type_and_code(
                ScErrorType::Context,
                ScErrorCode::InvalidAction
            )),
            "{function} accepted a stranger's signature"
        );

        assert_eq!(self.call_signed_by(&self.account, function, args), Ok(()));
        let (signer, invocation) = self.env.auths().first().cloned().expect("nobody signed");
        assert_eq!(signer, self.account, "{function} did not ask the account");
        match invocation.function {
            AuthorizedFunction::Contract((contract, name, _)) => {
                assert_eq!(contract, self.policy.address);
                assert_eq!(name, Symbol::new(&self.env, function));
            }
            _ => panic!("{function} asked for the wrong authorization"),
        }
    }
}

/// The policy's own error behind a failed call. Any other failure, such as a host error,
/// fails the test.
fn policy_error(error: soroban_sdk::Error) -> Error {
    Error::try_from(error)
        .unwrap_or_else(|_| panic!("failed outside the policy's errors: {error:?}"))
}

fn pay_out_installed() -> Setup {
    let s = Setup::new();
    s.install(Schedule::PayOut(s.payout_limits()));
    s
}

fn repay_installed() -> Setup {
    let s = Setup::new();
    s.install(Schedule::Repay(s.repay_limits()));
    s
}

/// A `Sale` as the vault takes it, for calls the policy must refuse before reading it.
fn sale(env: &Env) -> Map<Symbol, Val> {
    map![
        env,
        (Symbol::new(env, "amount"), USDC.into_val(env)),
        (
            Symbol::new(env, "asset"),
            Address::generate(env).into_val(env)
        ),
        (Symbol::new(env, "min_out"), USDC.into_val(env)),
    ]
}

/// A vault `Rule`, for calls the policy must refuse before reading it.
fn vault_rule(env: &Env) -> Map<Symbol, Val> {
    map![
        env,
        (Symbol::new(env, "max_repay"), 0i128.into_val(env)),
        (Symbol::new(env, "repay_bps"), 0u32.into_val(env)),
        (Symbol::new(env, "reserve_bps"), 0u32.into_val(env)),
    ]
}

/// Asserts that, under a pay_out schedule, the scheduler can't call the vault's `function`.
fn assert_pay_out_schedule_refuses(function: &str, args: impl Fn(&Setup) -> Vec<Val>) {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the scheduler calls another vault function
    let result = s.try_enforce(&s.call(&s.vault, function, args(&s)));
    // #then it is refused and nothing is recorded
    assert_eq!(
        result,
        Err(Error::WrongFunction),
        "{function} was let through"
    );
    assert_eq!(s.last_paid(), None);
}

// Payments let through.

#[test]
fn pay_out_within_every_limit_is_let_through_and_recorded() {
    // #given a pay_out schedule open from START
    let s = pay_out_installed();
    // #when the scheduler alone pays the cap with the most fee allowed
    let result = s.try_enforce(&s.pay_out_call(&s.payout(MAX_AMOUNT, MAX_FEE)));
    let events = s.policy_events();
    // #then it is let through, its time is recorded and the policy says so
    assert_eq!(result, Ok(()));
    assert_eq!(s.last_paid(), Some(START));
    assert_eq!(
        events,
        std::vec![s.event(ScheduleUsed {
            smart_account: s.account.clone(),
            context_rule_id: RULE,
            amount: MAX_AMOUNT,
            paid_at: START,
        })]
    );
}

#[test]
fn repay_within_the_cap_is_let_through_and_recorded() {
    // #given a repay schedule open from START
    let s = repay_installed();
    // #when the scheduler alone repays the cap
    let result = s.try_enforce(&s.repay_call(MAX_AMOUNT));
    let events = s.policy_events();
    // #then it is let through and its time is recorded
    assert_eq!(result, Ok(()));
    assert_eq!(s.last_paid(), Some(START));
    assert_eq!(
        events,
        std::vec![s.event(ScheduleUsed {
            smart_account: s.account.clone(),
            context_rule_id: RULE,
            amount: MAX_AMOUNT,
            paid_at: START,
        })]
    );
}

#[test]
fn one_payment_is_let_through_every_period() {
    // #given a pay_out schedule that paid at START
    let s = pay_out_installed();
    s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0))).unwrap();
    // #when the scheduler pays again exactly one period later, and once more two later
    let second = s
        .at(START + MONTH)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    let third = s
        .at(START + 2 * MONTH)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then both are let through, and the record moves with them
    assert_eq!((second, third), (Ok(()), Ok(())));
    assert_eq!(s.last_paid(), Some(START + 2 * MONTH));
}

#[test]
fn a_late_payment_starts_the_next_period_from_when_it_was_made() {
    // #given a schedule that paid ten days late
    let s = pay_out_installed();
    s.at(START + 10 * DAY)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)))
        .unwrap();
    // #when the scheduler pays one period after START, and then one after the late payment
    let early = s
        .at(START + MONTH)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    let due = s
        .at(START + 10 * DAY + MONTH)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then the period counts from the late payment, so missed time never adds up
    assert_eq!(early, Err(Error::PeriodNotElapsed));
    assert_eq!(due, Ok(()));
}

#[test]
fn forward_is_not_checked() {
    for forward in [true, false] {
        // #given a pay_out schedule
        let s = pay_out_installed();
        let mut payout = s.payout(USDC, 0);
        payout.forward = forward;
        // #when the scheduler pays with or without Circle's forwarding
        let result = s.try_enforce(&s.pay_out_call(&payout));
        // #then both are let through: the recipient gets the payment either way
        assert_eq!(result, Ok(()), "forward = {forward} was refused");
    }
}

#[test]
fn a_zero_fee_cap_lets_through_payments_with_no_fee() {
    // #given a schedule that allows no fee at all
    let s = Setup::new();
    s.install(Schedule::PayOut(PayOutLimits {
        max_fee: 0,
        ..s.payout_limits()
    }));
    // #when the scheduler pays with no fee, and then with one unit of fee
    let free = s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    let paid = s
        .at(START + MONTH)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 1)));
    // #then only the payment with no fee is let through
    assert_eq!(free, Ok(()));
    assert_eq!(paid, Err(Error::FeeOverCap));
}

#[test]
fn the_scheduler_is_let_through_beside_other_signers() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let owner = Signer::Delegated(Address::generate(&s.env));
    // #when the owner signs as well as the scheduler
    let result = s.try_enforce_signed(
        &s.pay_out_call(&s.payout(USDC, 0)),
        vec![&s.env, owner, s.scheduler.clone()],
    );
    // #then it is let through
    assert_eq!(result, Ok(()));
}

// What enforce refuses: the call.

#[test]
fn a_call_to_another_contract_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let other = Address::generate(&s.env);
    // #when the scheduler calls pay_out on another contract with a valid payout
    let result = s.try_enforce(&s.call(
        &other,
        "pay_out",
        vec![&s.env, s.payout(USDC, 0).into_val(&s.env)],
    ));
    // #then it is refused
    assert_eq!(result, Err(Error::WrongContract));
}

#[test]
fn creating_a_contract_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when what's authorized is a contract deployment
    let result = s.try_enforce(&Context::CreateContractHostFn(
        CreateContractHostFnContext {
            executable: ContractExecutable::Wasm(BytesN::from_array(&s.env, &[1; 32])),
            salt: BytesN::from_array(&s.env, &[2; 32]),
        },
    ));
    // #then it is refused
    assert_eq!(result, Err(Error::NotAContractCall));
}

#[test]
fn creating_a_contract_with_constructor_arguments_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when what's authorized is a deployment with constructor arguments
    let result = s.try_enforce(&Context::CreateContractWithCtorHostFn(
        CreateContractWithConstructorHostFnContext {
            executable: ContractExecutable::Wasm(BytesN::from_array(&s.env, &[1; 32])),
            salt: BytesN::from_array(&s.env, &[2; 32]),
            constructor_args: vec![&s.env, s.account.into_val(&s.env)],
        },
    ));
    // #then it is refused
    assert_eq!(result, Err(Error::NotAContractCall));
}

#[test]
fn borrow_and_pay_out_is_refused() {
    assert_pay_out_schedule_refuses("borrow_and_pay_out", |s| {
        vec![
            &s.env,
            USDC.into_val(&s.env),
            s.payout(USDC, 0).into_val(&s.env),
        ]
    });
}

#[test]
fn sell_and_pay_out_is_refused() {
    assert_pay_out_schedule_refuses("sell_and_pay_out", |s| {
        vec![
            &s.env,
            sale(&s.env).into_val(&s.env),
            0i128.into_val(&s.env),
            s.payout(USDC, 0).into_val(&s.env),
        ]
    });
}

#[test]
fn withdraw_is_refused() {
    assert_pay_out_schedule_refuses("withdraw", |s| {
        vec![
            &s.env,
            Address::generate(&s.env).into_val(&s.env),
            USDC.into_val(&s.env),
        ]
    });
}

#[test]
fn withdraw_cash_is_refused() {
    assert_pay_out_schedule_refuses("withdraw_cash", |s| vec![&s.env, USDC.into_val(&s.env)]);
}

#[test]
fn set_rule_is_refused() {
    assert_pay_out_schedule_refuses("set_rule", |s| {
        vec![&s.env, vault_rule(&s.env).into_val(&s.env)]
    });
}

#[test]
fn set_paused_is_refused() {
    assert_pay_out_schedule_refuses("set_paused", |s| vec![&s.env, true.into_val(&s.env)]);
}

#[test]
fn repay_is_refused_under_a_pay_out_schedule() {
    assert_pay_out_schedule_refuses("repay", |s| vec![&s.env, USDC.into_val(&s.env)]);
}

#[test]
fn pay_out_is_refused_under_a_repay_schedule() {
    // #given a repay schedule
    let s = repay_installed();
    // #when the scheduler pays out instead
    let result = s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then it is refused
    assert_eq!(result, Err(Error::WrongFunction));
}

#[test]
fn borrow_is_refused_under_a_repay_schedule() {
    // #given a repay schedule
    let s = repay_installed();
    // #when the scheduler borrows instead
    let result = s.try_enforce(&s.call(&s.vault, "borrow", vec![&s.env, USDC.into_val(&s.env)]));
    // #then it is refused
    assert_eq!(result, Err(Error::WrongFunction));
}

// What enforce refuses: the signers.

#[test]
fn a_call_nobody_signed_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the account authenticated no signer for the rule
    let result = s.try_enforce_signed(&s.pay_out_call(&s.payout(USDC, 0)), Vec::new(&s.env));
    // #then it is refused
    assert_eq!(result, Err(Error::SchedulerNotAuthenticated));
}

#[test]
fn a_call_only_another_signer_signed_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let other = Signer::Delegated(Address::generate(&s.env));
    // #when another of the rule's signers signs without the scheduler
    let result = s.try_enforce_signed(&s.pay_out_call(&s.payout(USDC, 0)), vec![&s.env, other]);
    // #then it is refused
    assert_eq!(result, Err(Error::SchedulerNotAuthenticated));
}

// What enforce refuses: the arguments.

#[test]
fn pay_out_without_arguments_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the call carries no argument
    let result = s.try_enforce(&s.call(&s.vault, "pay_out", Vec::new(&s.env)));
    // #then it is refused
    assert_eq!(result, Err(Error::InvalidArguments));
}

#[test]
fn pay_out_with_two_arguments_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let payout = s.payout(USDC, 0).into_val(&s.env);
    // #when the call carries the payout twice
    let result = s.try_enforce(&s.call(&s.vault, "pay_out", vec![&s.env, payout, payout]));
    // #then it is refused
    assert_eq!(result, Err(Error::InvalidArguments));
}

#[test]
fn pay_out_with_an_amount_for_its_argument_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the argument is a bare amount rather than a payout
    let result = s.try_enforce(&s.call(&s.vault, "pay_out", vec![&s.env, USDC.into_val(&s.env)]));
    // #then it is refused
    assert_eq!(result, Err(Error::InvalidArguments));
}

#[test]
fn pay_out_with_a_payout_missing_a_field_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let partial: Map<Symbol, Val> = map![
        &s.env,
        (Symbol::new(&s.env, "amount"), USDC.into_val(&s.env)),
        (Symbol::new(&s.env, "domain"), BASE_DOMAIN.into_val(&s.env)),
        (
            Symbol::new(&s.env, "recipient"),
            s.recipient().into_val(&s.env)
        ),
    ];
    // #when the argument is a map without every field of a payout
    let result =
        s.try_enforce(&s.call(&s.vault, "pay_out", vec![&s.env, partial.into_val(&s.env)]));
    // #then it is refused, and nothing is recorded
    assert_eq!(result, Err(Error::InvalidArguments));
    assert_eq!(s.last_paid(), None);
}

#[test]
fn repay_with_a_payout_for_its_argument_is_refused() {
    // #given a repay schedule
    let s = repay_installed();
    // #when the argument is a payout rather than an amount
    let result = s.try_enforce(&s.call(
        &s.vault,
        "repay",
        vec![&s.env, s.payout(USDC, 0).into_val(&s.env)],
    ));
    // #then it is refused
    assert_eq!(result, Err(Error::InvalidArguments));
}

#[test]
fn repay_with_two_arguments_is_refused() {
    // #given a repay schedule
    let s = repay_installed();
    // #when the call carries two amounts
    let result = s.try_enforce(&s.call(
        &s.vault,
        "repay",
        vec![&s.env, USDC.into_val(&s.env), USDC.into_val(&s.env)],
    ));
    // #then it is refused
    assert_eq!(result, Err(Error::InvalidArguments));
}

// What enforce refuses: the payout.

#[test]
fn a_payment_to_another_recipient_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let mut payout = s.payout(USDC, 0);
    payout.recipient = BytesN::from_array(&s.env, &[8; 32]);
    // #when the payout goes to someone else
    let result = s.try_enforce(&s.pay_out_call(&payout));
    // #then it is refused
    assert_eq!(result, Err(Error::WrongRecipient));
}

#[test]
fn a_payment_to_another_domain_is_refused() {
    // #given a pay_out schedule for Base
    let s = pay_out_installed();
    let mut payout = s.payout(USDC, 0);
    payout.domain = 0;
    // #when the payout goes to the same recipient on Ethereum
    let result = s.try_enforce(&s.pay_out_call(&payout));
    // #then it is refused
    assert_eq!(result, Err(Error::WrongDomain));
}

#[test]
fn a_payment_above_the_cap_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the payout is one unit above the cap
    let result = s.try_enforce(&s.pay_out_call(&s.payout(MAX_AMOUNT + 1, 0)));
    // #then it is refused
    assert_eq!(result, Err(Error::AmountOverCap));
}

#[test]
fn a_payment_of_nothing_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the payout is for zero
    let result = s.try_enforce(&s.pay_out_call(&s.payout(0, 0)));
    // #then it is refused
    assert_eq!(result, Err(Error::AmountNotPositive));
}

#[test]
fn a_negative_payment_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the payout is for less than zero
    let result = s.try_enforce(&s.pay_out_call(&s.payout(-USDC, 0)));
    // #then it is refused
    assert_eq!(result, Err(Error::AmountNotPositive));
}

#[test]
fn a_fee_above_the_cap_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the payout allows one unit more fee than the cap
    let result = s.try_enforce(&s.pay_out_call(&s.payout(USDC, MAX_FEE + 1)));
    // #then it is refused
    assert_eq!(result, Err(Error::FeeOverCap));
}

#[test]
fn a_negative_fee_is_refused() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    // #when the payout's fee limit is below zero
    let result = s.try_enforce(&s.pay_out_call(&s.payout(USDC, -1)));
    // #then it is refused
    assert_eq!(result, Err(Error::FeeNegative));
}

// What enforce refuses: the repayment.

#[test]
fn a_repayment_above_the_cap_is_refused() {
    // #given a repay schedule
    let s = repay_installed();
    // #when the scheduler asks to repay one unit above the cap
    let result = s.try_enforce(&s.repay_call(MAX_AMOUNT + 1));
    // #then it is refused
    assert_eq!(result, Err(Error::AmountOverCap));
}

#[test]
fn a_repayment_of_nothing_is_refused() {
    // #given a repay schedule
    let s = repay_installed();
    // #when the scheduler asks to repay zero
    let result = s.try_enforce(&s.repay_call(0));
    // #then it is refused
    assert_eq!(result, Err(Error::AmountNotPositive));
}

#[test]
fn a_negative_repayment_is_refused() {
    // #given a repay schedule
    let s = repay_installed();
    // #when the scheduler asks to repay less than zero
    let result = s.try_enforce(&s.repay_call(-1));
    // #then it is refused
    assert_eq!(result, Err(Error::AmountNotPositive));
}

// What enforce refuses: the time.

#[test]
fn a_payment_before_not_before_is_refused() {
    // #given a schedule open from START
    let s = pay_out_installed();
    // #when the scheduler pays one second before
    let result = s
        .at(START - 1)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then it is refused, and nothing is recorded
    assert_eq!(result, Err(Error::TooEarly));
    assert_eq!(s.last_paid(), None);
}

#[test]
fn a_repayment_before_not_before_is_refused() {
    // #given a repay schedule open from START
    let s = repay_installed();
    // #when the scheduler repays one second before
    let result = s.at(START - 1).try_enforce(&s.repay_call(USDC));
    // #then it is refused
    assert_eq!(result, Err(Error::TooEarly));
}

#[test]
fn a_second_payment_in_the_same_ledger_is_refused() {
    // #given a schedule that just paid
    let s = pay_out_installed();
    s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0))).unwrap();
    // #when the scheduler pays again at the same time
    let result = s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then it is refused, and the first payment's time stays recorded
    assert_eq!(result, Err(Error::PeriodNotElapsed));
    assert_eq!(s.last_paid(), Some(START));
}

#[test]
fn a_payment_one_second_before_the_period_ends_is_refused() {
    // #given a schedule that paid at START
    let s = pay_out_installed();
    s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0))).unwrap();
    // #when the scheduler pays again one second short of a period
    let result = s
        .at(START + MONTH - 1)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then it is refused
    assert_eq!(result, Err(Error::PeriodNotElapsed));
}

#[test]
fn a_second_repayment_in_the_period_is_refused() {
    // #given a repay schedule that just repaid
    let s = repay_installed();
    s.try_enforce(&s.repay_call(USDC)).unwrap();
    // #when the scheduler repays again a day later
    let result = s.at(START + DAY).try_enforce(&s.repay_call(USDC));
    // #then it is refused
    assert_eq!(result, Err(Error::PeriodNotElapsed));
}

#[test]
fn a_period_that_would_end_past_the_last_timestamp_refuses_the_next_payment() {
    // #given a schedule that paid ten seconds before the largest timestamp
    let s = Setup::new();
    s.install(Schedule::PayOut(PayOutLimits {
        not_before: 0,
        period_seconds: MONTH,
        ..s.payout_limits()
    }));
    s.at(u64::MAX - 10)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)))
        .unwrap();
    // #when the scheduler pays again at the largest timestamp
    let result = s
        .at(u64::MAX)
        .try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then the period's end overflows, and the payment is refused
    assert_eq!(result, Err(Error::PeriodOverflow));
}

#[test]
fn a_refused_call_records_nothing() {
    // #given a schedule that paid at START
    let s = pay_out_installed();
    s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0))).unwrap();
    // #when a call over the cap is refused after the period has passed
    let refused = s
        .at(START + MONTH)
        .try_enforce(&s.pay_out_call(&s.payout(MAX_AMOUNT + 1, 0)));
    // #then the record still holds the first payment, so a valid call can still go through
    assert_eq!(refused, Err(Error::AmountOverCap));
    assert_eq!(s.last_paid(), Some(START));
    assert_eq!(s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0))), Ok(()));
}

#[test]
fn enforcing_a_rule_without_a_schedule_is_refused() {
    // #given a policy nothing was installed on
    let s = Setup::new();
    // #when the account asks it to enforce a payout
    let result = s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0)));
    // #then it is refused
    assert_eq!(result, Err(Error::NotInstalled));
}

// Install.

#[test]
fn install_stores_the_schedule_with_nothing_paid() {
    // #given a pay_out schedule
    let s = Setup::new();
    let schedule = Schedule::PayOut(s.payout_limits());
    // #when the account installs it
    s.install(schedule.clone());
    let events = s.policy_events();
    // #then the policy holds it with nothing paid and says so
    assert_eq!(
        s.state(RULE),
        Some(ScheduleState {
            schedule: schedule.clone(),
            last_paid: None,
        })
    );
    assert_eq!(
        events,
        std::vec![s.event(ScheduleInstalled {
            smart_account: s.account.clone(),
            context_rule_id: RULE,
            schedule,
        })]
    );
}

#[test]
fn installing_twice_on_one_rule_is_refused() {
    // #given a rule with a pay_out schedule
    let s = pay_out_installed();
    // #when the account installs a repay schedule on the same rule
    let result = s.try_install(&Schedule::Repay(s.repay_limits()), &s.rule(RULE));
    // #then it is refused, and the first schedule stays
    assert_eq!(result, Err(Error::AlreadyInstalled));
    assert_eq!(
        s.state(RULE).map(|state| state.schedule),
        Some(Schedule::PayOut(s.payout_limits()))
    );
}

#[test]
fn install_on_a_default_rule_is_refused() {
    // #given a rule that matches any call
    let s = Setup::new();
    let rule = s.rule_for(RULE, ContextRuleType::Default);
    // #when the account installs a schedule on it
    let result = s.try_install(&Schedule::PayOut(s.payout_limits()), &rule);
    // #then it is refused
    assert_eq!(result, Err(Error::RuleNotScopedToVault));
}

#[test]
fn install_on_a_rule_for_another_contract_is_refused() {
    // #given a rule scoped to some other contract
    let s = Setup::new();
    let rule = s.rule_for(
        RULE,
        ContextRuleType::CallContract(Address::generate(&s.env)),
    );
    // #when the account installs a schedule for the vault on it
    let result = s.try_install(&Schedule::Repay(s.repay_limits()), &rule);
    // #then it is refused
    assert_eq!(result, Err(Error::RuleNotScopedToVault));
}

#[test]
fn install_on_a_rule_for_deployments_is_refused() {
    // #given a rule scoped to deploying some code
    let s = Setup::new();
    let rule = s.rule_for(
        RULE,
        ContextRuleType::CreateContract(BytesN::from_array(&s.env, &[1; 32])),
    );
    // #when the account installs a schedule on it
    let result = s.try_install(&Schedule::PayOut(s.payout_limits()), &rule);
    // #then it is refused
    assert_eq!(result, Err(Error::RuleNotScopedToVault));
}

#[test]
fn install_for_a_scheduler_outside_the_rule_is_refused() {
    // #given a schedule naming a scheduler the rule doesn't list
    let s = Setup::new();
    let limits = PayOutLimits {
        scheduler: Signer::Delegated(Address::generate(&s.env)),
        ..s.payout_limits()
    };
    // #when the account installs it
    let result = s.try_install(&Schedule::PayOut(limits), &s.rule(RULE));
    // #then it is refused
    assert_eq!(result, Err(Error::SchedulerNotInRule));
}

#[test]
fn install_with_no_amount_cap_is_refused() {
    for max_amount in [0, -1, i128::MIN] {
        // #given schedules capped at zero or below
        let s = Setup::new();
        let payout = Schedule::PayOut(PayOutLimits {
            max_amount,
            ..s.payout_limits()
        });
        let repay = Schedule::Repay(RepayLimits {
            max_amount,
            ..s.repay_limits()
        });
        // #when the account installs them
        // #then both are refused
        assert_eq!(
            s.try_install(&payout, &s.rule(RULE)),
            Err(Error::InvalidMaxAmount)
        );
        assert_eq!(
            s.try_install(&repay, &s.rule(RULE)),
            Err(Error::InvalidMaxAmount)
        );
    }
}

#[test]
fn install_with_a_negative_fee_cap_is_refused() {
    // #given a schedule whose fee cap is below zero
    let s = Setup::new();
    let schedule = Schedule::PayOut(PayOutLimits {
        max_fee: -1,
        ..s.payout_limits()
    });
    // #when the account installs it
    let result = s.try_install(&schedule, &s.rule(RULE));
    // #then it is refused
    assert_eq!(result, Err(Error::InvalidMaxFee));
}

#[test]
fn install_with_no_period_is_refused() {
    // #given schedules with a period of zero
    let s = Setup::new();
    let payout = Schedule::PayOut(PayOutLimits {
        period_seconds: 0,
        ..s.payout_limits()
    });
    let repay = Schedule::Repay(RepayLimits {
        period_seconds: 0,
        ..s.repay_limits()
    });
    // #when the account installs them
    // #then both are refused
    assert_eq!(
        s.try_install(&payout, &s.rule(RULE)),
        Err(Error::InvalidPeriod)
    );
    assert_eq!(
        s.try_install(&repay, &s.rule(RULE)),
        Err(Error::InvalidPeriod)
    );
}

#[test]
fn install_extends_the_record_and_the_instance() {
    // #given a pay_out schedule
    let s = Setup::new();
    // #when the account installs it
    s.install(Schedule::PayOut(s.payout_limits()));
    // #then the record and the instance live about 90 days
    let (record, instance) = s.env.as_contract(&s.policy.address, || {
        (
            s.env
                .storage()
                .persistent()
                .get_ttl(&crate::DataKey::Schedule(s.account.clone(), RULE)),
            s.env.storage().instance().get_ttl(),
        )
    });
    assert_eq!(record, crate::TTL_EXTEND_TO);
    assert_eq!(instance, crate::TTL_EXTEND_TO);
}

// Uninstall.

#[test]
fn uninstall_deletes_the_schedule_and_its_last_payment() {
    // #given a schedule that has paid
    let s = pay_out_installed();
    s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0))).unwrap();
    // #when the account uninstalls it
    s.policy.uninstall(&s.rule(RULE), &s.account);
    let events = s.policy_events();
    // #then the record is gone, the policy says so and refuses the scheduler from then on
    assert_eq!(s.state(RULE), None);
    assert_eq!(
        events,
        std::vec![s.event(ScheduleUninstalled {
            smart_account: s.account.clone(),
            context_rule_id: RULE,
        })]
    );
    assert_eq!(
        s.at(START + MONTH)
            .try_enforce(&s.pay_out_call(&s.payout(USDC, 0))),
        Err(Error::NotInstalled)
    );
}

#[test]
fn uninstalling_a_rule_without_a_schedule_is_refused() {
    // #given a policy nothing was installed on
    let s = Setup::new();
    // #when the account uninstalls it
    let result = s.policy.try_uninstall(&s.rule(RULE), &s.account);
    // #then it is refused
    assert_eq!(result, Err(Ok(Error::NotInstalled.into())));
}

#[test]
fn a_schedule_installed_again_starts_with_nothing_paid() {
    // #given a schedule that paid, then was uninstalled
    let s = pay_out_installed();
    s.try_enforce(&s.pay_out_call(&s.payout(USDC, 0))).unwrap();
    s.policy.uninstall(&s.rule(RULE), &s.account);
    // #when the account installs it again
    s.install(Schedule::PayOut(s.payout_limits()));
    // #then nothing is recorded as paid
    assert_eq!(s.last_paid(), None);
}

// Records kept apart.

#[test]
fn two_rules_on_one_account_are_kept_apart() {
    // #given a pay_out schedule on one rule and a repay schedule on another
    let s = Setup::new();
    s.policy
        .install(&Schedule::PayOut(s.payout_limits()), &s.rule(1), &s.account);
    s.policy
        .install(&Schedule::Repay(s.repay_limits()), &s.rule(2), &s.account);
    let scheduler = vec![&s.env, s.scheduler.clone()];
    // #when the scheduler pays under the first rule
    s.policy.enforce(
        &s.pay_out_call(&s.payout(USDC, 0)),
        &scheduler,
        &s.rule(1),
        &s.account,
    );
    // #then the second rule has paid nothing, still refuses a payout and still lets a
    // repayment through, and uninstalling the first leaves the second in place
    assert_eq!(s.state(2).and_then(|state| state.last_paid), None);
    assert_eq!(
        s.policy.try_enforce(
            &s.pay_out_call(&s.payout(USDC, 0)),
            &scheduler,
            &s.rule(2),
            &s.account
        ),
        Err(Ok(Error::WrongFunction.into()))
    );
    s.policy
        .enforce(&s.repay_call(USDC), &scheduler, &s.rule(2), &s.account);
    s.policy.uninstall(&s.rule(1), &s.account);
    assert_eq!(s.state(1), None);
    assert_eq!(s.state(2).and_then(|state| state.last_paid), Some(START));
}

#[test]
fn two_accounts_are_kept_apart() {
    // #given two accounts with the same schedule on the same rule id
    let s = Setup::new();
    let other = Address::generate(&s.env);
    let schedule = Schedule::PayOut(s.payout_limits());
    s.policy.install(&schedule, &s.rule(RULE), &s.account);
    s.policy.install(&schedule, &s.rule(RULE), &other);
    let scheduler = vec![&s.env, s.scheduler.clone()];
    // #when the first account's schedule pays
    s.policy.enforce(
        &s.pay_out_call(&s.payout(USDC, 0)),
        &scheduler,
        &s.rule(RULE),
        &s.account,
    );
    // #then the second account's has paid nothing and can still pay now, and uninstalling
    // one leaves the other
    assert_eq!(
        s.policy
            .schedule(&other, &RULE)
            .and_then(|state| state.last_paid),
        None
    );
    s.policy.enforce(
        &s.pay_out_call(&s.payout(USDC, 0)),
        &scheduler,
        &s.rule(RULE),
        &other,
    );
    s.policy.uninstall(&s.rule(RULE), &other);
    assert_eq!(s.policy.schedule(&other, &RULE), None);
    assert_eq!(s.last_paid(), Some(START));
}

// Only the account.

#[test]
fn only_the_account_can_install() {
    // #given a schedule for the account
    let s = Setup::new();
    let args = vec![
        &s.env,
        Schedule::PayOut(s.payout_limits()).into_val(&s.env),
        s.rule(RULE).into_val(&s.env),
        s.account.into_val(&s.env),
    ];
    // #when a stranger signs the install, and then the account
    // #then only the account's goes through
    s.assert_account_only("install", args);
}

#[test]
fn only_the_account_can_enforce() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let args = vec![
        &s.env,
        s.pay_out_call(&s.payout(USDC, 0)).into_val(&s.env),
        vec![&s.env, s.scheduler.clone()].into_val(&s.env),
        s.rule(RULE).into_val(&s.env),
        s.account.into_val(&s.env),
    ];
    // #when a stranger signs the enforce, and then the account
    // #then only the account's goes through, so nobody else can use up its period
    s.assert_account_only("enforce", args);
    assert_eq!(s.last_paid(), Some(START));
}

#[test]
fn only_the_account_can_uninstall() {
    // #given a pay_out schedule
    let s = pay_out_installed();
    let args = vec![
        &s.env,
        s.rule(RULE).into_val(&s.env),
        s.account.into_val(&s.env),
    ];
    // #when a stranger signs the uninstall, and then the account
    // #then only the account's goes through
    s.assert_account_only("uninstall", args);
    assert_eq!(s.state(RULE), None);
}

#[test]
fn nothing_changes_without_any_signature() {
    // #given a pay_out schedule and no mocked signatures at all
    let s = pay_out_installed();
    s.env.set_auths(&[]);
    let scheduler = vec![&s.env, s.scheduler.clone()];
    // #when anyone calls enforce, install or uninstall for the account
    let enforced = s.policy.try_enforce(
        &s.pay_out_call(&s.payout(USDC, 0)),
        &scheduler,
        &s.rule(RULE),
        &s.account,
    );
    let installed =
        s.policy
            .try_install(&Schedule::Repay(s.repay_limits()), &s.rule(2), &s.account);
    let uninstalled = s.policy.try_uninstall(&s.rule(RULE), &s.account);
    // #then every call fails and the schedule is as it was
    assert!(enforced.is_err() && installed.is_err() && uninstalled.is_err());
    assert_eq!(s.last_paid(), None);
    assert_eq!(s.state(2), None);
}
