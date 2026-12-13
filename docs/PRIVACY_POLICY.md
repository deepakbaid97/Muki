# Muki — Privacy Policy

**Effective Date:** December 13, 2026  
**App Package ID:** `app.muki.assistant`

> **Short version:** Muki is an offline-first personal voice notes and memory assistant. We do not require an account, we do not operate backend servers that store your notes or audio, and we do not collect analytics, crash telemetry, or advertising identifiers. Your thoughts stay on your device.

---

## 1. Data Stored on Your Device

Everything you create in Muki is stored locally in your device's private app sandbox:

- **Notes, tasks, reminders, and links:** Stored in a local SQLite database on your device.
- **Voice recordings:** Stored locally in your device's private Muki audio directory.
- **No cloud auto-backup:** Android Auto Backup is disabled (`allowBackup="false"`) so your private notes and audio are not automatically uploaded to third-party cloud backups without your explicit export.
- **Optional API keys (AI Labs):** If you choose to enter an API key inside Experimental AI Labs, it is stored exclusively in Android Keystore / iOS Keychain via hardware-backed encrypted storage and is never included in JSON backups.

## 2. Data We Collect

**None.** Muki's developer does not collect, access, sell, or share any personal data, voice recordings, transcripts, usage analytics, or device identifiers. Muki contains no advertisements and no third-party tracking SDKs.

## 3. Device Permissions & Why They Are Requested

- **Microphone (`RECORD_AUDIO`):** Requested only when you tap to record a voice note or enable the Floating Voice Badge. Audio is recorded solely during active user-initiated capture.
- **Notifications (`POST_NOTIFICATIONS`):** Used to deliver time-based reminders you create and to display the required status notification when you explicitly turn on the Floating Voice Badge.
- **Display Over Other Apps & Foreground Service (`SYSTEM_ALERT_WINDOW`, `FOREGROUND_SERVICE_SPECIAL_USE`, `FOREGROUND_SERVICE_MICROPHONE`):** Strictly optional and off by default. Used only if you manually enable the Floating Voice Badge so you can tap to record a quick offline voice note from any screen.
- **Internet (`INTERNET`):** Muki works 100% offline by default. Network access is used only when you explicitly request one of the optional actions in Section 4 below.

## 4. Optional User-Initiated Network Features

- **Optional Offline AI Model Downloads:** If you choose to download an offline Whisper transcription model, semantic search embedding model (BGE / E5), or on-device GGUF model, Muki downloads the open-source model file over encrypted HTTPS directly from HuggingFace. No notes or personal data are sent during model downloads.
- **Optional Experimental AI Labs (Off by Default):** Muki includes an optional, disabled-by-default developer sandbox ("Advanced · Experimental AI Labs"). If you explicitly turn it on, enable external requests, and supply your own API key, note text you capture is sent directly over HTTPS from your device to the provider you chose (such as OpenAI, Google Gemini, OpenRouter, or a custom endpoint) solely to classify that note. Your requests are governed by that provider's privacy policy and never pass through Muki servers.

## 5. Data Portability & Complete Deletion

- **Export your data:** Open *Privacy & Preferences → Export JSON Backup* at any time to export and save or share your local memories in JSON format.
- **Delete all data:** Open *Privacy & Preferences → Delete All Data* to permanently erase all local memories, voice recordings, reminders, downloaded AI models, and any AI Labs keys stored in Keystore. Uninstalling Muki also deletes all local app data.

## 6. Children's Privacy

Muki is not directed to children under the age of 13, and we do not knowingly collect personal information from children.

## 7. Changes to This Policy

If we update this Privacy Policy, we will revise the Effective Date above and publish the updated policy at this URL.

## 8. Contact & Support

If you have questions about Muki or this Privacy Policy, please reach out via:  
https://github.com/deepakbaid97/Muki/issues *(or replace with your support email)*

---

© 2026 Deepak Baid · Muki
