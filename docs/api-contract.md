# REST API

`GET /health` pings MongoDB and returns `200` with `{"status":"ok"}` or `503` with `{"status":"unavailable"}`.

The routes below are relative to `/api/v1`. Send `Authorization: Bearer <accessToken>` on protected requests. IDs are strings, dates are ISO 8601 UTC strings, and successful JSON responses use status `200`.

## Sign-in

`POST /auth/login` accepts JSON with `email` and `password`. It returns `accessToken`, `expiresIn` (3,600 seconds), and `user` with `id`, `displayName`, `role`, and `companyId`. Technician logins also include `technician` with `id` and `displayName`.

## Manager dispatch

Requires a manager account with a company membership.

| Route | Request body | Result |
| --- | --- | --- |
| `GET /dispatch/inbox` | — | `{ requests }`, ordered by arrival time. |
| `POST /dispatch/:id/claim` | — | The updated company work order, now `claimed`. |
| `GET /dispatch/technicians` | — | `{ technicians }` from the manager's company, each with `id` and `displayName`. |
| `POST /dispatch/:id/assign` | JSON with `technicianId` | The updated company work order, now `assigned`. |
| `GET /dispatch/company` | — | `{ companyName, workOrders }`, with orders sorted by scheduled start time. |
| `GET /dispatch/company/:id` | — | The company work order detail. |

Inbox items include `id`, `title`, `receivedAt`, `scheduledStartAt`, and `scheduledEndAt`. Company summaries replace `receivedAt` with `status`. Company details add `address`, `description`, `claimedAt`, and `technician`. The last two fields can be `null`.

## Technician work orders

Requires a technician account. Orders are scoped to that technician.

| Route | Request body | Result |
| --- | --- | --- |
| `GET /work-orders` | — | `{ workOrders }`, ordered by scheduled start time. |
| `GET /work-orders/:id` | — | The work order detail. |
| `POST /work-orders/:id/start` | — | The updated detail, now `in_progress`. |
| `POST /work-orders/:id/complete` | Multipart form with `note` and JPEG `photo` | The updated detail, now `completed`. |
| `GET /work-orders/:id/report/photo` | — | `200` with `image/jpeg` for local storage or `302` with a presigned R2 URL. |

Each summary includes `id`, `title`, `status`, `scheduledStartAt`, and `scheduledEndAt`. The detail adds `address`, `description`, `startedAt`, `history`, and `report`. History entries contain `status`, `at`, and `actorId`. The report is `null` until completion, then contains `note`, `completedAt`, and `photoPath`.

Completion requires an `in_progress` order, a trimmed note of 1–1,000 characters, and a decodable JPEG up to 5 MiB. If the upload is interrupted, read the order before retrying. A `completed` status confirms the report was saved.

Request `report.photoPath` with the API token. For R2, follow the redirect with a GET that omits the API token. The signed URL expires after five minutes.

## Errors

| Status | Meaning |
| --- | --- |
| `400` | Invalid input. |
| `401` | Invalid credentials or a missing, invalid, or expired token. |
| `403` | The account lacks the required role or company membership. |
| `404` | The resource is missing or outside the account's scope. |
| `409` | The current status prevents the requested transition. |
| `413` | The photo exceeds the size limit. |
| `415` | The photo format is unsupported. |
| `503` | The service is temporarily unavailable. |
