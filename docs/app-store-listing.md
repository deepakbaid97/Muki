# Muki — iOS App Store Launch Checklist & Submission Kit

Complete Windows-only (no MacBook required) checklist and copy-paste metadata kit for building, testing via TestFlight, and publishing Muki to the Apple App Store using EAS Cloud.

---

## 1. Launch Checklist

### Phase A — Repo & Build Readiness (Done)
- [x] **iOS native adapter audit:** Verified `llama.rn`, `whisper.rn`, `expo-speech-recognition`, `expo-audio`, `expo-notifications`, `expo-sqlite`, and `expo-secure-store` are iOS-compatible (Expo SDK 58 default deployment target `iOS 16.4` matches `ExpoSpeechRecognition.podspec`).
- [x] **Android-only isolation verified:** Confirmed all 5 custom Android plugins (`plugins/*.cjs`) and `floating-overlay.ts` only target Android and will not interfere with iOS cloud prebuild.
- [x] **iOS 16 kHz Int16 PCM WAV fix:** Configured `outputSampleRate: 16000` and `outputEncoding: 'pcmFormatInt16'` in `src/adapters/native/on-device-speech.ts` so iOS records standard 16-bit PCM WAV (compatible with Pause/Resume WAV stitching and `whisper.rn`, and ~6× smaller than iOS's default 48 kHz Float32 WAV).
- [x] **App icon compliance:** Verified `assets/icon.png` is `1024 × 1024` 24-bit RGB with **no alpha/transparency channel**.
- [x] **`app.json` iOS hardening:**
  - `ios.bundleIdentifier`: `app.muki.assistant`
  - `ios.supportsTablet`: `false` *(iPhone-only for v1.0 so Apple Review does not require iPad testing/screenshots; can be flipped to `true` later)*
  - `ios.infoPlist.ITSAppUsesNonExemptEncryption`: `false` *(skips export compliance prompt on every TestFlight upload)*
  - `ios.infoPlist.NSMicrophoneUsageDescription` & `NSSpeechRecognitionUsageDescription` set
  - `ios.privacyManifests` configured (`NSPrivacyTracking: false`, zero collected data types)
- [x] **iOS npm scripts added to `package.json`:** `ios:device`, `ipa:preview`, `ipa:cloud`, `submit:ios`, `ios:release`.
- [x] **Quality gate:** `npm run verify` (typecheck + unit, security, acceptance & regression suites) and `npx expo-doctor` verified.

- [x] **Expo CLI authenticated on Windows:** Confirmed logged in as `deepak.baid` (`eas whoami`).

### Phase B — While Waiting for Apple Enrollment Approval
- [ ] Install Apple's free **TestFlight** app on your iPhone from the App Store.
- [ ] Open your Privacy Policy URL on mobile Safari and confirm it loads cleanly:
  `https://fork-saw-6c6.notion.site/Muki-Privacy-Policy-435d06446f6480998d65c41fc81cc5a3`
- [ ] Watch for Apple's **"Welcome to the Apple Developer Program"** email, or check `developer.apple.com/account` until **Certificates, Identifiers & Profiles** is unlocked and Membership status shows **Active**.

### Phase C — Once Apple Membership Is Active
- [ ] Accept any pending **Apple Developer Program License Agreement** banner in `developer.apple.com/account`.
- [ ] Open `appstoreconnect.apple.com` → **Business** (Agreements, Tax, and Banking) and accept the **Free Apps** agreement.
- [ ] Create the app record in **App Store Connect → Apps → `+` → New App**:
  - Platform: **iOS**
  - Name: `Muki: Private Voice Notes`
  - Primary Language: **English (U.S.)**
  - Bundle ID: `app.muki.assistant` *(EAS can also register this automatically on first build)*
  - SKU: `muki-ios-001`
  - User Access: **Full Access**
- [ ] Copy the numeric **Apple ID** (App Store Connect App ID) from *App Information*.
- [ ] Run your first cloud build & upload to TestFlight from Windows PowerShell:
  ```powershell
  npm run ios:release
  ```
  *(Or test a direct QR-code Ad-hoc preview build first with `npm run ios:device` followed by `npm run ipa:preview`.)*
  - When prompted by EAS, sign in to your Apple ID and let EAS **automatically generate and manage** your Distribution Certificate and Provisioning Profile.
  - Note: `llama.rn` automatically adds Apple's `increased-memory-limit` and `extended-virtual-addressing` entitlements on `production` builds so local models have higher RAM headroom on iPhone.

### Phase D — TestFlight Verification on Physical iPhone
- [ ] Install Muki from **TestFlight** on your iPhone.
- [ ] Complete onboarding & grant **Microphone**, **Speech Recognition**, and **Notifications** permissions.
- [ ] Record a voice note with **built-in iOS on-device speech**, test **Pause → Resume → Save**, and play back the saved audio.
- [ ] Download a **Whisper Base** model in Settings, switch to Whisper, record a voice note in **Airplane Mode**, and confirm transcription succeeds without crashing.
- [ ] Download a **Smart Offline Search** embedding model and verify semantic search + grounded memory answers work offline.
- [ ] Test **Export JSON Backup** via the iOS Share sheet and **Erase All Data** (or verify settings persistence across app restart).
- [ ] Schedule a reminder 1–2 minutes ahead and verify the local iOS notification fires on time.
- [ ] *(Optional)* If testing Experimental AI Labs local GGUF models, start with **Qwen 2.5 0.5B** first to observe iPhone memory limits (`jetsam`).

### Phase E — App Store Connect Listing & Submission
- [ ] Capture 5–6 iPhone screenshots (see Shot List below) and upload under **6.9" Display** (`1320 × 2868` or `1290 × 2796` / `1260 × 2736`).
- [ ] Paste the iOS-accurate metadata from Section 2 below (do **not** paste Android-only features like Floating Voice Badge or Quick Settings Tiles).
- [ ] Complete **App Privacy** (select **No, we do not collect data from this app**), **Age Rating**, and **Pricing (Free)**.
- [ ] Paste the **App Review Notes** from Section 3.
- [ ] Select your verified TestFlight build and click **Add for Review**.

---

## 2. Copy-Paste App Store Connect Metadata (iOS-Accurate)

- **Bundle ID:** `app.muki.assistant`
- **App Name** *(25 / 30 chars)*:
  `Muki: Private Voice Notes`
- **Subtitle** *(27 / 30 chars)*:
  `Offline AI Thoughts & Tasks`
- **Primary Category:** `Productivity`
- **Secondary Category:** `Utilities`
- **Privacy Policy URL:** `https://fork-saw-6c6.notion.site/Muki-Privacy-Policy-435d06446f6480998d65c41fc81cc5a3`
- **Support URL:** `https://github.com/deepakbaid97/Muki/issues`

### Promotional Text *(148 / 170 chars — editable anytime without a new build)*

```text
Capture voice thoughts offline in seconds. Muki privately turns speech into tasks, reminders, and searchable memories right on your iPhone.
```

### Keywords *(98 / 100 chars — comma-separated, no spaces)*

```text
voice notes,offline,private,speech to text,whisper,reminders,tasks,journal,second brain,memo,local
```

### Description *(~1,620 / 4,000 chars — strictly iOS features only)*

```text
Muki is a calm, private, offline-first voice notes and personal memory assistant. Capture thoughts the moment they arrive—by voice or text—and let Muki quietly organize them into tasks, reminders, commitments, ideas, and searchable memories entirely on your iPhone.

No account required. No cloud lock-in. Zero ads or trackers.

CAPTURE THOUGHTS EFFORTLESSLY
• Instant Voice Capture: Tap the mic orb to speak naturally with live on-device transcription, pause and resume mid-thought, or switch to quick text entry anytime.
• Original Audio Preserved: Every voice note keeps its local audio recording alongside the transcript so you can replay your thoughts whenever you want.

100% ON-DEVICE PRIVACY BY DEFAULT
• Local-First Vault: Every note, task, reminder, and voice recording stays inside your iPhone's local storage.
• Choice of Offline Speech Engines: Use Apple's built-in on-device speech recognition (0 MB download) or download open-source Whisper models to transcribe accurately even in Airplane Mode.
• Smart Offline Semantic Search: Optionally download tiny quantized embedding models (English or Multilingual/Hinglish) to find paraphrased memories completely offline.
• Grounded Memory Answers: Ask Muki questions about your own notes ("What did I promise Rahul?") and get clear answers backed by direct citations to your saved thoughts—never invented facts.

CALM DAILY & WEEKLY FOCUS
• Now Screen: Surfaces one clear top priority and up to three upcoming items without noisy feeds or cluttered badges.
• Week Planner: View your 7-day load rhythm, adjust your free focus time (1h / 3h / 5h), and manage time-based local reminders.

COMPLETE DATA OWNERSHIP
• Export a portable ZIP backup (including notes and audio recordings) or restore from ZIP/JSON anytime via the iOS Share sheet and Files picker.
• Erase everything locally—notes, audio, downloaded models, and settings—with one confirmation in Privacy & Preferences.
```

---

## 3. App Review Notes & Declarations

### Sign-In Required?
- **Uncheck "Sign-in required"** — Muki has no accounts, no login screen, and no paywall.

### Notes for Apple App Review (Copy-Paste)
```text
No account or login is required.

Quickest way to explore Muki:
1. Complete the brief onboarding (or tap Skip), then tap "Try with sample thoughts" on the Now screen to populate realistic sample notes, tasks, and reminders.
2. Tap the bottom microphone orb to capture a voice thought using on-device speech recognition, or tap the keyboard button to enter a text note.
3. All notes, audio, and reminders are stored locally on the device. Optional offline Whisper and semantic search models download open-source weights directly from HuggingFace over HTTPS only if the user explicitly taps Download in Settings.
4. "Advanced · Experimental AI Labs" in Settings is disabled by default.
5. Note on NSPhotoLibraryUsageDescription: Muki does not directly browse or request access to the user's Photo Library; this purpose string is included solely to satisfy iOS static analysis for the bundled expo-file-system framework.
```

### App Privacy (App Store Nutrition Label)
- **Do you or your third-party partners collect data from this app?**
  - **No, we do not collect data from this app.**
  - *(Muki has no backend server, no analytics SDK, no ad SDK, and no tracking. Optional user-initiated downloads from HuggingFace fetch static model files without sending user content.)*

### Age Rating
- Answer **None / No** to all content categories → **4+**.

---

## 4. iOS Screenshot Shot List

Capture directly on your iPhone (use **iPhone 6.9" / 6.7"**: `1320 × 2868` or `1290 × 2796` PNG/JPEG — Apple automatically scales these down for smaller iPhone sizes):

1. **Now Screen (Light Mode)** — Enable *Sample Memories* so the top priority card, Up Next items, and quiet review pill look clean and realistic.
2. **Quick Voice Capture Overlay** — Mid-recording showing the live waveform bars and on-device transcript.
3. **Vault Search & Grounded Answer** — Search *"What did I promise Rahul?"* showing the *"Confirmed from memory"* answer card and citation.
4. **Week Planner** — 7-day rhythm strip, `Free time (1h / 3h / 5h)` control, and scheduled reminders.
5. **Privacy & Preferences (Dark Mode)** — Show *100% On-Device Offline Mode*, On-Device Whisper, and Smart Offline Search.

---

## 5. Optional `eas.json` Auto-Submit Config (Once You Have Your App ID)

After creating Muki in App Store Connect, you can optionally add an `ios` block under `submit.production` in `eas.json` so `npm run submit:ios` never asks for your IDs again:

```json
"submit": {
  "production": {
    "android": {
      "track": "internal",
      "releaseStatus": "draft"
    },
    "ios": {
      "appleId": "your-apple-id@example.com",
      "ascAppId": "YOUR_NUMERIC_APP_STORE_CONNECT_APP_ID",
      "appleTeamId": "YOUR_10_CHAR_TEAM_ID"
    }
  }
}
```
