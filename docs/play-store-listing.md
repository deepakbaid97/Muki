# Muki — Google Play Console Submission Kit

Copy-paste guide for completing your Google Play Console listing, compliance forms, Foreground Service declaration, and first release rollout.

---

## 1. Store Listing Metadata

- **Application ID (Permanent):** `app.muki.assistant`
- **App Name** *(25 / 30 chars)*:
  `Muki: Private Voice Notes`
  *(Alternative: `Muki`)*
- **Short Description** *(79 / 80 chars)*:
  `Capture voice thoughts offline. Private AI search, tasks & reminders on-device.`
- **Category:** `Productivity`
- **Privacy Policy URL:** `https://deepakbaid97.github.io/Muki/privacy-policy.html`
- **Support / Website URL:** `https://github.com/deepakbaid97/Muki/issues`

### Full Description *(~1,750 / 4,000 chars)*

```text
Muki is a calm, private, offline-first voice notes and personal memory assistant. Capture thoughts the moment they arrive—by voice or text—and let Muki quietly organize them into tasks, reminders, commitments, ideas, and searchable memories entirely on your device.

No account required. No cloud lock-in. Zero ads or trackers.

CAPTURE THOUGHTS EFFORTLESSLY
• Instant Voice Capture: Tap the mic orb to speak naturally with live on-device transcription, or long-press to type.
• Optional Floating Voice Badge & Quick Settings Tiles: Capture an offline voice note from anywhere on your phone with a single tap, then drag to dismiss whenever you want.
• Launcher Shortcuts: Long-press the Muki app icon to jump straight into a voice thought or quick text note.

100% ON-DEVICE PRIVACY BY DEFAULT
• Local-First Vault: Every note, task, reminder, and voice recording stays inside your phone's private local storage.
• Choice of Offline Speech Engines: Use your phone's built-in offline speech recognition (0 MB download) or download open-source Whisper models to transcribe accurately even in Airplane Mode.
• Smart Offline Semantic Search: Optionally download tiny Int8 embedding models (English or Multilingual/Hinglish) to find paraphrased memories completely offline.
• Grounded Memory Answers: Ask Muki questions about your own notes ("What did I promise Rahul?") and get clear answers backed by direct citations to your saved thoughts—never invented facts.

CALM DAILY & WEEKLY FOCUS
• Now Screen: Surfaces one clear top priority and up to three upcoming items without noisy feeds or badges.
• Week Planner: View your 7-day load rhythm, adjust your free focus time (1h / 3h / 5h), and manage time-based reminders.

COMPLETE DATA OWNERSHIP
• Export a complete JSON backup anytime via your phone's Share sheet.
• Erase everything locally—notes, audio, downloaded models, and settings—with one confirmation in Privacy & Preferences.
```

---

## 2. Ready-to-Upload Store Graphics

| Play Console Slot | Required Size | Ready File in Repo |
|---|---|---|
| **App Icon** | `512 × 512` PNG (32-bit, ≤ 1 MB) | `assets/store/play-store-icon-512.png` (88 KB) |
| **Feature Graphic** | `1024 × 500` PNG/JPG | `assets/store/feature-graphic-1024x500.png` (575 KB) |
| **Phone Screenshots** | 2–8 screenshots (`1080 × 1920` or `1080 × 2400`) | Capture from device (see Shot List below) |

### Recommended 6-Screenshot Shot List (Capture on Phone)
1. **Now Screen (Light Mode)** — Enable *Sample Memories* once so the hero card, Up Next rows, and quiet review pill look rich and calm.
2. **Quick Voice Capture Overlay** — Mid-capture showing live waveform bars and on-device transcript.
3. **Vault Search & Grounded Answer** — Query like *"What did I promise Rahul?"* showing the *"Confirmed from memory"* answer card + citation.
4. **Week Planner** — 7-day rhythm strip, `Free time (1h / 3h / 5h)` pill, and scheduled reminders.
5. **Privacy & Preferences (Dark Mode)** — Show *100% On-Device Offline Mode*, On-Device Whisper, and Smart Offline Search.
6. **Floating Voice Badge in Action** — Optional screenshot showing the floating capture orb ready over another screen.

---

## 3. Play Console App Content Declarations

### App Access
- Select: **All functionality in my app is available without any access restrictions** (no login/account exists).
- Optional reviewer note:
  > *No account or login is required. Reviewers can tap "Try with sample thoughts" on the Now screen to immediately populate realistic sample notes, tasks, and reminders, or tap the microphone button to capture a voice note. Optional "Advanced · Experimental AI Labs" in Settings is disabled by default.*

### Ads
- **No, my app does not contain ads.**

### Content Rating (IARC)
- Category: **Utility, Productivity, Communication, or Other**
- Violence / Sexual / Profanity / Controlled Substances / Gambling / User-to-user sharing / Location sharing: **No** to all.
- Expected rating: **Everyone / PEGI 3**.

### Target Audience & Content
- Target age group: **18 and over** (or **13–15, 16–17, 18+**). Do **not** select under-13 unless intentionally targeting children.

### Data Safety Form
- **Does your app collect or share any of the required user data types?**
  - **No** — Muki has no backend servers, collects zero analytics/telemetry/identifiers, requires no account, disables Android Auto Backup (`allowBackup="false"`), and stores all notes, tasks, reminders, and audio recordings strictly on-device.
  - *(Note for your records: Optional open-source AI model downloads fetch public model weights over HTTPS from HuggingFace without sending user data. Optional disabled-by-default "Advanced · Experimental AI Labs" is strictly BYOK user-configured third-party routing initiated directly from the user's device; if you keep Cloud LLM BYOK enabled in v1.0, ensure your Privacy Policy clearly discloses it—which `docs/privacy-policy.html` already does.)*

---

## 4. Foreground Service & Overlay Declaration (Important!)

Because Muki includes the opt-in **Floating Voice Badge**, Play Console will ask you to declare:
- `FOREGROUND_SERVICE_SPECIAL_USE`
- `FOREGROUND_SERVICE_MICROPHONE`
- (`SYSTEM_ALERT_WINDOW` is also declared for the user-toggled floating orb)

### Copy-Paste Justification for Play Console
- **Foreground Service Type: `specialUse`**
  > *Muki provides an opt-in, user-enabled Floating Voice Badge that allows users to capture quick offline voice notes from any screen without switching apps. The service is disabled by default, starts only when the user manually grants "Display over other apps" and toggles the badge on in Settings or Quick Settings, displays a persistent silent notification with a one-tap "Hide badge" action, and can be dismissed anytime by dragging the orb to the bottom dismiss target.*
- **Foreground Service Type: `microphone`**
  > *When the user explicitly taps the Floating Voice Badge to start recording a voice thought, the foreground service promotes to `microphone` type strictly for the duration of that user-initiated voice recording, displays an active recording notification and live elapsed timer, and immediately drops the `microphone` foreground type as soon as the user taps again to stop recording.*

### 45-Second Unlisted YouTube Demo Video Script (Required by Play Console)
Record your phone screen in one continuous take and upload as **Unlisted** on YouTube:
1. **(0:00–0:08)** Open Muki → tap Shield icon (**Privacy & Preferences**) → show **Floating Voice Badge** is **Off** by default.
2. **(0:08–0:18)** Toggle **Floating Voice Badge** ON → show the permission flow (or active status notification in the shade with the **Hide badge** action).
3. **(0:18–0:28)** Switch to the home screen or another app → tap the floating orb once → speak a quick 3-second note (show pulsing terracotta indicator & live timer) → tap again to stop (show green checkmark *"Saved"*).
4. **(0:28–0:38)** Return to Muki → show the captured voice note automatically queued and transcribed in the Vault.
5. **(0:38–0:45)** Drag the floating orb down to the bottom `×` target (or tap **Hide badge** in notification) to show it stops cleanly.

---

## 5. Step-by-Step Launch Commands

1. **Publish Privacy Policy on GitHub Pages**
   - Go to `https://github.com/deepakbaid97/Muki/settings/pages`
   - Source: **Deploy from a branch** → Branch: `feat/v2-quiet-paper-ui` (or merge to `master`/`main` first) → Folder: **`/docs`** → Save.
   - Verify `https://deepakbaid97.github.io/Muki/privacy-policy.html` loads cleanly.
2. **Build Signed Production `.aab` via EAS Cloud**
   ```bash
   npx eas-cli@latest login
   npm run aab:cloud
   ```
   - EAS will prompt to create an Android Upload Keystore — choose **Yes (recommended)** so EAS manages it securely for Play App Signing.
3. **Verify `.aab` & Upload to Internal Testing**
   - Download the finished `.aab` from the EAS build link.
   - In Google Play Console → **Create App** (`app.muki.assistant`) → enroll in **Play App Signing** → **Testing → Internal testing → Create new release** → upload the `.aab` manually for the very first release.
   - Check Play Console **Pre-launch Report** for any 16 KB alignment, crash, ANR, or accessibility warnings.
   - *(For subsequent releases, you can automate uploads with `npm run submit:android` after adding a Google Play Service Account key.)*
4. **Closed Testing → Production**
   - Add yourself (and ≥12 testers if using a newer personal developer account) → run through the QA checklist on real devices → complete the 14-day closed test if required → submit for **Production** review (staged rollout `20% → 100%`).
