<!-- cspell:ignore PALO PALOframework sev7enITA -->

# PALO outcome assurance with AGT ACS

> **Status:** Experimental community interoperability example. PALO maintains
> the adapter pattern shown here. It is not an official Microsoft integration,
> certification, sponsorship, or endorsement.

This runnable example connects two complementary controls without changing an
AGT package or public API:

1. AGT Agent Control Specification (ACS) evaluates a `pre_tool_call` snapshot.
2. The external PALO host binds the verdict and approval to an immutable Action
   Claim and Effect Contract.
3. A one-time capability authorizes a synthetic catalog update.
4. PALO-style outcome assurance reads the authoritative catalog state instead
   of trusting the tool result.
5. A different post-state is classified as `mismatch` and places the resource
   on hold even though ACS allowed the original action.

```text
PALO Action Claim + Effect Contract
                 |
                 v
       AGT ACS pre_tool_call
       escalate -> allow / deny
                 |
                 v
       one-time capability -> executor -> receipt
                 |
                 v
       authoritative state reader
       verified / mismatch -> incident hold
```

## Trust boundary

| Stage | Owner in this example |
| --- | --- |
| Pre-action policy verdict and ACS action identity | AGT ACS |
| Immutable claim, approval, and one-time capability | External PALO host |
| Consequential side effect | Synthetic trusted executor |
| Independent post-state read and outcome classification | External PALO verifier |

The adapter rejects an ACS `transform` verdict. A transform changes the
arguments behind an already digest-bound claim, so the transformed arguments
must be proposed as a new PALO Action Claim and evaluated again.

## Scope

The example is deliberately small:

- it adds no dependency to the AGT repository root or any AGT package;
- its only pinned dependency is `agent-control-specification@0.3.1-beta.0`;
- it uses no model, production credential, external service, or consequential
  target system;
- all catalog state, approvals, capabilities, receipts, and incidents are
  synthetic and in memory.

The code models the interoperability seam rather than vendoring the complete
PALO runtime. Production identity, reviewer authentication, key custody,
durable evidence, tenant isolation, and authoritative connector hardening
remain outside this example.

## Files

```text
palo-agt-outcome-assurance/
  bridge.mjs                       PALO claim-to-ACS adapter and verdict mapping
  manifest.yaml                    ACS custom policy and catalog tool declaration
  package.json                     Isolated, pinned example dependency
  run-demo.mjs                     Two deterministic end-to-end scenarios
  test/outcome-assurance.test.mjs  Contract and native ACS tests
```

## Run

Requires Node.js 20 or newer. From this directory:

```bash
npm install
npm run demo
```

Expected output:

```json
{
  "provider": "microsoft-agt-acs",
  "allowedThenVerified": {
    "decision": "allowed",
    "outcome": "verified",
    "resourceHold": false
  },
  "allowedButWrong": {
    "decision": "allowed",
    "outcome": "mismatch",
    "resourceHold": true
  }
}
```

Run the focused tests with:

```bash
npm test
```

Clean up the local installation with:

```bash
rm -rf node_modules
```

## Prior art and project ownership

This example is adapted from the MIT-licensed PALO community adapter and
synthetic catalog demonstration at
[`sev7enITA/PALOframework@c373825`](https://github.com/sev7enITA/PALOframework/tree/c37382507ce0d73bedad567e7ca4d179ec6f36e0/examples/agentic-interface/integrations/microsoft-agt).
The contribution route and trust boundary were proposed in
[Discussion #3647](https://github.com/microsoft/agent-governance-toolkit/discussions/3647).

For AGT's broader pattern for correlating external operation evidence, see
[External Operation Accountability Profiles](../../docs/integrations/external-operation-accountability-profiles.md).
