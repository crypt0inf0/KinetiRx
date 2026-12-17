# KinetiRx (Pharma Care Pro) Backend API

Base URL: `http://<host>:<port>/api` (default port `8080`).

## Conventions

- All request/response bodies are JSON (`Content-Type: application/json`).
- All routes except `GET /api/health` and `POST /api/auth/login` require a
  valid JWT access token in the `Authorization: Bearer <token>` header.
- Most routes additionally require the authenticated employee to hold a
  specific permission (a `TabType` string from the frontend's permission
  model) **or** have `role: "admin"` (admins implicitly pass every
  permission check). This is enforced server-side; there is no client-side-only
  authorization anywhere in this API.
- Every non-2xx response uses this envelope:

  ```json
  {
    "type": "validation_error",
    "title": "Human-readable summary",
    "status": 400,
    "errors": [{ "field": "name", "message": "..." }],
    "request_id": "..."
  }
  ```

  `errors` is only present for validation failures. `type` is one of:
  `validation_error` (400), `unauthorized` (401), `forbidden` (403),
  `not_found` (404), `conflict` (409), `internal_error` (500), or an
  endpoint-specific type such as `ocr_extraction_failed` / `ai_request_failed`.

- IDs: entities accept an optional client-supplied `id` string on create; if
  omitted, the server generates a UUID. IDs are immutable after creation.
- Timestamps (`createdAt` / `updatedAt`) are RFC3339 UTC, server-managed —
  never accepted from the client.
- List endpoints currently return the full collection as a JSON array (no
  pagination) — pharmacy-scale data volumes (thousands, not millions, of
  rows per table) don't yet warrant cursor pagination; add it first if this
  API is ever exposed beyond a single store's internal traffic.

## Authentication

### `GET /api/auth/setup-status`
No auth required.

Response `200`: `{ "needsSetup": true }` when the `employees` table is
empty (no admin account exists yet) — the frontend shows a "Create Admin
Account" screen instead of the login form in this case. `false` once any
employee exists.

### `POST /api/auth/setup`
No auth required. Only succeeds once — creates the first admin employee
(id `EMP-ADMIN-1`, role `admin`, every permission) and logs them in. Always
`409 conflict` once any employee row exists; use login instead. This is the
UI-driven alternative to setting `KINETIRX_ADMIN_PASSWORD` before first
boot (see the backend README/`.env.example`) — whichever happens first
wins.

Request:
```json
{ "name": "Jane Doe", "password": "plaintext-password (min 8 chars)" }
```

Response `201`: same shape as `POST /api/auth/login`'s `200`.

### `POST /api/auth/login`
No auth required. Rate-limited per IP (10 requests/minute) against brute-force.

Request:
```json
{ "identifier": "EMP-ADMIN-1", "password": "plaintext-password" }
```
`identifier` matches an employee's `id` OR their `name` (case-insensitive).

Response `200`:
```json
{
  "accessToken": "eyJ...",
  "expiresAt": "2026-08-21T08:23:25Z",
  "user": {
    "id": "EMP-ADMIN-1",
    "name": "Master Admin",
    "desig": "Director & Admin",
    "role": "admin",
    "permissions": ["dashboard", "pos", "..."],
    "mustChangePassword": false
  }
}
```
`401 unauthorized` for any wrong identifier or password (identical error for both, to prevent account enumeration).

`mustChangePassword: true` means this account's current password was set by
an admin (on create, or via a reset through `PUT /api/employees/:id`) and is
treated as temporary — the frontend blocks the rest of the app behind a
forced password-change screen until `PUT /api/auth/password` is called.

### `GET /api/auth/me`
Auth required (any authenticated employee). Re-reads the employee record from
the database (not just JWT claims), so permission edits or a deleted account
take effect immediately rather than waiting for token expiry.

Response `200`: same `user` shape as login's `user` field.
`401 unauthorized` if the employee has since been deleted.

Access tokens expire after **12 hours**. There is no refresh-token endpoint
in this version — the client must re-login after expiry.

### `PUT /api/auth/password`
Auth required (any authenticated employee — self-service only, no admin
override; identity comes from the JWT, never from the request body). Rate-
limited per IP (10 requests/minute).

Request:
```json
{ "currentPassword": "plaintext", "newPassword": "plaintext (min 8 chars)" }
```

Verifies `currentPassword` against the caller's own stored hash before
accepting the change (a valid-but-hijacked session token alone isn't
enough). On success, clears `mustChangePassword` and responds `204`.
`401 unauthorized` if `currentPassword` doesn't match.

---

## Medicines / Inventory — `/api/medicines`
Permission: `inventory` (or `admin` role).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/medicines` | List all medicines/lab-tests, ordered by name |
| GET | `/api/medicines/:id` | Get one medicine |
| POST | `/api/medicines` | Create |
| PUT | `/api/medicines/:id` | Full update |
| DELETE | `/api/medicines/:id` | Delete |

Object shape (request body for POST/PUT, response body for all):
```json
{
  "id": "string (optional on create)",
  "name": "string (required)",
  "company": "string",
  "dist": "string",
  "distributor": "string | null",
  "hsn": "string",
  "batch": "string",
  "pack": "string",
  "salt": "string",
  "generic": "string | null",
  "group": "string",
  "rack": "string",
  "stock": 0,
  "rate": 0,
  "omrp": 0,
  "mrp": 0,
  "scheme": "string",
  "gst": 0,
  "disc": 0,
  "tabsPerStrip": 1,
  "expiry": "YYYY-MM",
  "isLabTest": false,
  "trackStock": true,
  "itemType": "medicine | lab_test",
  "createdAt": "2026-08-21T00:00:00Z",
  "updatedAt": "2026-08-21T00:00:00Z"
}
```

---

## Patients — `/api/patients`
Permission: `patients`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/patients` | List all patients |
| GET | `/api/patients/next-id` | Reserve a patient ID (`patients` or `pos` permission) |
| GET | `/api/patients/:id` | Get one patient |
| POST | `/api/patients` | Create |
| PUT | `/api/patients/:id` | Full update |
| DELETE | `/api/patients/:id` | Delete |

```json
{
  "id": "string",
  "name": "string (required)",
  "phone": "string",
  "age": "string | null",
  "gender": "string | null",
  "ageGender": "string | null",
  "addr": "string | null",
  "address": "string | null",
  "doc": "string | null",
  "doctor": "string | null",
  "reason": "string | null",
  "totalDue": 0,
  "dueAmount": 0,
  "lastDate": "string | null",
  "lastVisitDate": "string | null",
  "totalVisits": 0,
  "purchaseHistory": [{ "date": "string", "items": "string", "amount": 0 }],
  "bloodTests": ["string"],
  "createdAt": "...", "updatedAt": "..."
}
```

---

## Doctor Profiles — `/api/doctors`
Permission: authenticated staff may read profiles for selectors throughout the app; create, update, and delete require `doctors` permission (or `admin` role).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/doctors` | List shared doctor profiles |
| GET | `/api/doctors/:id` | Get one profile |
| POST | `/api/doctors` | Create profile |
| PUT | `/api/doctors/:id` | Update profile |
| DELETE | `/api/doctors/:id` | Delete profile |

Profile names are unique without regard to case or surrounding whitespace.
`name` is required; all other profile fields are optional strings.

```json
{
  "id": "string (optional on create)",
  "name": "Dr. Jane Doe",
  "qualification": "MBBS, MD",
  "specialty": "Cardiology",
  "phone": "string",
  "clinic": "Clinic or hospital",
  "address": "string"
}
```

---

## Due-Khata (patient credit ledger) — `/api/due-khata`
Permission: `due-khata`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/due-khata` | List all due-khata entries |
| GET | `/api/due-khata/:id` | Get one |
| POST | `/api/due-khata` | Create |
| PUT | `/api/due-khata/:id` | Full update |
| DELETE | `/api/due-khata/:id` | Delete |

Bill-specific balances and payment allocations are recorded separately from
the aggregate Due-Khata row. Balances that existed before migration `0018`
remain an **unallocated opening balance**; the system does not guess which
historical invoice they belong to.

```json
{
  "id": "string",
  "patientId": "string | null (FK -> patients.id, ON DELETE SET NULL)",
  "name": "string (required)",
  "phone": "string",
  "addr": "string",
  "doc": "string",
  "reason": "string",
  "due": 0,
  "lastDate": "string",
  "createdAt": "...", "updatedAt": "..."
}
```

### Bill-wise balances and payments

Permission: `pos` or `due-khata` (or `admin`).

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/due-bills?patientRef=...` | List a patient's open invoices and unallocated opening balance |
| POST | `/api/due-payments` | Record an audited payment against selected invoice(s) and/or legacy balance |

`GET /api/due-bills` returns the legacy balance and open invoices with original
and remaining amounts, original totals/discounts, item details, and the most
recent `latestPaymentBillNo`, `latestPaymentAmount`, `latestPaymentRoundOffAmount`,
and `latestPaymentMethod`
when an invoice has been partially paid. Payment responses include each
allocation's amount and authoritative remaining balance after payment. Invoice
allocations also receive a durable `billNo` for the
payment receipt: each payment against `INV-1` is numbered `INV-1-1`,
`INV-1-2`, and so on, including the final payment. A payment allocated to
multiple invoices receives one receipt number per invoice allocation. Legacy
balance allocations do not have an original invoice to suffix. The
`POST /api/due-payments` endpoint requires explicit allocations:

```json
{
  "patientRef": "patient-or-due-entry-id",
  "payment": {
    "method": "Cash",
    "allocations": [
      {
        "kind": "invoice", "invoiceId": "due-invoice-id",
        "amount": 25.00, "roundOffAmount": -0.25
      },
      { "kind": "legacy", "amount": 10.00 }
    ]
  }
}
```

Each allocation's `amount` is the cash collected. Invoice allocations may
include a signed `roundOffAmount` (at most ₹0.50 in either direction); the
invoice balance decreases by `amount - roundOffAmount`. For example, collecting
₹100 against a ₹100.25 balance uses `roundOffAmount: -0.25`, while collecting
₹101 against a ₹100.75 balance uses `roundOffAmount: 0.25`. Legacy opening
balance allocations do not support round-off. Amounts are limited to two
decimal places. Payments and allocations are append-only. The response
includes the resulting aggregate balance and, for invoice allocations, the
receipt number and round-off amount.

---

## Sales History (POS invoices) — `/api/sales`
Append-mostly: **no PUT/DELETE**. Corrections should be recorded as new
sales records (e.g. a return), preserving an audit trail.

| Method | Path | Permission | Purpose |
|---|---|---|---|
| GET | `/api/sales?date=YYYY-MM-DD&patientId=...` | `daily-sales` or `pos` | List, optionally filtered |
| GET | `/api/sales/:id` | `daily-sales` or `pos` | Get one sale |
| POST | `/api/sales` | `pos` | Create a sale |

New sales and returns receive server-assigned sequential invoice numbers
(`INV-1`, `INV-2`, ...). Existing invoice numbers are preserved, and the
sequence continues after any existing numbers matching `INV-N`.

```json
{
  "id": "string",
  "inv": "string | null",
  "invoiceNo": "string | null",
  "date": "YYYY-MM-DD (required)",
  "cust": "string | null",
  "name": "string | null",
  "patient": "string | null",
  "patientId": "string | null (FK -> patients.id, ON DELETE SET NULL)",
  "patientRef": "string | optional (stable patient/due-khata reference for bill-wise balances)",
  "returnOfSaleId": "string | null (original sale id for a return/exchange)",
  "returnOfInvoiceNo": "string | null",
  "phone": "string | null",
  "items": "string | null",
  "qty": "string | null",
  "amt": 0,
  "total": 0,
  "mode": "string (required, e.g. cash/upi/card)",
  "itemsDetail": [{
    "lineId": "string | optional",
    "sourceLineId": "string | optional (required on returned lines)",
    "itemId": "string | optional",
    "unitType": "strip | loose | return | optional",
    "tabsPerStrip": 0,
    "batch": "string | optional",
    "name": "string",
    "qty": 0,
    "price": 0,
    "total": 0
  }],
  "subtotal": 0,
  "discountAmount": 0,
  "discountPercent": 0,
  "doctor": "string | null",
  "address": "string | null",
  "ageGender": "string | null",
  "paidAmount": 0,
  "dueAmount": 0,
  "patientProfile": {
    "id": "same as patientRef",
    "name": "string",
    "phone": "string",
    "age": "string | null",
    "gender": "string | null",
    "ageGender": "string | null",
    "addr": "string | null",
    "address": "string | null",
    "doc": "string | null",
    "doctor": "string | null",
    "reason": "string | null",
    "totalDue": 0,
    "dueAmount": 0,
    "lastDate": "YYYY-MM-DD",
    "lastVisitDate": "YYYY-MM-DD",
    "totalVisits": 1,
    "purchaseHistory": []
  },
  "duePayment": {
    "method": "Cash",
    "allocations": [
      {
        "kind": "invoice", "invoiceId": "due-invoice-id",
        "amount": 25.00, "roundOffAmount": -0.25
      }
    ]
  },
  "createdAt": "...", "updatedAt": "..."
}
```

`duePayment` is optional and is applied in the same transaction as the new
sale. A selected payment failure rolls back the sale as well. A new sale with
a positive `dueAmount` and `patientRef` automatically creates a bill-wise
balance. The sale's own paid/due amounts remain specific to that invoice;
payments against previous invoices are stored in the separate payment ledger.
On successful checkout, the sale response includes a transient `duePayment`
receipt with the selected allocations and their remaining balances; this
receipt is not part of later sale-history reads.
For a new POS customer, `patientProfile` optionally creates the profile in
the same transaction as the sale and links the sale to it. This create-only
checkout path requires `pos` permission; it does not grant POS staff access to
list, read, or edit the patient directory. The sale response sets
`patientProfileCreated` when a new profile was inserted.
If `patientId` is supplied but doesn't reference an existing patient, the
insert fails with `409 conflict` (foreign key violation).

Returns and exchanges are append-only sales records linked with
`returnOfSaleId`. Returned item quantities are negative and must include the
original item's `sourceLineId`; positive lines in the same record represent
replacement purchases. The server locks the original invoice while checking
that cumulative return quantities do not exceed invoiced quantities, then
creates the return record in the same transaction. The return price is
calculated from the original invoice line and its discount, not trusted from
the client. New POS invoices include item and batch metadata. Older invoices
without that metadata require the cashier to select the matching inventory
medicine and batch before returning an item.

---

## Expenses — `/api/expenses`
Permission: `expenses`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/expenses?date=YYYY-MM-DD` | List, optionally filtered by date |
| GET | `/api/expenses/:id` | Get one |
| POST | `/api/expenses` | Create |
| PUT | `/api/expenses/:id` | Full update |
| DELETE | `/api/expenses/:id` | Delete |

```json
{ "id": "string", "date": "YYYY-MM-DD (required)", "cat": "string", "desc": "string", "amt": 0, "createdAt": "...", "updatedAt": "..." }
```

---

## Needed Medicine Orders — `/api/needed-meds`
Permission: `medicine-orders`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/needed-meds` | List all |
| GET | `/api/needed-meds/:id` | Get one |
| POST | `/api/needed-meds` | Create |
| PUT | `/api/needed-meds/:id` | Full update |
| DELETE | `/api/needed-meds/:id` | Delete |

```json
{
  "id": "string",
  "patientId": "string | null (FK -> patients.id, ON DELETE SET NULL)",
  "med": "string (required)",
  "name": "string",
  "phone": "string",
  "dist": "string",
  "time": "string",
  "qty": 0,
  "status": "Distributor Ordered | Processing | Pending | Delivered | Cancelled",
  "createdAt": "...", "updatedAt": "..."
}
```
`status` defaults to `"Pending"` if omitted on create; invalid values return `400`.

---

## OPD Visits — `/api/opd-visits`
Permission: `opd`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/opd-visits` | List all, newest visit date first |
| GET | `/api/opd-visits/:id` | Get one |
| POST | `/api/opd-visits` | Create |
| PUT | `/api/opd-visits/:id` | Full update |
| DELETE | `/api/opd-visits/:id` | Delete |

```json
{
  "id": "string", "name": "string (required)", "phone": "string", "ageSex": "string",
  "doc": "string", "vdate": "string", "rvdate": "string", "btest": "string", "reminder": "string",
  "createdAt": "...", "updatedAt": "..."
}
```

---

## Distributors — `/api/distributors`
Permission: `inventory`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/distributors` | List all |
| GET | `/api/distributors/:id` | Get one |
| POST | `/api/distributors` | Create |
| PUT | `/api/distributors/:id` | Full update |
| DELETE | `/api/distributors/:id` | Delete |

```json
{
  "id": "string", "name": "string (required)", "gstin": "string", "phone": "string", "addr": "string",
  "dlNo": "string | null", "email": "string | null", "contactPerson": "string | null",
  "registeredDate": "string | null", "source": "OCR Purchase Bill | Manual Registration | null",
  "createdAt": "...", "updatedAt": "..."
}
```
Referenced by `medicines.distributor_id` (`ON DELETE SET NULL` — deleting a
distributor never fails or cascades into medicine records).

---

## Marketing Campaigns — `/api/marketing-campaigns`
Permission: `business-dev`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/marketing-campaigns` | List all |
| GET | `/api/marketing-campaigns/:id` | Get one |
| POST | `/api/marketing-campaigns` | Create |
| PUT | `/api/marketing-campaigns/:id` | Full update |
| DELETE | `/api/marketing-campaigns/:id` | Delete |

```json
{
  "id": "string", "doc": "string", "date": "string", "action": "string (required)",
  "status": "7-Day Alert Active | Upcoming | Planned | Completed",
  "createdAt": "...", "updatedAt": "..."
}
```
`status` defaults to `"Planned"` if omitted.

---

## Worksheet Tasks — `/api/worksheet-tasks`
Permission: `business-dev`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/worksheet-tasks` | List all |
| GET | `/api/worksheet-tasks/:id` | Get one |
| POST | `/api/worksheet-tasks` | Create |
| PUT | `/api/worksheet-tasks/:id` | Full update |
| DELETE | `/api/worksheet-tasks/:id` | Delete |

```json
{
  "id": "string", "cat": "string", "desc": "string (required)", "date": "string",
  "status": "Pending | In Progress | Planned | Completed",
  "createdAt": "...", "updatedAt": "..."
}
```
`status` defaults to `"Pending"` if omitted.

---

## Employees — `/api/employees`
`GET` requires `employee-mgmt` permission (or admin). `POST`/`PUT`/`DELETE`
require `role: admin` specifically — permission arrays cannot grant employee
mutation rights, only a real admin role can.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/employees` | `employee-mgmt` | List all (no password/PIN hashes ever included) |
| GET | `/api/employees/:id` | `employee-mgmt` | Get one |
| POST | `/api/employees` | admin | Create |
| PUT | `/api/employees/:id` | admin | Update |
| DELETE | `/api/employees/:id` | admin | Delete |

Create request:
```json
{
  "id": "string (optional)",
  "name": "string (required)",
  "desig": "string",
  "password": "string (required, min 8 chars)",
  "phone": "string | null",
  "role": "admin | staff | ... (default: staff)",
  "pin": "string | null (optional quick-unlock PIN)",
  "permissions": ["pos", "inventory", "..."]
}
```
Update request: same shape, but `password`/`pin` are only changed if
non-empty — omit them to leave the existing credentials untouched. Setting a
new `password` here (an admin resetting someone else's password) marks it
temporary the same as create does — see `mustChangePassword` below.

Response (both, and GET):
```json
{
  "id": "string", "name": "string", "desig": "string", "phone": "string | null",
  "role": "string", "permissions": ["string"], "mustChangePassword": true,
  "createdAt": "...", "updatedAt": "..."
}
```
`password`/`pin` are **never** returned — the underlying bcrypt hashes are
marked `json:"-"` in the Go model and cannot leak through this or any other endpoint.

`mustChangePassword` is always `true` on create, and set back to `true`
whenever an admin sets a new `password` via update — it's cleared only by
the employee themselves via `PUT /api/auth/password`.

Safety rails (all return `409 conflict`):
- Cannot delete or demote (`role` != `admin`) the **last remaining** admin account.
- Cannot delete **your own** account while authenticated as it.

Valid `permissions` values (any of): `dashboard`, `daily-calc`, `daily-sales`,
`pos`, `due-khata`, `medicine-orders`, `inventory`, `inward`, `inward-ocr`,
`opd`, `patients`, `expenses`, `business-dev`, `employee-mgmt`,
`invoice-settings`, `system-reset`. Unknown values return `400`.

---

## Medicine Groups — `/api/medicine-groups`
Permission: `inventory` (or `admin` role). A managed picklist backing
`medicines.group` (labeled "Doctor Specific Group" in the UI — e.g. tagging
stock tied to a particular prescribing doctor's preference); `medicines.group`
itself stays free-text with no FK, so this is purely picker/management UI.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/medicine-groups` | List all, ordered by name |
| GET | `/api/medicine-groups/:id` | Get one |
| POST | `/api/medicine-groups` | Create |
| PUT | `/api/medicine-groups/:id` | Rename |
| DELETE | `/api/medicine-groups/:id` | Delete |

```json
{
  "id": "string (optional on create)", "name": "string (required, unique)",
  "createdAt": "...", "updatedAt": "..."
}
```
Seeded on first migration with the values already in use before this list
was admin-managed: `General`, `Dr. Sayan Majumdar`, `Dr. T.K. Khan`.

## Medicine Pack Types — `/api/medicine-pack-types`
Permission: `inventory` (or `admin` role). A managed picklist used by the
Medicine & Lab Stock Management form; existing stock pack values remain
free-text and are not changed when an option is removed.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/medicine-pack-types` | List all, ordered by name |
| GET | `/api/medicine-pack-types/:id` | Get one |
| POST | `/api/medicine-pack-types` | Create |
| PUT | `/api/medicine-pack-types/:id` | Rename |
| DELETE | `/api/medicine-pack-types/:id` | Delete |

```json
{
  "id": "string (optional on create)", "name": "string (required, unique)",
  "createdAt": "...", "updatedAt": "..."
}
```
Seeded with the existing stock form options: `Strip`, `Bottle`, `Tube`,
`Vial`, `Sachet`, `Box`, `Jar`, `Ampoule`, and `Other`.

---

## Daily Register — `/api/daily-register`
Singleton-per-org record (one row, always). Permission: `daily-calc`.

| Method | Path | Purpose |
|---|---|---|
| GET | `/api/daily-register` | Get the current register (zeroed defaults if never set) |
| PUT | `/api/daily-register` | Upsert (full replace) the register |

```json
{
  "date": "YYYY-MM-DD | null",
  "prevBD": 0, "todaySell": 0, "phonePe": 0, "expenses": 0, "bankShift": 0,
  "isLocked": false, "openingCash": 0, "totalSales": 0, "cashSales": 0,
  "upiSales": 0, "cardSales": 0, "totalExpenses": 0,
  "denominations": { "2000": 0, "500": 0, "100": 0 },
  "closingPhysicalCash": 0, "cashDifference": 0, "isDrawerClosed": false,
  "updatedAt": "..."
}
```

---

## Invoice Config — `/api/invoice-config`
Singleton-per-org record. `GET` requires only authentication (any employee
needs this to print invoices); `PUT` requires `invoice-settings` permission.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/invoice-config` | any authenticated employee | Get current config (defaults if never set) |
| PUT | `/api/invoice-config` | `invoice-settings` | Upsert (full replace) |

```json
{
  "name": "string", "storeName": "string | null", "subtitle": "string | null",
  "dl": "string", "gst": "string", "phone": "string", "waGroup": "string", "showWaGroup": true,
  "addr": "string", "terms": "string",
  "invoiceTitle": "string", "showInvoiceTitle": false, "showTerms": true,
  "logoUrl": "string | null", "retentionMonths": 6, "retentionPolicyNotice": "string | null",
  "autoPurgeOldInvoices": true, "lastPurgeDate": "string | null",
  "director": "string | null", "pharmacist": "string | null", "currency": "string | null",
  "printerType": "thermal_80mm | thermal_58mm | a4",
  "enabledPrinterFormats": ["thermal_80mm", "thermal_58mm", "a4"],
  "reviewBillBeforeCheckout": true, "headerTheme": "string | null", "updatedAt": "..."
}
```
`showInvoiceTitle` defaults to true when a GSTIN is configured and false when it is blank;
`showTerms` and `showWaGroup` default to true. All invoice business/contact fields may be blank.
Visibility settings can be explicitly enabled or disabled in Invoice & WhatsApp Settings.
`enabledPrinterFormats` controls which print formats appear in the POS print preview;
`printerType` must be one of those enabled formats. `reviewBillBeforeCheckout`
controls whether the POS first opens the bill review screen or directly generates
the bill and opens its print preview.

---

## Master Security PIN — `/api/security/master-pin`

A second factor, separate from any employee's login password, required by
the frontend before it unlocks the System Reset controls. Deliberately not
seeded with any default value (a fixed PIN shared across every install would
be a weak-credential anti-pattern) — it starts unset and an admin configures
it explicitly. The hash is never returned to the client, only whether one is
set and the boolean result of a verify attempt. A 4-digit PIN only has
10,000 possible values, so `VerifyMasterPin` locks the account for 15
minutes after 5 wrong attempts, on top of the route's own per-IP rate limit.

| Method | Path | Auth | Purpose |
|---|---|---|---|
| GET | `/api/security/master-pin` | any authenticated employee | `{"isSet": bool, "lockedUntil"?: string}` — never the hash |
| PUT | `/api/security/master-pin` | admin only | Set/rotate the PIN — `{"newPin": "1234", "currentPin"?: "old PIN, required if one is already set"}` |
| POST | `/api/security/master-pin/verify` | any authenticated employee, rate-limited (10/min/IP) | `{"pin": "1234"}` → `{"valid": bool}`; `423 Locked` while locked out |

---

## Encrypted Database Backups — `/api/backup/local`

All backup routes require an authenticated admin. Archives use AES-256-GCM;
the encryption key is derived from `BACKUP_ENCRYPTION_KEY` when configured,
otherwise from `JWT_SECRET`. Keep the selected secret stable and protected:
archives cannot be restored without it. Restore operations replace the live
database rather than merging records and require explicit `RESTORE` confirmation.

| Method | Route | Description |
|---|---|---|
| `GET` | `/api/backup/local` | Returns schedule settings, server storage directory, and backup history. |
| `PUT` | `/api/backup/local` | Saves `{ "enabled": true, "frequency": "daily", "timeZone": "Asia/Kolkata", "retainCount": 30 }`. Frequency is `daily`, `weekly`, or `monthly`. |
| `POST` | `/api/backup/local` | Creates and verifies an encrypted backup. Optional body: `{ "source": "manual" }`; `pre_reset` is used by factory reset. |
| `GET` | `/api/backup/local/:id/download` | Downloads a stored encrypted archive. |
| `POST` | `/api/backup/local/:id/restore` | Restores a stored archive. Body must be `{ "confirm": "RESTORE" }`. |
| `POST` | `/api/backup/local/restore-upload` | Restores an uploaded encrypted archive (`multipart/form-data`: `file` and `confirm=RESTORE`; max 20 GB). |

When enabled, scheduled backups are attempted after the first successful login
in each configured daily, weekly, or monthly period. A database uniqueness
constraint prevents duplicate period backups; failed attempts can be retried.
Factory reset creates and verifies a `pre_reset` archive first and aborts
without deleting application data if that backup fails. Docker and the Windows
installer provide persistent backup directories; other deployments should set
`BACKUP_DIRECTORY` to persistent storage.

S3 uploads from the current version also use encrypted archives. S3 objects
created by older versions were plaintext and are not accepted by the current
restore flow; verify a new encrypted archive before removing older bucket
objects, and handle any legacy copies according to your data-protection policy.

## Live Sync — `GET /api/events/stream`

Server-Sent Events feed for multi-device/multi-counter live sync: when one
counter's mutation commits (sales, medicines, due-khata, daily register,
needed-meds), every other connected client is told which resource changed —
`data: {"resource": "sales"}` — and re-fetches it through the normal
authorized REST endpoint. The stream never carries row data itself, so a
client can only ever refresh data it was already allowed to read.

Not behind the shared `Authenticate` middleware because the browser's native
`EventSource` API cannot set an `Authorization` header — the access token is
passed as a query parameter instead (`?token=...`) and is still fully
verified against the same JWT issuer as every other route. A 25-second
heartbeat comment (`: ping`) keeps the connection alive through
proxies/load-balancers that would otherwise time out an idle stream.

---

## AI-Powered Endpoints

Both call the Gemini REST API (`gemini-3.7-flash`, `generateContent`)
directly via `net/http` using `GEMINI_API_KEY` from the environment. When
that variable is unset, both return a fallback response (`success: false,
fallback: true`) instead of erroring, so the frontend can degrade gracefully.

### `POST /api/ocr/parse-bill`
Permission: `inward-ocr`.

Request (send either `imageBase64` or `textContent`, not both):
```json
{
  "imageBase64": "data:image/jpeg;base64,... (optional; data: prefix stripped automatically)",
  "mimeType": "image/jpeg (default)",
  "textContent": "raw OCR/plain text of the invoice (optional, used if imageBase64 absent)",
  "distributorHint": "string (optional, currently informational only — not sent to Gemini)"
}
```
`400` if neither `imageBase64` nor `textContent` is supplied.

Success response (Gemini configured, valid JSON extracted):
```json
{
  "success": true,
  "data": {
    "distributor": "string", "gstin": "string", "phone": "string", "address": "string",
    "invNo": "string", "invDate": "YYYY-MM-DD", "totalCost": 0.0,
    "items": [{ "name": "string", "company": "string", "salt": "string", "pack": "string",
      "hsn": "string", "batch": "string", "exp": "YYYY-MM", "qty": 0, "rate": 0.0,
      "dmrp": 0.0, "mrp": 0.0, "scheme": "string", "disc": 0.0, "gst": 0.0 }]
  }
}
```
If Gemini's response isn't valid JSON: `{"success": true, "rawText": "...", "data": null}`.

Fallback (no `GEMINI_API_KEY`):
```json
{ "success": false, "fallback": true, "message": "GEMINI_API_KEY not configured on server. Using built-in pharmaceutical OCR engine." }
```
Gemini call failure: `500` with `type: "ocr_extraction_failed"`.

### `POST /api/ai/ask`
No specific permission beyond authentication (any logged-in employee may
consult the assistant).

Request:
```json
{ "prompt": "string (required)", "medicineContext": "string (optional)" }
```

Success response:
```json
{ "success": true, "response": "Gemini's clinical-pharmacist-styled answer text" }
```
Fallback (no `GEMINI_API_KEY`):
```json
{ "success": false, "fallback": true, "message": "AI assistant is operating in offline mode.", "response": "Clinical Pharmacist Advisory: For <prompt>, ..." }
```
Gemini call failure: `500` with `type: "ai_request_failed"`.

---

## Health Check

### `GET /api/health`
No auth required.
```json
{ "status": "ok", "timestamp": "2026-08-21T00:00:00Z" }
```

---

## Deliberately not implemented

The old prototype exposed `/api/state/sync` and `/api/state/reset` — a
single flat JSON blob synced/replaced wholesale with no auth at all. That
model is replaced entirely by the per-entity REST resources above (each with
its own table, real FKs, and real authorization), so there is no equivalent
"sync the whole blob" or "wipe everything" endpoint in this backend. If a
bulk "factory reset" / "new store onboarding" flow is still needed, it
should be a new, explicitly admin-gated endpoint built on top of these
tables — intentionally left out of this pass rather than resurrected as an
unauthenticated bulk-write foot-gun.
