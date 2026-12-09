# CricEco Grounds - Partner Sync Integration Guide (Flutter / Supabase Team)

This guide enables the **CricEco Flutter Mobile App** (or any authorized partner) to discover verified cricket grounds, check live calendar & slot availability, hold slots atomically for 30 minutes, submit payment proofs (or partner-verified refs), and receive real-time **HMAC-SHA256 webhooks** when Ground Owners approve or reject bookings — with zero shared databases.

---

## 1. Base URLs & Interactive Specs

| Environment | API Base URL | OpenAPI / Swagger UI | OpenAPI JSON |
| :--- | :--- | :--- | :--- |
| **Local Dev** | `http://localhost:4000/api/v1` | `http://localhost:4000/api/docs` | `docs/openapi.json` |
| **AWS App Runner** | `https://<apprunner-domain>/api/v1` | `https://<apprunner-domain>/api/docs` | `https://<apprunner-domain>/api/docs-json` |

Import [criceco-grounds.postman_collection.json](./criceco-grounds.postman_collection.json) into Postman for instant end-to-end testing.

---

## 2. Obtaining Partner Credentials

1. A CricEco Admin signs into the Admin Console (`/admin/api-clients`).
2. Clicks **Register New Partner Client** with:
   - `clientId`: `criceco-mobile-app`
   - `webhookUrl`: your Supabase Edge Function or backend endpoint (e.g. `https://<project>.supabase.co/functions/v1/criceco-ground-webhook`)
3. Save the one-time generated credentials in your backend secrets (never ship `X-API-Key` in a public client APK without proxying through a Supabase Edge Function):
   - `X-Client-Id`: `criceco-mobile-app`
   - `X-API-Key`: `ce_live_...`
   - `WEBHOOK_SECRET`: `whsec_...`

---

## 3. End-to-End Booking Sync Flow

### Step A — Discover Active Grounds & Live Calendar (Public, No Auth Required)
1. **Search Cities (436 Pakistan Cities):** `GET /public/cities?q=lahore`
2. **Browse Active Grounds:** `GET /public/grounds?cityId=225&pitchType=turf`
3. **Ground Details (Gallery, 3-Tile Specs, Amenities, Payment Policy):** `GET /public/grounds/{groundId}`
4. **Month Calendar Fill States (`available` / `partial` / `full`):** `GET /public/grounds/{groundId}/availability?month=2026-12`
5. **Live Day Slots & Dynamic Prices (PKT UTC+5):** `GET /public/grounds/{groundId}/slots?date=2026-12-12`

### Step B — Atomically Hold a Slot for 30 Minutes (`POST /integration/bookings/hold`)
Headers:
```http
Content-Type: application/json
X-Client-Id: criceco-mobile-app
X-API-Key: ce_live_...
```
Body:
```json
{
  "groundId": "uuid-of-ground",
  "slotDate": "2026-12-12",
  "startTime": "18:30",
  "endTime": "21:30",
  "externalRefId": "match_98412",
  "customer": {
    "name": "Hamza Khan",
    "phone": "0300-1234567",
    "email": "hamza@club.pk",
    "clubName": "Model Town CC",
    "opponentClubName": "Gulberg XI"
  }
}
```
Response (`201 Created`):
- Returns `bookingId`, `bookingCode` (`CEG-XXXXXX`), `holdExpiresAt` (+30 min), authoritative server-side `pricing` (`totalPricePkr`, `requiredAdvancePkr`, `balanceDueAtGroundPkr`), and `ownerPaymentAccounts` (`JazzCash`, `EasyPaisa`, `Raast`, `Bank IBAN`) to display directly inside the Flutter payment screen.
- If another user/channel already holds or booked that slot, PostgreSQL's `btree_gist` exclusion lock immediately returns **`409 Conflict`** (`code: "SLOT_CONFLICT"`).

### Step C — Upload Payment Receipt to Private S3 (Optional for `pay_at_ground` or `partner_verified`)
1. `POST /integration/bookings/{bookingId}/receipt-presign` with `{ "contentType": "image/jpeg" }` -> returns `{ s3Key, uploadUrl }`.
2. Upload image bytes directly via HTTP `PUT` to `uploadUrl` with header `Content-Type: image/jpeg`.

### Step D — Submit Payment Proof (`POST /integration/bookings/{bookingId}/submit-payment`)
```json
{
  "paymentMethod": "jazzcash",
  "transactionId": "JC-20261212-88412",
  "receiptS3Key": "receipts/<bookingId>/<uuid>.jpg",
  "claimedAmountPkr": 5850
}
```
- Transitions booking to `pending_owner_approval`.
- **Anti-fraud:** Reusing an existing Transaction ID returns **`409 Conflict`** (`code: "DUPLICATE_TRANSACTION_ID"`).
- **Hold timeout:** Submitting after 30 minutes returns **`422 Unprocessable Entity`** (`code: "HOLD_EXPIRED"`).

### Step E — Poll Status or Receive Real-Time Webhooks
- **Poll by Booking ID:** `GET /integration/bookings/{bookingId}`
- **Poll by CricEco Match ID:** `GET /integration/bookings/by-external-ref/{externalRefId}`
- **Cancel Booking:** `POST /integration/bookings/{bookingId}/cancel` with `{ "reason": "Match rescheduled" }`

---

## 4. Verifying HMAC-SHA256 Webhooks (Supabase Edge Function / Deno / Node)

Every outbound webhook (`booking.payment_submitted`, `booking.confirmed`, `booking.rejected`, `booking.expired`, `booking.cancelled`) includes:
- `X-CricEco-Event`: event type
- `X-CricEco-Delivery-Id`: unique outbox delivery UUID (use for idempotency)
- `X-CricEco-Timestamp`: Unix epoch seconds
- `X-CricEco-Signature`: `sha256=<hex-hmac>` computed over `${timestamp}.${rawBody}`

### TypeScript / Supabase Edge Function Verification Example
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

### Dart (Flutter Gateway) Example
```dart
class CricEcoGroundsGateway {
  final String baseUrl;
  final String clientId;
  final String apiKey;

  CricEcoGroundsGateway({
    required this.baseUrl,
    required this.clientId,
    required this.apiKey,
  });

  Map<String, String> get _partnerHeaders => {
        'Content-Type': 'application/json',
        'X-Client-Id': clientId,
        'X-API-Key': apiKey,
      };
}
```

---

## 5. Error Code Contract

| HTTP | `code` | Meaning | Recommended App Handling |
| :--- | :--- | :--- | :--- |
| `400` | `VALIDATION_ERROR` | Invalid payload or business rule | Show `message` inline to user |
| `401` | `UNAUTHORIZED` | Missing/invalid API key or JWT | Check credentials / refresh token |
| `403` | `FORBIDDEN` | Resource owned by another client/owner | Block action |
| `404` | `NOT_FOUND` | Ground or booking not found | Refresh list |
| `409` | `SLOT_CONFLICT` | Slot already held/booked (`btree_gist`) | Refresh day slots & prompt alternate slot |
| `409` | `DUPLICATE_TRANSACTION_ID` | TID already submitted on another booking | Ask captain to check receipt TID |
| `422` | `HOLD_EXPIRED` | 30-min hold window elapsed | Restart slot hold |
