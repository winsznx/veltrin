import assert from "node:assert/strict";
import { test } from "node:test";
import type { Hex } from "viem";
import { sendWithMargin, withPreVerificationMargin, type OperationSteps } from "./gasless.ts";
import { EVM_CHAINS } from "./registry.ts";

interface Operation {
  preVerificationGas: bigint;
  callGasLimit: bigint;
}

/** Steps that log what each one saw, in order. */
function recordingSteps(estimate: Operation) {
  const log: { step: string; operation?: Operation }[] = [];
  const steps: OperationSteps<Operation> = {
    async estimate() {
      log.push({ step: "estimate" });
      return estimate;
    },
    async sign(operation) {
      log.push({ step: "sign", operation });
      return "0x5167" as Hex;
    },
    async send(operation, signature) {
      log.push({ step: `send ${signature}`, operation });
      return "0x5e1d" as Hex;
    },
  };
  return { steps, log };
}

test("the margin is applied to the bundler's estimate before signing, and what is sent is what was signed", async () => {
  // #given the estimate Pimlico returned on Ethereum Sepolia, which its own check refused
  const { steps, log } = recordingSteps({ preVerificationGas: 110_876n, callGasLimit: 487_082n });

  // #when it is sent with Ethereum Sepolia's margin
  await sendWithMargin(steps, EVM_CHAINS["ethereum-sepolia"].preVerificationGasBps);

  // #then the signed and sent operation carries 115% of the estimate, above the 114,086 it required
  const padded = { preVerificationGas: 127_508n, callGasLimit: 487_082n };
  assert.deepEqual(log, [{ step: "estimate" }, { step: "sign", operation: padded }, { step: "send 0x5167", operation: padded }]);
});

test("the caller sees the estimate and the padded value before anything is signed", async () => {
  // #given the same estimate, and a caller that logs what it is shown
  const { steps, log } = recordingSteps({ preVerificationGas: 110_876n, callGasLimit: 487_082n });
  const shown = (gas: { estimated: bigint; signed: bigint }) => log.push({ step: `shown ${gas.estimated} ${gas.signed}` });

  // #when it is sent with a 16,000 basis point margin
  await sendWithMargin(steps, 16_000, shown);

  // #then the caller was shown both values after the estimate and before the signature
  assert.deepEqual(log.map(({ step }) => step), ["estimate", "shown 110876 177402", "sign", "send 0x5167"]);
});

test("a chain whose margin is 10,000 basis points signs the bundler's estimate unchanged", async () => {
  // #given an estimate on Base Sepolia, whose gasless path is proven as it is
  const estimate = { preVerificationGas: 52_103n, callGasLimit: 90_000n };
  const { steps, log } = recordingSteps(estimate);

  // #when it is sent with Base Sepolia's margin
  await sendWithMargin(steps, EVM_CHAINS["base-sepolia"].preVerificationGasBps);

  // #then the signed operation is the estimate itself
  assert.deepEqual(log[1]?.operation, estimate);
});

test("the margin rounds up, so it never signs less than the percentage asked", () => {
  assert.equal(withPreVerificationMargin(110_876n, 11_500), 127_508n);
  assert.equal(withPreVerificationMargin(3n, 10_001), 4n);
  assert.equal(withPreVerificationMargin(100_000n, 10_000), 100_000n);
});

test("only Ethereum Sepolia adds a margin", () => {
  const margins = Object.fromEntries(Object.values(EVM_CHAINS).map(({ key, preVerificationGasBps }) => [key, preVerificationGasBps]));
  assert.deepEqual(margins, { "base-sepolia": 10_000, "ethereum-sepolia": 11_500, "arbitrum-sepolia": 10_000 });
});
