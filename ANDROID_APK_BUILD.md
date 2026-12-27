# Workledger — Android APK & Mobile Build Guide

This workspace includes **Capacitor Android configuration (`capacitor.config.ts`)**, a **GitHub Actions APK workflow (`.github/workflows/android-apk.yml`)**, **PWA mobile installability**, and **Firebase Cloud Messaging (FCM)** support for foreground and background push notifications.

Because this web build sandbox runs Node.js 22 and does not include Java, Gradle, or the Android SDK, the native `android/` project and installable `.apk` cannot be compiled directly here. Generate the `.apk` using **either** Option A (automated cloud build via GitHub Actions) or Option B (local Android Studio).

---

## Option A: Build the APK in the Cloud (GitHub Actions)

1. Push this repository to GitHub.
2. Open the **Actions** tab and run **Build Android APK (Capacitor)** (included in `.github/workflows/android-apk.yml`).
3. Download the generated **`workledger-debug-apk`** artifact and install `app-debug.apk` on your Android phone.

---

## Option B: Build the APK Locally (Android Studio / Gradle)

### Prerequisites
- Node.js 24+ (required by the installed Capacitor CLI)
- Java JDK 21
- Android Studio (with Android SDK 34+ & Build Tools)

### Steps
```bash
# 1. Install dependencies
npm install

# 2. Build the web app into dist/
npm run build

# 3. Generate the native Android project (first time only) and sync assets
npx cap add android
npx cap sync android

# 4. Option 4a — Open in Android Studio and click Build -> Build APK(s)
npx cap open android

# 4. Option 4b — Build Debug APK directly from CLI
cd android
./gradlew assembleDebug
```

The installable APK is emitted at:
```
android/app/build/outputs/apk/debug/app-debug.apk
```

For a Play Store / signed release APK:
```bash
cd android
./gradlew assembleRelease
```

---

## Firebase Setup for Native Android (Google Sign-In + FCM)

1. In Firebase Console (`khaki-loop-kskhn`), open **Project Settings → Your Apps → Add App → Android**.
2. Enter Package Name: **`com.workledger.app`** (matches `capacitor.config.ts`).
3. Add your debug/release **SHA-1** and **SHA-256** fingerprints (get debug fingerprint via `cd android && ./gradlew signingReport`).
4. Download `google-services.json` and place it inside:
   ```
   android/app/google-services.json
   ```
5. Enable **Cloud Messaging** and add `VITE_FIREBASE_VAPID_KEY` (public Web Push key from Project Settings → Cloud Messaging → Web Push certificates) in your `.env` / Settings → Secrets for browser background push.
6. Optional server-side FCM dispatch: on a user-owned Firebase project, set `FCM_SERVICE_ACCOUNT_JSON` in server `.env` to enable `POST /api/notifications/send`.

---

## Fast Mobile Testing (No APK Compile Needed)

You can also install **Workledger** directly onto Android or iOS right now as a standalone PWA:
1. Open the hosted app URL in Chrome (Android) or Safari (iOS).
2. Tap **Install App** in the sidebar/settings (or **Share → Add to Home Screen** on iOS).
