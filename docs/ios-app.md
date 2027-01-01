# ConXion iPhone app

The app is the live site inside a native shell (Capacitor 9, `ios/`). Web changes reach the app as soon as they are deployed; only native changes (plugins, icon, permissions) need a new App Store build.

Native parts (Apple rule 4.2 — more than a website):

- Push notifications: new 1:1 chat messages (name + text), every bell notification (bookings, requests, references…), join requests for your events. Muted or archived chats don't push.
- Sign in with Apple and Google with the iPhone's own sheets (Google blocks its web sign-in inside apps).
- iOS share sheet, links to other sites in an in-app Safari sheet, conxion.social links open the app (Universal Links), an offline screen, dark launch screen.
- No Stripe or paid verification inside the app (`lib/native-app.ts`), no "Add to Home Screen" banners.

| Piece | File |
|---|---|
| App settings (site address, plugins) | `capacitor.config.ts` |
| Xcode project, icon, permissions, entitlements | `ios/App/` |
| Offline screen | `mobile/www/offline.html` |
| Native features in the web app | `components/native/NativeAppBridge.tsx`, `lib/native/` |
| Push sending | `lib/push/`, `app/api/push/`, `scripts/sql/2027-01-02_push_notifications.sql` |
| Universal Links file | `app/.well-known/apple-app-site-association/route.ts` |

## 1. On your Mac (once)

- Node 24 or newer: `node -v` (Capacitor 9 needs it). If lower: install the LTS from nodejs.org or `brew install node@24`.
- Xcode 26 or newer.
- In the repo: `npm install`

## 2. Run it in the simulator (staging)

```bash
npm run ios:sync:staging   # app opens https://staging.conxion.social
npm run ios:open           # opens Xcode
```

In Xcode: select **App** (left) → **Signing & Capabilities** → Team = your Apple Developer team. Pick an iPhone simulator at the top and press ▶. Email-code sign-in works right away; Apple, Google and push need the steps below.

Later, for the App Store build: `npm run ios:sync` (production, https://conxion.social).

## 3. Apple Developer (developer.apple.com)

1. **Identifiers → App ID** `social.conxion.app` (Xcode's automatic signing can create it). Turn on: **Push Notifications**, **Sign in with Apple**, **Associated Domains**.
2. **Keys → +** → name "ConXion push", tick **Apple Push Notifications service (APNs)** → download the `.p8` (only once). Note the **Key ID**.
3. Your **Team ID** is at the top right of the portal.

## 4. Vercel environment (Preview = staging first, then Production)

| Variable | Value |
|---|---|
| `APNS_KEY_ID` | Key ID from step 3.2 |
| `APNS_TEAM_ID` | Team ID |
| `APNS_PRIVATE_KEY` | the whole `.p8` file, including the BEGIN/END lines |
| `PUSH_DISPATCH_SECRET` | a long random string (e.g. `openssl rand -hex 32`) |
| `APPLE_TEAM_ID` | Team ID (for Universal Links) |
| `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID` | step 6 |
| `NEXT_PUBLIC_GOOGLE_WEB_CLIENT_ID` | the Web client ID Supabase's Google provider already uses |

Redeploy after adding them. Check `https://staging.conxion.social/.well-known/apple-app-site-association` shows JSON with `<TeamID>.social.conxion.app`.

## 5. Supabase (staging first, then production)

1. SQL editor: run `scripts/sql/2027-01-02_push_notifications.sql`. The last line should show `push_triggers = 2`, `devices_rls = true`.
2. Turn pushes on (same secret as `PUSH_DISPATCH_SECRET`):

```sql
insert into public.push_dispatch_settings (id, dispatch_url, secret)
values (true, 'https://staging.conxion.social/api/push/dispatch', '<PUSH_DISPATCH_SECRET>')
on conflict (id) do update set dispatch_url = excluded.dispatch_url, secret = excluded.secret;
```

   Production: the same with `https://conxion.social/api/push/dispatch`.
3. **Authentication → Providers → Apple → Client IDs**: the Services ID first, then `social.conxion.app`.
4. **Authentication → Providers → Google → Client IDs**: the Web client ID first, then the iOS client ID from step 6 (comma-separated).

## 6. Google sign-in in the app

1. Google Cloud Console, the project of the web OAuth client → **APIs & Services → Credentials → Create credentials → OAuth client ID → iOS**, bundle ID `social.conxion.app`.
2. Copy the **client ID** → Vercel `NEXT_PUBLIC_GOOGLE_IOS_CLIENT_ID`, and Supabase (step 5.4).
3. Copy the **iOS URL scheme** (starts with `com.googleusercontent.apps.`) → in `ios/App/App/Info.plist` replace `com.googleusercontent.apps.REPLACE_WITH_IOS_CLIENT_ID` with it.

Until the client ID is set, the app hides the Google button (email code and Apple still work).

## 7. Test on your iPhone

Plug in the iPhone (or same Wi-Fi), pick it at the top of Xcode, ▶. First time: iPhone Settings → General → VPN & Device Management → trust your developer profile.

- [ ] Sign in with email code, with Apple, with Google; sign out and in again
- [ ] After sign-in the app asks once for notifications → Allow
- [ ] From another account (browser), send a chat message → push with name + text → tap opens that chat
- [ ] Booking request / connection request → push with the bell text → tap opens it
- [ ] Request to join your request-only event → push "New request to join" → tap opens the requests
- [ ] Share an event → iOS share sheet
- [ ] A link to another site (e.g. an event's original post) opens in a sheet inside the app
- [ ] Airplane mode, reopen → offline screen → back online → Try again
- [ ] A conxion.social event link in Notes or Messages opens the app on that event
- [ ] Account settings → Delete account works; no Stripe / "Get verified" payment anywhere

## 8. Send it to Apple

1. `npm run ios:sync` (production address).
2. Xcode: **General** → Version (e.g. 1.0) and Build (1, 2, 3… each upload must be higher).
3. **Product → Archive** → **Distribute App → App Store Connect** → Upload. The build shows in TestFlight after processing (10–30 min).
4. App Store Connect listing, privacy labels, demo account and review notes: see the project doc "App Store readiness".

## Updating later

- Site changes: just deploy (the app shows them at next launch).
- Native changes (new plugin, icon, permission text, `capacitor.config.ts`): `npm run ios:sync`, new build number, Archive, upload.
