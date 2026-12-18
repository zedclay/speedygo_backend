# Mandatory handoff codes — isolated host rehearsal (2026-12-18)

No code values appear in this file. Only HTTP status, error codes, lengths and counts.

## Environment

- Host 206.189.115.126. Live `speedygo-api` (PID 182088) and `speedygo_staging` untouched
  (2 orders, no `handoff_proof_required` column after the rehearsal).
- DB `speedygo_handoff_rehearsal` restored from
  `/etc/speedygo/backups/preflight-order-reference-20261218T145129Z.dump` (sha256 prefix 9d240378f692d50e),
  then `20261218_order_reference.sql` (sha256 prefix 096b33b94d663cb9) via `apply_migration.sh`.
- Rehearsal-only fixture change: the test branch `01a2717f…` opening hours set to 24h in the
  rehearsal DB (the run took place outside its configured hours).
- Previous release: `/opt/speedygo/rehearsal/orderref-new/backend` as `sg-handoff-old` on :3911, Redis db 7.
- Candidate (`feat/mandatory-handoff-codes`, tarball sha256 prefix 685cc19a0ccbcdfe) at
  `/opt/speedygo/rehearsal/handoff-new/backend` as `sg-handoff-new` on :3912, Redis db 8.
- Both: push and OTP transports disabled.

## Phases

| Phase | Backend | Result |
| --- | --- | --- |
| legacy-setup: L1 created and left at AT_PICKUP | previous | 5/5 |
| migration `20261219_delivery_handoff_proof_required.sql` while previous release runs | — | exit 0, 0.11 s; rows unchanged 3/3/3/0; column `boolean NOT NULL DEFAULT false`; existing deliveries all false; re-apply no-op; previous release healthy |
| legacy-finish: L1 completes without codes | candidate | 11/11 |
| required: COD journey with codes, distributed-APK request shapes | candidate | 26/26 |
| expiry / regeneration / attempt lock | candidate | 20/20 |
| rollback: previous release on migrated schema, full COD order | previous | 8/8 |

Final rehearsal orders: SG-000001..3 and SG-000006 `required=false`, SG-000004..5 `required=true`; all COMPLETED.

## Output

```
=== legacy-setup (previous release)
PASS  legacy L1: COD order created  — HTTP 201
PASS  legacy L1: driver accepted  — HTTP 200
PASS  legacy L1: previous release reaches AT_PICKUP  — 200/200
PASS  legacy L1: previous release issued no pickup code automatically
PASS  sg-handoff-old: no code values in service log
SUMMARY 5/5 passed

=== legacy-finish (candidate)
PASS  legacy L1: flag is false after migration (legacy)
PASS  legacy L1: candidate reports handoffProofRequired=false  — false
PASS  legacy L1: pickup without code still allowed (no code was issued)  — HTTP 200
PASS  legacy L1: candidate issued no pickup code
PASS  legacy L1: candidate issued no delivery code automatically
PASS  legacy L1: arrive-customer  — HTTP 200
PASS  legacy L1: deliveryProofRequired=false for driver
PASS  legacy L1: COD collected  — HTTP 200
PASS  legacy L1: completed without delivery code (legacy)  — HTTP 200
PASS  legacy L1: order COMPLETED, COD payment SUCCEEDED, collection COLLECTED at expected amount, one earning
PASS  sg-handoff-new: no code values in service log
SUMMARY 11/11 passed

=== required (candidate)
PASS  N1: COD order created  — HTTP 201
PASS  N1: driver accepted  — HTTP 200
PASS  N1: new delivery has handoff_proof_required=true
PASS  N1: merchant cannot read a pickup code before arrival  — HTTP 409 PICKUP_HANDOFF_INVALID_STATE
PASS  N1: no pickup code before arrival
PASS  N1: start-to-pickup + arrive-pickup  — 200/200
PASS  N1: pickup code issued by the system at arrival, before any merchant read
PASS  N1: driver view exposes no code value
PASS  N1 vc8: placeholder code blocked, recoverable  — HTTP 409 PICKUP_HANDOFF_CODE_INVALID
PASS  N1: pickup without code blocked  — HTTP 409 PICKUP_HANDOFF_CODE_INVALID
PASS  N1: merchant (vc4 shape) reads the issued code at AT_PICKUP  — HTTP 200 len=4 attemptsRemaining=4
PASS  N1: merchant read did not issue another code
PASS  N1: correct pickup code accepted  — HTTP 200
PASS  N1: delivery code issued at pickup, before any customer read
PASS  N1: start-delivery + arrive-customer  — 200/200
PASS  N1: driver told a delivery code is required
PASS  access: driver cannot read the pickup or delivery code; customer cannot read pickup; merchant cannot read delivery  — 404/404/404/404
PASS  N1: completion without code blocked  — HTTP 409 DELIVERY_PROOF_REQUIRED
PASS  N1: customer (vc5 shape) reads the already-issued code  — HTTP 200 len=4
PASS  N1: wrong delivery code blocked  — HTTP 409 DELIVERY_PROOF_CODE_INVALID
PASS  N1 COD: correct code before cash collection still blocked by the COD gate  — HTTP 409 DRIVER_DELIVERY_COD_COMPLETION_NOT_READY
PASS  N1 COD: payment still PENDING after the code was accepted
PASS  N1 COD: cash collected at expected amount  — HTTP 200 amountMinor=60000
PASS  N1: completion after COD (code already verified for this assignment)  — HTTP 200
PASS  N1: order COMPLETED, COD payment SUCCEEDED, collection COLLECTED at expected amount, one earning
PASS  sg-handoff-new: no code values in service log
SUMMARY 26/26 passed

=== expiry (candidate)
PASS  N2: COD order created  — HTTP 201
PASS  N2: driver accepted  — HTTP 200
PASS  N2 vc10: arrival confirmed without a code  — HTTP 200
PASS  N2 pickup: correct but expired code blocked  — HTTP 409 PICKUP_HANDOFF_EXPIRED
PASS  N2 pickup: still expired, no silent re-issue  — HTTP 409 PICKUP_HANDOFF_EXPIRED
PASS  N2 pickup: merchant regenerates  — HTTP 200
PASS  N2 pickup: previous code rejected after regeneration  — HTTP 409 PICKUP_HANDOFF_CODE_INVALID
PASS  N2 pickup: attempt limit locks the code  — HTTP 429 PICKUP_HANDOFF_LOCKED
PASS  N2 pickup: correct code refused while locked  — HTTP 429 PICKUP_HANDOFF_LOCKED
PASS  N2 pickup: new code after lock accepted  — HTTP 200
PASS  N2 delivery: correct but expired code blocked  — HTTP 409 DELIVERY_PROOF_EXPIRED
PASS  N2 delivery: still expired, no silent re-issue for the driver  — HTTP 409 DELIVERY_PROOF_EXPIRED
PASS  N2 delivery: customer regenerates  — HTTP 200
PASS  N2 delivery: code whose state lapsed is reported expired  — HTTP 409 DELIVERY_PROOF_EXPIRED
PASS  N2 delivery: attempt limit locks the code  — HTTP 429 DELIVERY_PROOF_LOCKED
PASS  N2 delivery: correct code refused while locked  — HTTP 429 DELIVERY_PROOF_LOCKED
PASS  N2 COD: cash collected  — HTTP 200
PASS  N2 delivery: new code after lock completes the delivery  — HTTP 200
PASS  N2: order COMPLETED, COD payment SUCCEEDED, collection COLLECTED at expected amount, one earning
PASS  sg-handoff-new: no code values in service log
SUMMARY 20/20 passed

=== rollback (previous release on migrated schema)
PASS  rollback R1: COD order created  — HTTP 201
PASS  rollback R1: driver accepted  — HTTP 200
PASS  rollback R1: previous release writes legacy deliveries (DB default false)
PASS  rollback R1: previous release pickup with merchant code  — HTTP 200
PASS  rollback R1: COD collected  — HTTP 200
PASS  rollback R1: previous release completes on migrated schema  — HTTP 200
PASS  rollback R1: order COMPLETED, COD payment SUCCEEDED, collection COLLECTED at expected amount, one earning
PASS  sg-handoff-old: no code values in service log
SUMMARY 8/8 passed
```

## Addendum — in-flight rollback (2026-12-18, ~20:10 UTC)

Same isolated DB. The rolled-back side runs the deployed release `74b68bd`, and both sides share Redis db 8,
as the hosted API does.

| Phase | Backend | Result |
| --- | --- | --- |
| I1 required delivery to AT_PICKUP (pickup code issued) | candidate | 4/4 |
| I1 finished after rollback: no-code pickup blocked (409 PICKUP_HANDOFF_CODE_INVALID), same code read and accepted, COD, completion | 74b68bd | 8/8 |
| I2 required delivery to PICKED_UP (delivery code issued) | candidate | 4/4 |
| I2 finished after rollback: no-code completion blocked (409 DELIVERY_PROOF_REQUIRED), same code read and accepted, COD, completion | 74b68bd | 6/6 |

Financial outcome for both: order COMPLETED, COD payment SUCCEEDED, collection COLLECTED at expected amount,
one earning. No code values in either service log.
