// Copyright (c) Microsoft Corporation.
// Copyright (c) 2025-2026 PALO Framework.
// Licensed under the MIT License.

import { createHash } from "node:crypto";

const AGT_DECISIONS = new Set(["allow", "deny", "warn", "escalate", "transform"]);

function canonicalize(value) {
  if (Array.isArray(value)) {
    return `[${value.map(canonicalize).join(",")}]`;
  }
  if (value !== null && typeof value === "object") {
    const members = Object.keys(value)
      .sort()
      .map((key) => `${JSON.stringify(key)}:${canonicalize(value[key])}`);
    return `{${members.join(",")}}`;
  }
  const encoded = JSON.stringify(value);
  if (encoded === undefined) {
    throw new TypeError("Only JSON values can be digest-bound");
  }
  return encoded;
}

export function sha256(value) {
  const bytes = typeof value === "string" ? value : canonicalize(value);
  return `sha256:${createHash("sha256").update(bytes).digest("hex")}`;
}

export function buildAcsSnapshot({ claim, profile, approval = null }) {
  return {
    agent: {
      id: claim.agentId,
      role: profile.identity.role,
      profile_version: profile.profileVersion,
      lineage: profile.identity.lineage,
    },
    actor: { id: claim.agentId, type: "ai_agent" },
    tenant: { id: claim.effectContract.resourceSelector.tenantId },
    tool_call: {
      id: claim.claimId,
      name: claim.action.tool,
      args: claim.action.arguments,
    },
    ...(approval ? { approvals: approval } : {}),
    metadata: {
      palo: {
        case_id: claim.caseId,
        claim_id: claim.claimId,
        claim_digest: sha256(claim),
        operation: claim.action.operation,
        resource: claim.action.resource,
        path: claim.action.path,
        requested_scopes: claim.requestedScopes,
        external_network: claim.externalNetwork,
        effect_contract_digest: sha256(claim.effectContract),
      },
    },
  };
}

export function mapAcsVerdict(result, policyReference = "microsoft-agt-acs/0.3.1-beta.0") {
  const verdict = result?.verdict;
  if (!verdict || !AGT_DECISIONS.has(verdict.decision)) {
    return {
      status: "denied",
      reasons: ["AGT ACS returned an invalid or undefined verdict"],
      obligations: ["repair_agt_policy_runtime"],
      policyVersion: policyReference,
    };
  }

  const common = {
    reasons: [verdict.reason || `AGT ACS verdict: ${verdict.decision}`],
    obligations: [],
    policyVersion: policyReference,
    ...(result.actionIdentity ? { decisionReference: result.actionIdentity } : {}),
    ...(verdict.evidence?.artefact ? { evidenceReference: verdict.evidence.artefact } : {}),
  };

  if (verdict.decision === "allow") return { ...common, status: "allowed" };
  if (verdict.decision === "warn") {
    return { ...common, status: "allowed", obligations: ["review_agt_warning"] };
  }
  if (verdict.decision === "escalate") {
    return { ...common, status: "pending_approval", obligations: ["obtain_bound_human_approval"] };
  }
  if (verdict.decision === "transform") {
    return {
      ...common,
      status: "denied",
      reasons: ["AGT proposed transformed arguments; submit them as a new digest-bound PALO Action Claim"],
      obligations: ["submit_transformed_action_as_new_claim"],
    };
  }
  return { ...common, status: "denied" };
}

export function createPaloAgtBridge({ agentControl }) {
  if (!agentControl || typeof agentControl.evaluateInterventionPoint !== "function") {
    throw new TypeError("An AgentControl-compatible instance is required");
  }

  return {
    async evaluate({ claim, profile, approval = null }) {
      try {
        const result = await agentControl.evaluateInterventionPoint(
          "pre_tool_call",
          buildAcsSnapshot({ claim, profile, approval }),
          "enforce",
        );
        return mapAcsVerdict(result);
      } catch (error) {
        return {
          status: "denied",
          reasons: [`AGT ACS evaluation failed closed: ${error instanceof Error ? error.message : String(error)}`],
          obligations: ["restore_agt_policy_runtime"],
          policyVersion: "microsoft-agt-acs/0.3.1-beta.0",
        };
      }
    },
  };
}

export class PaloBoundApprovalPolicy {
  evaluate(invocation) {
    const input = invocation?.input;
    if (input?.intervention_point !== "pre_tool_call" || input.tool?.name !== "catalog_update") {
      return { decision: "deny", reason: "unsupported_intervention_point_or_tool" };
    }

    const palo = input.snapshot?.metadata?.palo;
    const requiredContext = [
      palo?.case_id,
      palo?.claim_id,
      palo?.claim_digest,
      palo?.resource,
      palo?.effect_contract_digest,
    ];
    if (requiredContext.some((value) => typeof value !== "string" || value.length === 0)) {
      return { decision: "deny", reason: "missing_palo_claim_context" };
    }

    const approval = input.snapshot.approvals;
    if (!approval || approval.status !== "approved") {
      return {
        decision: "escalate",
        reason: "palo_bound_human_approval_required",
        evidence: { artefact: palo.claim_digest },
      };
    }

    if (
      approval.claimDigest !== palo.claim_digest ||
      approval.effectContractDigest !== palo.effect_contract_digest
    ) {
      return { decision: "deny", reason: "palo_approval_digest_mismatch" };
    }

    return {
      decision: "allow",
      reason: "agt_policy_allowed_bound_palo_claim",
      evidence: { artefact: palo.claim_digest },
    };
  }
}
