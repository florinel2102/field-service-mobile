# Architecture

| Path | Responsibility |
| --- | --- |
| `apps/api` | Fastify API organized into authentication, dispatch, and work order modules. |
| `apps/mobile` | Expo Router app with sign-in, dispatch, and technician work order screens. |
| `compose.yaml` | Local MongoDB for development. |

## Work order lifecycle

A single MongoDB document follows each request from `available` to `claimed`, `assigned`, `in_progress`, and `completed`. Managers share the inbox. After a claim, company work is visible to the claiming company, and technician work is visible to the assigned technician. Conditional updates ensure that only one concurrent request can make each transition.

The mobile app stores the session in Expo SecureStore. The API verifies the JWT and checks the account's current role. After an interrupted report upload, the app reloads the order to see whether the server saved it before retrying.

## Report photo storage

The API stores photos in `apps/api/.data/photos` by default. To use Cloudflare R2, create a private bucket with credentials scoped to read and write objects in that bucket. Set these variables in `apps/api/.env` and restart the API.

```dotenv
PHOTO_STORAGE_DRIVER=r2
R2_ENDPOINT=https://your-account-id.r2.cloudflarestorage.com
R2_BUCKET=your-private-demo-bucket
R2_ACCESS_KEY_ID=your-access-key-id
R2_SECRET_ACCESS_KEY=your-secret-access-key
```

The report photo route checks work order ownership before streaming the local JPEG or redirecting to a five-minute presigned R2 URL. Each completion attempt uses a unique photo key, so a competing request can remove its own upload without affecting the saved report.
