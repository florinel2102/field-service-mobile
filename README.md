# Field Service Mobile

A portfolio app for field service managers and technicians. Managers claim incoming requests and assign jobs to their team. Technicians start assigned jobs and complete them with a note and photo.

[Watch the one-minute iOS demo](docs/field-service-demo.mp4)

The mobile app uses Expo and React Native. The API uses Fastify, TypeScript, and MongoDB.

## Run locally

Install Node.js 24 (24.3 or later), npm, and Docker with Compose. Use Expo Go for SDK 58 on a device, the iOS Simulator, or the Android Emulator.

From the repository root, install dependencies, configure the local environment, and seed MongoDB.

```sh
npm ci
test -f apps/api/.env || cp apps/api/.env.example apps/api/.env
test -f apps/mobile/.env || cp apps/mobile/.env.example apps/mobile/.env
grep -q '^JWT_SECRET=' apps/api/.env ||
  node -p '"\nJWT_SECRET=" + require("node:crypto").randomBytes(32).toString("hex")' >> apps/api/.env
docker compose up -d --wait mongo
npm run seed:demo
```

Set `EXPO_PUBLIC_API_URL` in `apps/mobile/.env` for the device you plan to use.

| Device | API URL |
| --- | --- |
| iOS Simulator | `http://127.0.0.1:3000` |
| Android Emulator | `http://10.0.2.2:3000` |
| Phone on the same Wi-Fi network | `http://<computer-lan-ip>:3000` |

For a physical phone, also set `HOST=0.0.0.0` in `apps/api/.env`.

Start the API and Expo in separate terminals.

```sh
npm run dev:api
```

```sh
npm run dev:mobile
```

Scan the Expo QR code on a phone, or press `i` for iOS or `a` for Android in the Expo terminal.

## Try the demo

The seed creates fictional companies, accounts, and work orders. The demo buttons fill in the sign-in form.

1. Choose **Manager demo** and sign in. Claim a request in **Available requests**, open it in **Company work**, and assign it to Alex Demo.
2. Sign out, choose **Technician demo**, and sign in. Open the assigned order, tap **Start work**, and add a note and photo. Use **Take photo** on a phone or **Attach demo photo** in Expo development mode.
3. Tap **Complete work** and reopen the order to view its saved report. The manager can see its completed status in **Company work**.

## Checks

```sh
npm run typecheck
npm run build:api
npm run test:integration
```

Integration tests use an isolated MongoDB container. GitHub Actions runs the same checks.

## Documentation

- [Architecture and photo storage](docs/architecture.md)
- [REST API reference](docs/api-contract.md)

## License

[MIT License](LICENSE)
