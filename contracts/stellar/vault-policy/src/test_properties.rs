//! Properties of the period and the caps, over random schedules, amounts and times.

extern crate std;

use crate::{
    test::Setup, Error, PayOutLimits, Payout, RepayLimits, Schedule, ScheduleState, Signer,
};
use proptest::prelude::*;
use soroban_sdk::{
    testutils::{Address as _, Ledger},
    vec, Address, BytesN,
};

const RULE: u32 = 1;

fn payout_schedule(
    s: &Setup,
    max_amount: i128,
    max_fee: i128,
    period_seconds: u64,
    not_before: u64,
) -> Schedule {
    Schedule::PayOut(PayOutLimits {
        max_amount,
        max_fee,
        period_seconds,
        not_before,
        ..s.payout_limits()
    })
}

fn repay_schedule(s: &Setup, max_amount: i128, period_seconds: u64, not_before: u64) -> Schedule {
    Schedule::Repay(RepayLimits {
        max_amount,
        period_seconds,
        not_before,
        ..s.repay_limits()
    })
}

fn payout(s: &Setup, amount: i128, max_fee: i128) -> Payout {
    Payout {
        amount,
        max_fee,
        domain: 6,
        recipient: BytesN::from_array(&s.env, &[9; 32]),
        forward: true,
    }
}

/// Enforces a payout at `timestamp`. `try_enforce` panics, failing the property, on any
/// failure other than one of the policy's own errors.
fn pay_at(s: &Setup, timestamp: u64, amount: i128, max_fee: i128) -> Result<(), Error> {
    s.env.ledger().set_timestamp(timestamp);
    s.try_enforce(&s.pay_out_call(&payout(s, amount, max_fee)))
}

fn repay_at(s: &Setup, timestamp: u64, amount: i128) -> Result<(), Error> {
    s.env.ledger().set_timestamp(timestamp);
    s.try_enforce(&s.repay_call(amount))
}

fn installed(schedule: impl Fn(&Setup) -> Schedule) -> Setup {
    let s = Setup::new();
    s.install(schedule(&s));
    s
}

fn last_paid(s: &Setup) -> Option<u64> {
    s.policy
        .schedule(&s.account, &RULE)
        .and_then(|state: ScheduleState| state.last_paid)
}

proptest! {
    #![proptest_config(ProptestConfig::with_cases(64))]

    /// Whatever the times asked, no two calls are let through less than a period apart,
    /// and each one let through is recorded.
    #[test]
    fn never_two_payments_within_one_period(
        period in 1u64..=10_000,
        not_before in 0u64..=1_000,
        mut times in proptest::collection::vec(0u64..=50_000, 1..12),
    ) {
        // #given a schedule with a random period and start
        let s = installed(|s| payout_schedule(s, 100, 10, period, not_before));
        times.sort_unstable();
        // #when the scheduler pays at a random, rising series of times
        let mut paid: std::vec::Vec<u64> = std::vec::Vec::new();
        for time in times {
            if pay_at(&s, time, 1, 0).is_ok() {
                paid.push(time);
                prop_assert_eq!(last_paid(&s), Some(time));
            }
        }
        // #then the payments let through are at least a period apart, none before the start
        for pair in paid.windows(2) {
            prop_assert!(pair[1] - pair[0] >= period);
        }
        prop_assert!(paid.iter().all(|time| *time >= not_before));
    }

    /// Repayments keep to the period the same way.
    #[test]
    fn never_two_repayments_within_one_period(
        period in 1u64..=10_000,
        first in 0u64..=10_000,
        gap in 0u64..=20_000,
    ) {
        // #given a repay schedule that repaid at a random time
        let s = installed(|s| repay_schedule(s, 100, period, 0));
        prop_assert_eq!(repay_at(&s, first, 1), Ok(()));
        // #when the scheduler repays again after a random gap
        let second = repay_at(&s, first + gap, 1);
        // #then it is let through exactly when a period has passed
        if gap >= period {
            prop_assert_eq!(second, Ok(()));
        } else {
            prop_assert_eq!(second, Err(Error::PeriodNotElapsed));
        }
    }

    /// Once a period has passed, an amount is let through if and only if it is above zero
    /// and at most the cap, and the same goes for the fee limit.
    #[test]
    fn the_caps_decide_once_the_period_has_passed(
        max_amount in 1i128..=i128::MAX,
        max_fee in 0i128..=1_000_000_000,
        amount in any::<i128>(),
        fee in -1_000i128..=1_000_000_001,
        period in 1u64..=1_000_000,
    ) {
        // #given a schedule that paid once, a period ago
        let s = installed(|s| payout_schedule(s, max_amount, max_fee, period, 0));
        prop_assert_eq!(pay_at(&s, 0, 1, 0), Ok(()));
        // #when the scheduler pays a random amount with a random fee limit
        let result = pay_at(&s, period, amount, fee);
        // #then the caps alone decide
        let expected = if amount <= 0 {
            Err(Error::AmountNotPositive)
        } else if amount > max_amount {
            Err(Error::AmountOverCap)
        } else if fee < 0 {
            Err(Error::FeeNegative)
        } else if fee > max_fee {
            Err(Error::FeeOverCap)
        } else {
            Ok(())
        };
        prop_assert_eq!(result, expected);
    }

    /// The repay cap decides the same way.
    #[test]
    fn the_repay_cap_decides(
        max_amount in 1i128..=i128::MAX,
        amount in any::<i128>(),
    ) {
        // #given a repay schedule
        let s = installed(|s| repay_schedule(s, max_amount, 1, 0));
        // #when the scheduler repays a random amount
        let result = repay_at(&s, 0, amount);
        // #then it is let through if and only if it is above zero and at most the cap
        let expected = if amount <= 0 {
            Err(Error::AmountNotPositive)
        } else if amount > max_amount {
            Err(Error::AmountOverCap)
        } else {
            Ok(())
        };
        prop_assert_eq!(result, expected);
    }

    /// Nothing is let through before `not_before`, whatever else is right.
    #[test]
    fn not_before_is_always_respected(
        not_before in any::<u64>(),
        time in any::<u64>(),
    ) {
        // #given a schedule that opens at a random time
        let s = installed(|s| payout_schedule(s, 100, 10, 1, not_before));
        // #when the scheduler pays a valid amount at a random time
        let result = pay_at(&s, time, 1, 0);
        // #then it is let through exactly when the time is at or past the opening
        if time < not_before {
            prop_assert_eq!(result, Err(Error::TooEarly));
            prop_assert_eq!(last_paid(&s), None);
        } else {
            prop_assert_eq!(result, Ok(()));
        }
    }

    /// Near the largest timestamp the period's end can overflow. The policy refuses with
    /// its own error, never panics another way, and never wraps around to let a call in.
    #[test]
    fn periods_near_the_largest_timestamp_refuse_cleanly(
        period in 1u64..=u64::MAX,
        first in (u64::MAX - 1_000_000)..=u64::MAX,
        later in 0u64..=1_000_000,
    ) {
        // #given a schedule that paid close to the largest timestamp
        let s = installed(|s| payout_schedule(s, 100, 10, period, 0));
        prop_assert_eq!(pay_at(&s, first, 1, 0), Ok(()));
        // #when the scheduler pays again, at or after that time
        let second_time = first.saturating_add(later);
        let result = pay_at(&s, second_time, 1, 0);
        // #then it is let through only if a whole period fits, with no wrap-around
        match first.checked_add(period) {
            None => prop_assert_eq!(result, Err(Error::PeriodOverflow)),
            Some(next) if second_time < next => prop_assert_eq!(result, Err(Error::PeriodNotElapsed)),
            Some(_) => prop_assert_eq!(result, Ok(())),
        }
    }

    /// Install refuses every schedule whose caps or period can't be used, and stores every
    /// other one with nothing paid.
    #[test]
    fn install_accepts_exactly_the_usable_schedules(
        max_amount in any::<i128>(),
        max_fee in any::<i128>(),
        period in prop_oneof![Just(0u64), any::<u64>()],
        not_before in any::<u64>(),
    ) {
        // #given a schedule with random limits
        let s = Setup::new();
        let schedule = payout_schedule(&s, max_amount, max_fee, period, not_before);
        // #when the account installs it
        let result = s.try_install(&schedule, &s.rule(RULE));
        // #then only usable limits are stored
        let expected = if max_amount <= 0 {
            Err(Error::InvalidMaxAmount)
        } else if max_fee < 0 {
            Err(Error::InvalidMaxFee)
        } else if period == 0 {
            Err(Error::InvalidPeriod)
        } else {
            Ok(())
        };
        prop_assert_eq!(result, expected);
        prop_assert_eq!(s.policy.schedule(&s.account, &RULE).is_some(), expected.is_ok());
    }

    /// Only the scheduler named in the schedule gets a call through, whoever else signs.
    #[test]
    fn only_the_named_scheduler_counts(others in 0usize..=4, with_scheduler in any::<bool>()) {
        // #given a schedule and a random set of other signers
        let s = installed(|s| payout_schedule(s, 100, 10, 1, 0));
        let mut signers = vec![&s.env];
        for _ in 0..others {
            signers.push_back(Signer::Delegated(Address::generate(&s.env)));
        }
        if with_scheduler {
            signers.push_back(s.scheduler.clone());
        }
        // #when they sign a valid payment
        s.env.ledger().set_timestamp(0);
        let result = s.try_enforce_signed(&s.pay_out_call(&payout(&s, 1, 0)), signers);
        // #then it is let through exactly when the scheduler is among them
        if with_scheduler {
            prop_assert_eq!(result, Ok(()));
        } else {
            prop_assert_eq!(result, Err(Error::SchedulerNotAuthenticated));
        }
    }
}
