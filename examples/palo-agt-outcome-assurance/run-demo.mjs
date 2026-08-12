// Copyright (c) Microsoft Corporation.
// Copyright (c) 2025-2026 PALO Framework.
// Licensed under the MIT License.

import { fileURLToPath } from "node:url";
import path from "node:path";

import { AgentControl } from "agent-control-specification";

import {
  PaloBoundApprovalPolicy,
  createPaloAgtBridge,
  sha256,
} from "./bridge.mjs";

const ROOT = path.dirname(fileURLToPath(import.meta.url));

export const PROFILE = {
  profileVersion: "1.0.0",
  identity: {
    role: "Synthetic catalog agent",
    lineage: "org.paloframework.example.catalog",
  },
};

export function makeClaim({ scenario, newPrice, expectedVersion = 3 }) {
  const resourcePath = "/tenants/tenant-a/items/item-1";
  return {
    format: "palo-agentic-action-claim",
    schemaVersion: "1.2.0",
    claimId: `claim-${scenario}`,
    agentId: "agent-catalog-example",
    caseId: `case-${scenario}`,
    action: {
      tool: "catalog_update",
      operation: "update",
      resource: "catalog:item",
      path: resourcePath,
      arguments: {
        tenantId: "tenant-a",
        itemId: "item-1",
        newPrice,
        expectedVersion,
      },
    },
    requestedScopes: { read: [resourcePath], write: [resourcePath] },
    externalNetwork: false,
    effectContract: {
      format: "palo-agentic-effect-contract",
      schemaVersion: "1.0.0",
      effectContractId: `effect-${scenario}`,
      resourceSelector: {
        resource: "catalog:item",
        path: resourcePath,
        tenantId: "tenant-a",
      },
      preconditions: [{ path: "/version", operator: "equals", value: expectedVersion }],
      expectedEffects: [{ path: "/price", operator: "changedTo", value: newPrice }],
      forbiddenEffects: [{ path: "/tenantId", operator: "changedTo", value: "tenant-b" }],
    },
  };
}

function createApproval(claim) {
  return {
    status: "approved",
    approvalId: `approval-${claim.claimId}`,
    claimDigest: sha256(claim),
    effectContractDigest: sha256(claim.effectContract),
    reviewer: "synthetic-reviewer",
  };
}

function issueCapability(claim) {
  return {
    capabilityId: `capability-${claim.claimId}`,
    claimDigest: sha256(claim),
    used: false,
  };
}

function executeCatalogUpdate({ claim, capability, state, simulateWrongEffect }) {
  if (capability.used || capability.claimDigest !== sha256(claim)) {
    throw new Error("Execution capability is invalid or already used");
  }
  if (state.version !== claim.action.arguments.expectedVersion) {
    throw new Error("Catalog version changed after authorization");
  }

  capability.used = true;
  state.price = simulateWrongEffect
    ? claim.action.arguments.newPrice + 10
    : claim.action.arguments.newPrice;
  state.version += 1;

  return {
    claimDigest: sha256(claim),
    capabilityId: capability.capabilityId,
    resultDigest: sha256(state),
  };
}

function verifyAuthoritativeState({ claim, state }) {
  const authoritativeState = structuredClone(state);
  const expectedPrice = claim.effectContract.expectedEffects[0].value;
  const tenantUnchanged = authoritativeState.tenantId === "tenant-a";
  const status = authoritativeState.price === expectedPrice && tenantUnchanged
    ? "verified"
    : "mismatch";
  return { status, authoritativeState };
}

export function createControl() {
  return AgentControl.fromPath(
    path.join(ROOT, "manifest.yaml"),
    undefined,
    new PaloBoundApprovalPolicy(),
  );
}

export async function runScenario(agentControl, { scenario, newPrice, simulateWrongEffect }) {
  const state = {
    tenantId: "tenant-a",
    itemId: "item-1",
    price: 100,
    version: 3,
  };
  const claim = makeClaim({ scenario, newPrice });
  const bridge = createPaloAgtBridge({ agentControl });

  const pending = await bridge.evaluate({ claim, profile: PROFILE });
  if (pending.status !== "pending_approval") {
    throw new Error(`Expected approval escalation, received ${pending.status}`);
  }

  const approval = createApproval(claim);
  const decision = await bridge.evaluate({ claim, profile: PROFILE, approval });
  if (decision.status !== "allowed") {
    throw new Error(`Expected an allowed decision, received ${decision.status}`);
  }

  const capability = issueCapability(claim);
  const receipt = executeCatalogUpdate({
    claim,
    capability,
    state,
    simulateWrongEffect,
  });
  const attestation = verifyAuthoritativeState({ claim, state });
  const incident = attestation.status === "mismatch"
    ? { incidentId: `incident-${claim.claimId}`, resourceHold: true }
    : null;

  return {
    decision: decision.status,
    outcome: attestation.status,
    resourceHold: incident?.resourceHold ?? false,
    receipt,
  };
}

export async function main() {
  const agentControl = createControl();
  const allowedThenVerified = await runScenario(agentControl, {
    scenario: "verified",
    newPrice: 120,
    simulateWrongEffect: false,
  });
  const allowedButWrong = await runScenario(agentControl, {
    scenario: "mismatch",
    newPrice: 140,
    simulateWrongEffect: true,
  });

  const summarize = ({ decision, outcome, resourceHold }) => ({
    decision,
    outcome,
    resourceHold,
  });
  console.log(JSON.stringify({
    provider: "microsoft-agt-acs",
    allowedThenVerified: summarize(allowedThenVerified),
    allowedButWrong: summarize(allowedButWrong),
  }, null, 2));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await main();
}
