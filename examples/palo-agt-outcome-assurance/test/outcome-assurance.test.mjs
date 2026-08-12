// Copyright (c) Microsoft Corporation.
// Licensed under the MIT License.

import assert from "node:assert/strict";
import test from "node:test";

import {
  PaloBoundApprovalPolicy,
  buildAcsSnapshot,
  createPaloAgtBridge,
  sha256,
} from "../bridge.mjs";
import {
  PROFILE,
  createControl,
  makeClaim,
  runScenario,
} from "../run-demo.mjs";

function policyInvocation(snapshot) {
  return {
    input: {
      intervention_point: "pre_tool_call",
      policy_target: { value: snapshot.tool_call.args },
      snapshot,
      tool: { name: snapshot.tool_call.name },
    },
  };
}

test("PALO claim identifiers and digests are preserved in the ACS snapshot", () => {
  const claim = makeClaim({ scenario: "snapshot", newPrice: 120 });
  const snapshot = buildAcsSnapshot({ claim, profile: PROFILE });

  assert.equal(snapshot.tool_call.id, claim.claimId);
  assert.equal(snapshot.metadata.palo.claim_digest, sha256(claim));
  assert.equal(snapshot.metadata.palo.effect_contract_digest, sha256(claim.effectContract));
  assert.deepEqual(snapshot.metadata.palo.requested_scopes, claim.requestedScopes);
});

test("the approval policy escalates first and denies a mismatched digest", () => {
  const claim = makeClaim({ scenario: "approval", newPrice: 120 });
  const policy = new PaloBoundApprovalPolicy();
  const initialSnapshot = buildAcsSnapshot({ claim, profile: PROFILE });

  assert.equal(policy.evaluate(policyInvocation(initialSnapshot)).decision, "escalate");

  const mismatchedSnapshot = buildAcsSnapshot({
    claim,
    profile: PROFILE,
    approval: {
      status: "approved",
      claimDigest: "sha256:mismatch",
      effectContractDigest: sha256(claim.effectContract),
    },
  });
  const verdict = policy.evaluate(policyInvocation(mismatchedSnapshot));
  assert.deepEqual(verdict, {
    decision: "deny",
    reason: "palo_approval_digest_mismatch",
  });
});

test("an ACS transform requires a new PALO Action Claim", async () => {
  const bridge = createPaloAgtBridge({
    agentControl: {
      async evaluateInterventionPoint() {
        return {
          verdict: {
            decision: "transform",
            reason: "rewrite_arguments",
            transform: { path: "$policy_target.newPrice", value: 80 },
          },
        };
      },
    },
  });
  const claim = makeClaim({ scenario: "transform", newPrice: 120 });
  const decision = await bridge.evaluate({ claim, profile: PROFILE });

  assert.equal(decision.status, "denied");
  assert.deepEqual(decision.obligations, ["submit_transformed_action_as_new_claim"]);
});

test("native ACS allows both executions and independent verification detects the mismatch", async () => {
  const agentControl = createControl();
  const verified = await runScenario(agentControl, {
    scenario: "native-verified",
    newPrice: 120,
    simulateWrongEffect: false,
  });
  const mismatched = await runScenario(agentControl, {
    scenario: "native-mismatch",
    newPrice: 140,
    simulateWrongEffect: true,
  });

  assert.deepEqual(
    { decision: verified.decision, outcome: verified.outcome, resourceHold: verified.resourceHold },
    { decision: "allowed", outcome: "verified", resourceHold: false },
  );
  assert.deepEqual(
    { decision: mismatched.decision, outcome: mismatched.outcome, resourceHold: mismatched.resourceHold },
    { decision: "allowed", outcome: "mismatch", resourceHold: true },
  );
});
