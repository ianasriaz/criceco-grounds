# CricEco Grounds - Partner Sync Integration Guide (Flutter / Supabase Team)

This guide enables the **CricEco Flutter Mobile App** (or any authorized partner) to discover verified cricket grounds, check live calendar & slot availability, hold slots atomically for 30 minutes (single-payer or 2-club split), submit payment proofs with actor identity, track per-club manual refunds, and receive real-time **HMAC-SHA256 webhooks** — with zero shared databases.

---

## 1. Base URLs & Interactive Specs

| Environment | API Base URL | OpenAPI / Swagger UI | OpenAPI JSON |
| :--- | :--- | :--- | :--- |
| **Live (AWS HTTPS)** | `https://d10ucv6zqh2nlj.cloudfront.net/api/v1` | `https://d10ucv6zqh2nlj.cloudfront.net/api/docs` | `https://d10ucv6zqh2nlj.cloudfront.net/api/docs-json` |
| **Local Dev** | `http://localhost:4000/api/v1` | `http://localhost:4000/api/docs` | `docs/openapi.json` |

Import [criceco-grounds.postman_collection.json](./criceco-grounds.postman_collection.json) into Postman for instant end-to-end testing.

---

## 2. Authentication, Idempotency & Rate Limits

- **Partner Headers (required on `/integration/bookings/*`):**
  - `X-Client-Id`: `criceco-mobile-app`
  - `X-API-Key`: `ce_live_...` (store only in Supabase Edge Function secrets; never in Flutter client code)
- **Booking Window Guardrails (Partner Holds):** `POST /integration/bookings/hold` enforces a maximum **60-day booking horizon** and a minimum **5-hour same-day lead time** before match start.
- **Immutable Per-Club Shares:** When `paymentShares` is supplied at hold time, exact `expectedBalancePkr` per club is locked server-side (`sum(advance + balance) = totalPricePkr`, odd PKR 1 to `paymentShares[0]`) and strictly validated when the Ground Owner collects each club's match-day balance.
- **Idempotency (`Idempotency-Key` header, optional, up to 128 chars):**
  - Supported on `POST /integration/bookings/hold`, `POST /integration/bookings/{id}/submit-payment`, and `POST /integration/bookings/{id}/cancel`.
  - Uses an **atomic claim-before-execute database lock** so concurrent retries never double-execute. Retrying with the same key and identical payload replays the exact original response (24h TTL); reusing a key with a different payload returns `409 IDEMPOTENCY_CONFLICT`.
- **Credential Rotation:** Admins can rotate `X-API-Key` and `Signing Secret` in-place (`/admin/api-clients/{id}/rotate`) with a 24-hour grace window on the previous API key without losing access to existing bookings.
- **Rate Limits:** All endpoints emit `X-RateLimit-Limit`, `X-RateLimit-Remaining`, and `X-RateLimit-Reset`. Exceeding limits returns `429 RATE_LIMITED` with `Retry-After`.
- **Security Isolation:** Unauthenticated `/public/bookings/*` routes reject any partner-created (`source = criceco_app`) booking with `403 FORBIDDEN`.

---

## 3. End-to-End Booking Sync Flow (Single & Two-Club 50/50 Split)

### Step A — Discover Active Grounds & Live Calendar (Public, No Auth Required)
1. **Search Cities (436 Pakistan Cities, includes `geonamesId`):** `GET /public/cities?q=lahore`
2. **Browse Active Grounds:** `GET /public/grounds?cityId=225&pitchType=turf` (`cityId` must be a positive integer)
3. **Ground Details (Gallery, 3-Tile Specs, Amenities, Payment Policy):** `GET /public/grounds/{groundId}`
4. **Month Calendar Fill States (`available` / `partial` / `full`):** `GET /public/grounds/{groundId}/availability?month=2026-12`
5. **Live Day Slots & Dynamic Prices (PKT UTC+5):** `GET /public/grounds/{groundId}/slots?date=2026-12-12`

### Step B — Atomically Hold a Slot for 30 Minutes (`POST /integration/bookings/hold`)
Supports both **single-payer** (default) and **two-club split** (`expectedPayersCount: 2` + `paymentShares`, including odd-rupee 50/50 splits) plus `actor` identity:
```json
{
  "groundId": "uuid-of-ground",
  "slotDate": "2026-12-12",
  "startTime": "18:30",
  "endTime": "21:30",
  "externalRefId": "match_98412:1",
  "expectedPayersCount": 2,
  "paymentShares": [
    { "payerRef": "club_challenger", "clubName": "Model Town CC", "expectedAdvancePkr": 2001 },
    { "payerRef": "club_opponent", "clubName": "Gulberg XI", "expectedAdvancePkr": 2000 }
  ],
  "actor": { "name": "Hamza Khan", "role": "club_owner", "clubName": "Model Town CC" },
  "customer": {
    "name": "Hamza Khan",
    "phone": "0300-1234567",
    "clubName": "Model Town CC",
    "opponentClubName": "Gulberg XI"
  }
}
```
Response (`201 Created`):
- Returns `bookingId`, `bookingCode` (`CEG-XXXXXX`), `holdExpiresAt` (+30 min), `createdAt`, `expectedPayersCount`, `paymentShares`, `holdActor`, authoritative server-side `pricing` (`totalPricePkr`, `requiredAdvancePkr`, `balanceDueAtGroundPkr`), and `ownerPaymentAccounts`.

### Step C — Upload Payment Receipt to Private S3
1. `POST /integration/bookings/{bookingId}/receipt-presign` with `{ "contentType": "image/jpeg" }` -> returns `{ s3Key, uploadUrl, expiresInSeconds: 300 }`.
2. Upload bytes directly via HTTP `PUT` to `uploadUrl` with matching `Content-Type` header (`content-type` is bound in the S3 signature).

### Step D — Submit Payment Proof (`POST /integration/bookings/{bookingId}/submit-payment`)
On a 2-club split booking, call this once per club with each club's `payerRef`, `payerClubName`, `receiptS3Key`, `transactionId`, `claimedAmountPkr`, and `actor`:
```json
{
  "paymentMethod": "jazzcash",
  "transactionId": "JC-20261212-88412",
  "receiptS3Key": "receipts/<bookingId>/<uuid>.jpg",
  "claimedAmountPkr": 2001,
  "payerRef": "club_challenger",
  "payerClubName": "Model Town CC",
  "actor": { "name": "Ali Raza", "role": "manager", "clubName": "Model Town CC" }
}
```
- After Club 1 submits on a 2-club split: booking remains `held` (preserving the 30-min window for Club 2) and emits `booking.payment_submitted` with `allPayersSubmitted: false`.
- Once Club 2 submits: booking transitions to `pending_owner_approval`, sets `approvalDeadline` (+6 hours), clears `holdExpiresAt`, and emits `booking.payment_submitted` with `allPayersSubmitted: true`.
- If the 30-min hold expires after only Club 1 paid: Club 1's proof is voided (unlocking their TID) and a `pending` refund record is automatically created in `refunds[]`!

### Step E — Poll Status, Refunds & Cancel
- **Poll by Booking ID:** `GET /integration/bookings/{bookingId}` — returns `status`, `paymentStatus`, `approvalDeadline`, `createdAt`, `holdActor`, `cancelledBy` (`partner | owner | admin`), `cancelledByActor`, `cancelledAt`, `latestProof`, full `payments[]`, and full `refunds[]`.
- **Poll by CricEco Match Ref:** `GET /integration/bookings/by-external-ref/{externalRefId}` — deterministically prefers an active booking first, then newest `createdAt`.
- **Preview Cancellation Fee Quote:** `GET /integration/bookings/{bookingId}/cancel-quote` — returns exact server-computed Option A policy quote (`0%` fee for `>= 24h` before match start or unconfirmed holds; `20%` of total price capped at paid advance, split 50/50 with odd PKR 1 to `paymentShares[0]`, if partner cancels a `confirmed` booking `< 24h` before match start). Owner/admin cancellations always carry `0%` fee.
- **Cancel Booking:** `POST /integration/bookings/{bookingId}/cancel` with `{ "reason": "Match rescheduled", "actor": { "name": "Hamza Khan", "role": "club_owner", "clubName": "Model Town CC" } }` — applies the exact Option A fee quote, releases slot, voids pending proofs (freeing TIDs) & commission, queues per-club refunds with exact `cancellationFeePkr` + `netRefundPkr`, and emits `booking.cancelled` with `cancelledBy: "partner"` and `perPayerRefunds[]`.

---

## 4. Verifying HMAC-SHA256 Webhooks (9 Event Types)

Every outbound webhook is always signed with `X-CricEco-Signature` (unsigned deliveries are never sent) and includes:
- `X-CricEco-Event`: one of:
  1. `booking.payment_submitted` (per-club submission, includes `payerRef`, `actor`, `allPayersSubmitted`)
  2. `booking.payment_verified` (per-club owner verification, includes `proofId`, `payerRef`, `allPayersVerified`)
  3. `booking.confirmed` (all advance payments verified & booking confirmed)
  4. `booking.rejected` (owner rejection or 6-hour approval timeout; includes `rejectedProofId`, `rejectedPayerRef`, `refundsCreatedCount`)
  5. `booking.expired` (30-min hold expiry, both scheduled job & late-submit paths)
  6. `booking.cancelled` (includes `cancelledBy: "partner" | "owner" | "admin"`, `cancelledByActor`, `cancelledAt`, `cancellationReason`, `refundsCreatedCount`)
  7. `booking.balance_collected` (per-club or full match-day balance recorded by owner)
  8. `booking.completed` (balance reached 0 PKR & booking completed)
  9. `booking.refund_updated` (owner updated manual refund status `pending | initiated | completed | disputed` + `refundTransactionId`)
- `X-CricEco-Delivery-Id`: unique outbox delivery UUID (same across retries; use for idempotency)
- `X-CricEco-Timestamp`: Unix epoch seconds (fresh on each retry; enforce ±300s replay window)
- `X-CricEco-Signature`: `sha256=<hex-hmac>` computed over `${timestamp}.${rawBody}`

```ts
import crypto from 'node:crypto';

export function verifyCricEcoWebhook(
  secret: string,
  timestampHeader: string,
  signatureHeader: string,
  rawBody: string,
): boolean {
  const ts = Number(timestampHeader);
  if (!Number.isFinite(ts) || Math.abs(Math.floor(Date.now() / 1000) - ts) > 300) {
    return false;
  }
  const expected =
    'sha256=' +
    crypto.createHmac('sha256', secret).update(`${ts}.${rawBody}`, 'utf8').digest('hex');

  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(signatureHeader.trim(), 'utf8');
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
```

---

## 5. Error Code Contract

| HTTP | `code` | Meaning | Recommended App Handling |
| :--- | :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Invalid payload, UUID, or business rule | Show `error.message` inline |
| `401` | `UNAUTHORIZED` | Missing/invalid API key or JWT | Verify Edge Function secrets |
| `403` | `FORBIDDEN` | Resource owned by another client or wrong route | Block action |
| `404` | `NOT_FOUND` | Ground or booking not found | Refresh list |
| `409` | `SLOT_CONFLICT` | Slot already held/booked (`btree_gist`) | Refresh day slots & prompt alternate slot |
| `409` | `DUPLICATE_TRANSACTION_ID` | TID already active/verified on another booking | Ask captain to check receipt TID |
| `409` | `IDEMPOTENCY_CONFLICT` | `Idempotency-Key` reused with a different body | Generate a fresh key for new payloads |
| `422` | `HOLD_EXPIRED` | 30-min hold window elapsed | Restart slot hold |
| `422` | `INVALID_STATE_TRANSITION` | Transition not valid from current status | Refresh via `GET /integration/bookings/{id}` |
| `429` | `RATE_LIMITED` | Too many requests | Respect `Retry-After` header |
