# Muki — Complete Feature Reference & User Guide

> **Version:** 1.1.0  
> **Architecture:** 100% Local-First · Offline by Default · No Account Required · Zero Ads or Trackers

Muki is a calm, private, voice-first personal memory and daily planning assistant. You capture thoughts by speaking or typing in seconds, and Muki organizes them locally on your phone into searchable memories, tasks, reminders, commitments, living lists, and linked context—without sending your notes to a cloud server.

---

## Table of Contents

1. [Getting Started & Guided Onboarding](#1-getting-started--guided-onboarding)
2. [Capturing Thoughts (Voice, Text & Quick Shortcuts)](#2-capturing-thoughts-voice-text--quick-shortcuts)
3. [Automatic Organization & Memory Types](#3-automatic-organization--memory-types)
4. [Adaptive Companion Micro-Widgets (Checklists, Routines & Timers)](#4-adaptive-companion-micro-widgets-checklists-routines--timers)
5. [The Three Main Screens (Now, Vault, Week)](#5-the-three-main-screens-now-vault-week)
6. [Working With Saved Memories (Memory Detail & Quick Review)](#6-working-with-saved-memories-memory-detail--quick-review)
7. [Search & Grounded Memory Q&A](#7-search--grounded-memory-qa)
8. [Personal Vocabulary (Proper-Noun Learning)](#8-personal-vocabulary-proper-noun-learning)
9. [Settings, Offline AI Models & Experimental AI Labs](#9-settings-offline-ai-models--experimental-ai-labs)
10. [Privacy, Backup & Complete Data Ownership](#10-privacy-backup--complete-data-ownership)
11. [Platform Availability Matrix (Android vs. iOS vs. Web)](#11-platform-availability-matrix-android-vs-ios-vs-web)

---

## 1. Getting Started & Guided Onboarding

When you open Muki for the first time, a calm 5-step onboarding guides you through setup:

1. **Welcome:** Introduces Muki's offline-first, no-account privacy promise.
2. **How Muki Organizes:** Shows how a single spoken sentence automatically turns into structured tasks, reminders, people, and memories.
3. **Offline Intelligence Pack:** Detects your device's RAM and available storage, then lets you download and activate the recommended offline pack (Speech + Smart Search + On-Device AI) in a single tap with live progress and reliable resume/retry. On iPhones with ≥ 6 GB RAM and ≥ 5 GB free storage, Muki automatically recommends the **High-Accuracy Pack** (Whisper Small + Multilingual E5 Small + Qwen 2.5 1.5B).
4. **Permissions:** On Android, prompts for Microphone, Speech Recognition, Notifications, and optional Floating Voice Badge. On iOS, microphone permission is **optional during onboarding**—you can complete setup immediately and grant microphone access the first time you record, with clear guidance to iOS Settings if previously denied.
5. **First Thought:** Capture your very first real voice/text thought and immediately preview what Muki extracted, or tap **Try with sample thoughts** to explore Muki with realistic demo data.

> **Tip:** You can replay the onboarding anytime from **Settings (Shield icon) → About → Replay Welcome Intro**, or toggle **Sample Memories** on/off whenever you want to explore with demo notes without mixing them into your real data.

---

## 2. Capturing Thoughts (Voice, Text & Quick Shortcuts)

### Inside the App (Bottom Floating Dock)
The floating **Mic Orb** at the bottom-right corner is available from every tab:
- **Tap once:** Immediately starts live voice capture.
- **Long-press:** Opens quick text capture directly with the keyboard.
- Inside the capture overlay, you can switch between **Voice** and **Type** anytime.

### Voice Capture Controls & Reliability
- **Strict Local-Only Speech Privacy & Seamless Local Audio Fallback:** Live OS dictation strictly enforces on-device recognition (`requiresOnDeviceRecognition: true`) and **never** falls back silently to cloud speech servers. If your phone does not support offline OS dictation—or if the Offline English pack is not yet downloaded and Android's speech recognizer fails immediately—Muki stops retrying at once and **automatically switches to direct local audio recording** (`expo-audio`) so your recording never breaks mid-thought. When **On-Device Whisper** is active, it transcribes the saved audio seamlessly on Save; otherwise Muki keeps your audio safely recorded and prompts you to download the offline pack or enable Whisper in Settings.
- **Live waveform & live transcript:** Watch your words appear in real time when offline OS dictation is available.
- **Pause & Resume:** Tap **Pause** mid-thought, take a breath, and tap **Resume** to keep going. Muki seamlessly stitches all recorded WAV segments into one continuous audio file with zero lost words.
- **Instant Non-Blocking Save:** Tapping **Save** creates your memory draft immediately so you can get right back to your day, while Whisper transcription and extraction finish quietly in the background.
- **Original Audio Preserved:** Every voice note keeps its local audio recording alongside the transcript so you can replay or re-transcribe it later.

### Android Quick-Capture Shortcuts *(Android Standalone App Only)*
1. **Floating Voice Badge:**
   - Enable in **Settings → General → Floating Voice Badge** (requires *Display over other apps* and *Microphone* permissions).
   - Displays a compact animated Muki mascot badge floating at the edge of any app:
     - **Tap** to start recording offline (the mascot leans in and pulses live with your voice).
     - **Tap again** to stop and save (happy green bounce = saved; gentle shake = accidental tap/silence discarded automatically).
     - **Drag** vertically or across screen edges to reposition (position is remembered).
     - **Drag to the bottom `×` target** (or tap **Hide badge** in the silent notification) to dismiss anytime.
   - Recordings are queued durably on disk and automatically imported, transcribed, and organized the next time Muki opens.
2. **Android Quick Settings Tiles:**
   - Swipe down your Android Quick Settings shade and edit tiles to add **Muki Voice** (opens voice capture directly) or **Muki Badge** (toggles the floating mascot badge).
3. **App Icon Long-Press Shortcuts:**
   - Long-press the Muki app icon on your Android home screen to jump straight into **Voice thought** or **Type note**.

### iOS Quick Recording *(iOS Standalone App)*
Because iOS does not allow floating overlays over other apps, Muki provides a native iOS quick-capture suite powered by WidgetKit Controls, Live Activities, and App Intents:
1. **Control Center & Lock Screen Control (`iOS 18+`):**
   - Add **Record a thought** to your iPhone Control Center (or Lock Screen Controls).
   - Tapping it starts native background audio recording directly over whatever app you are using (powered by Apple's `AudioRecordingIntent`), without pulling you out of your current app.
   - Prevents duplicate recording sessions automatically and requires Live Activities to be enabled so recording status is always visible.
2. **Dynamic Island & Lock Screen Live Activity (`iOS 16.1+`):**
   - Automatically appears whenever a quick recording starts:
     - **Compact Dynamic Island:** Red recording indicator + live elapsed timer.
     - **Expanded Dynamic Island & Lock Screen:** Recording status, elapsed duration, and a 1-tap **Stop recording** button.
   - Stays strictly synchronized with the native recorder; if recording is interrupted (e.g., incoming phone call) or Live Activity startup fails, recording stops and cleans up safely.
3. **Lock Screen Widget (`iOS 16+`) & Action Button / Shortcuts (`iOS 16.4+`):**
   - Add Muki's circular **Record a thought** Lock Screen widget, or assign the **Record a thought** App Shortcut to your iPhone's **Action Button** (opens Muki straight into recording; on iOS 18+ you can also assign the Control directly for background capture).
4. **Home Screen Quick Actions:**
   - Long-press the Muki app icon on your iPhone home screen to jump straight into **Record a thought** or **Type a note**.
5. **Save or Discard Review Sheet & Crash Recovery:**
   - Stopping a quick recording opens a native-feeling **Review Sheet** showing recording duration, audio playback controls, **Save recording** (moves audio into Muki's permanent vault and runs the full transcription + intent pipeline), and **Discard** (deletes the temporary file cleanly).
   - Pending recordings are stored in Muki's shared App Group container (`group.app.muki.assistant`). If Muki is closed, interrupted, or crashes before you decide, the recording is preserved and presented for review the next time you open Muki.

---

## 3. Automatic Organization & Memory Types

Whenever you save a voice or text thought, Muki's offline NLU engine automatically extracts structure and classifies it into one of **10 memory categories**:

| Category | Example Thought | What Muki Extracts |
|---|---|---|
| **Task** | *"Finish Q2 budget deck before Friday, takes 45 minutes"* | Actionable task with due date, priority, and duration estimate |
| **Reminder** | *"Remind me tomorrow at 10 AM to call Rahul"* | Scheduled local OS notification (`muki-reminders` channel) |
| **Commitment** | *"I promised Priya I'd send the design specs by Wednesday"* | Open promise linked to a person + deadline |
| **Idea** | *"Idea: add a calm weekly audio digest mode"* | Tagged idea in your Vault |
| **Fact** | *"Parked the car on level B2 near pillar 14"* | Searchable micro-fact recalled directly in Q&A |
| **Decision** | *"We decided to launch iOS as iPhone-only first"* | Recorded decision for future reference |
| **Event** | *"Team offsite next Thursday at 3 PM"* | Calendar/time-anchored event |
| **Person** | *"Met Sarah from product design at the coffee meetup"* | Person entity + linked context |
| **Project** | *"Project Atlas needs a privacy review next week"* | Project entity + suggested links to related memories |
| **Note** | General reflections, summaries, or brain-dumps | Clean title, summary, and keywords |

### Living Lists (Voice Add, Check-Off & Removal)
- **Create & Merge:** Saying *"Add milk and eggs to my grocery list"* (or *"Put chargers on my packing list"*) creates a **Living List** with an interactive checklist widget—and subsequent additions like *"Add coffee to my grocery list"* merge cleanly into that same list with deduplication.
- **Voice Check-Off & Removal:** Say *"Bought milk"*, *"Got milk and bread"*, *"Check off milk on my grocery list"*, or *"Remove eggs from my grocery list"* via the Mic Orb to update your active list hands-free.

### Structured Multi-Intent Engine & Strict Grounding
- **Multi-Intent Fusion:** Combines Muki's fast deterministic NLU with structured JSON LLM extraction (with automatic fallback to JSON-object mode + schema validation when a cloud provider doesn't support strict JSON Schema) so a single thought can cleanly produce multiple tasks, reminders, and checklists without duplicates.
- **Anti-Hallucination Grounding:** Every LLM-extracted task, reminder, and entity is verified against the actual transcript using token-level grounding (blocking action-verb-only matches or invented names/items).
- **Locale-Agnostic Time & Self-Correction Parsing:** Understands both colon and dot time formats (`4:15 am`, `4.15 am`, `6.30 p.m.`, `at 16.00`) and resolves mid-sentence spoken corrections (*"at 5 pm, actually no at 7.30 pm"*).
- **Clean Task Decomposition:** Filters out framing preambles (*"I have two tasks I need to track"*), distinguishes past meeting recaps with follow-up directives (*"I had a meeting with Karl and he told me to..."*) from upcoming events, and uses entity-aware deduplication so separate tasks for different people are never merged together.

### Automatic Smart Links (Suggested Relations)
Muki automatically detects connections across memories (shared people, projects, follow-ups, decisions) using corpus IDF-weighted topical overlap—filtering out generic productivity and temporal words (`task`, `tomorrow`, `meeting`) to prevent spurious links—and surfaces high-signal suggestions quietly in **Quick Review** so you can approve or dismiss them with one tap.

---

## 4. Adaptive Companion Micro-Widgets (Checklists, Routines & Timers)

When a voice or text note contains clear actionable structure, Muki automatically attaches lightweight, interactive **micro-widgets** right above the clean narrative transcript—and a **single mixed note can hold multiple widgets alongside your full text** (for example, a clinic follow-up note with both a *Daily Vitamin D Routine* widget and a *Shopping List* checklist widget).

### How Widget Selection Works
- **Precision-first & List-Intent Grounding:** Muki only auto-attaches a checklist widget when the transcript expresses explicit list/collection intent (ignoring casual mentions, meeting recaps with commas, people's names, or hypothetical talk about lists/apps).
- **Quiet suggestions:** For moderate-confidence structures (such as 3+ typed bullet lines), Muki shows a dismissible 1-tap **"Turn into interactive checklist?"** chip instead of forcing a widget.
- **Always in your control:** Tap **`×`** on any widget to remove it (your original transcript and audio are never deleted), or tap **`+ Add widget`** inside any memory to manually attach a **Checklist** or **Recurring Reminder**.

### Interactive Checklist Widget
- **Tap to check off** items with haptic feedback, **add new items** inline, remove individual rows, or tap **Clear done** to clean up checked items.
- **Mixed-Note Handoff:** When a checklist is detected inside a larger narrative note, tap **`Send to <List Name> ↗`** to copy unchecked items straight into your main Living List in one tap.

### Recurring Routine & Quick Timer Widget
- **Supported schedules:** `Daily` (*"every morning at 9 AM"*), `Weekdays` (*"every weekday at 8:30 AM"* — skips weekends automatically), `Weekly` (*"every Monday"*), `Every 2 wks` (*"every 2 weeks"*), `Monthly` (*"on the 1st of every month"* — safely clamps month-end dates), plus **Quick Relative Timers** (*"Remind me in 20 minutes to check the oven"*).
- **True Repeating Notifications:** Schedules native repeating OS alerts (`DAILY`, `WEEKLY`, `MONTHLY`) and exact timers on Android & iOS.
- **Auto-Advance & Bidirectional Sync:** Tapping **`Done · Next`** on a recurring reminder or task advances it to the next occurrence instead of closing it permanently. For one-off reminders, completing or reopening any linked **Reminder**, **Task**, or **Schedule Widget** keeps all three automatically in sync.
- **1-Tap Snooze & Repeat Picker:** Snooze anytime by **`+15m`**, **`+1h`**, or **`Tomorrow 9 AM`**, or switch repeat frequency right inside the widget card.
- **Location Reminders (Unavailable in Privacy-First Build):** Because Muki intentionally requests zero foreground or background GPS/location permissions, native geofence triggers are currently disabled. If you mention a place (e.g. *"when I get home"*), Muki saves the reminder under **Quick Review** with an honest explanation instead of faking an active geofence, so you can convert it to a time reminder or dismiss it.

---

## 5. The Three Main Screens (Now, Vault, Week)

Muki intentionally uses **only 3 calm tabs** so your home screen never feels like a noisy dashboard.

### 1. `Now` — Calm Daily Focus
- **Minimal Editorial Header:** Date, time-of-day greeting, `On-device` privacy indicator pill, and **Shield** button to open Settings.
- **Top Priority Hero Card:** Surfaces **one single dominant focus task** (highlighted with an `OVERDUE`, `ROUTINE · ↻`, or `TOP PRIORITY` badge), with a one-tap **Done** button (recurring items automatically schedule their next occurrence).
- **Up Next:** Displays up to **3 scannable upcoming reminders or tasks** (with `↻` repeat badges for routines)—never an overwhelming wall of checkboxes.
- **Quiet Review Pill:** Appears only when something needs your attention (e.g., *"1 link to review"*, *"2 names to confirm"*, *"1 recording to process"*, or *"1 reminder to confirm"*). Tap it to open the **Quick Review Sheet**.
- **In-App Update Banner:** Quietly checks on launch whether a newer Muki release is available and displays a dismissible update banner with a 1-tap link to Google Play or TestFlight / App Store.

### 2. `Vault` — Search, Ask & Browse Everything
- **Unified Ask + Search Bar:** Type keywords to filter instantly, ask a natural question to get a grounded answer, or tap the **microphone icon inside the search bar** for **Hands-Free Voice Search**.
- **Category & Lists Filter Pills:** Filter your vault by `All`, **`Lists`** *(automatically appears once you have at least 1 checklist)*, `Ideas`, `Promises`, `Facts`, `Decisions`, `Tasks`, `Projects`, `People`, or `Notes` (with live counts).
- **Memory Cards:** Shows title, category color dot, timestamp, snippet, audio badge, compact widget badges (`☐ 2/5` for checklists, `↻ Daily` for recurring schedules), and match highlights during search. Tap any card to open **Memory Detail**.

### 3. `Week` — 7-Day Load & Reminders
- **7-Day Visual Rhythm Strip:** Tap any day to inspect its plan. Dots under each day show workload; terracotta dots flag **"Heavy day"** overload.
- **Free Time Focus Selector (`1h` / `3h` / `5h`):** On Today, adjust how much free focus time you actually have and Muki dynamically scopes your recommended task list to fit that window.
- **Interactive Tasks & Reminders:** In both Today's Plan and the Reminders card, tap the **left check circle** to complete an item (recurring routines auto-advance with `↻` badges), tap the **title or schedule** to open the full **Memory Detail** view, and tap **`+1h`** on any active time reminder to quick-snooze it.

---

## 6. Working With Saved Memories (Memory Detail & Quick Review)

### Memory Detail Modal (Tap Any Memory)
- **Audio Player:** Play/pause the original recorded voice note right inside the memory card.
- **Companion Micro-Widgets Zone:** Interact with auto-detected or manually added **Checklists** and **Recurring Routines / Timers**, accept/dismiss quiet widget suggestions, or tap **`+ Add widget`**.
- **Edit Title, Transcript & Category (Two-Tier Smart Sync):** Edit anything manually and tap **Save**:
  - **Instant Auto-Sync:** Word/typo fixes and 1:1 title renames automatically propagate to linked tasks, reminders (including scheduled OS notification titles), and widgets (checklist items and schedule labels) with zero latency—while preserving checked items and snoozed state. When you fix a misspelled proper noun (e.g., `"Rahool"` → `"Rahul"`), Muki also learns it into your **Personal Vocabulary** and offers a 1-tap ripple fix for matching past memories (including their tasks, reminders, and widgets).
  - **Smart Re-analyze Suggestion:** When an edit changes schedule/timing, list items, category, or substantial content, Muki shows a non-blocking **Re-analyze / Not now** banner so you can refresh extracted tasks and reminders in one tap without overwriting tweaks on minor edits.
- **Re-transcribe & Regenerate:** For voice notes, re-run transcription (e.g., after downloading Whisper or adding custom vocabulary) or re-run extraction from the menu.
- **Proper-Noun Corrections:** Inspect, accept, or undo auto-applied or suggested proper-noun corrections.
- **Linked Tasks & Relations:** View and check off tasks extracted from this memory, or jump directly to linked memories.
- **Delete:** Permanently deletes the memory, physically erases its underlying audio file from disk (including across app restarts), cancels any scheduled notifications/geofences, removes unmodified open derived tasks/reminders/commitments and relations, and cleanly detaches completed or user-edited tasks and fulfilled commitments (`sourceMemoryId = null`) so no dangling references remain.

### Quick Review Sheet (Tap the Quiet Review Pill on `Now`)
A lightweight bottom sheet that lets you clear all pending confirmations in seconds:
- **Unprocessed Audio:** Jump straight to any recording that failed or is pending transcription.
- **Name Confirmations:** Approve (`✓`) or dismiss (`×`) medium-confidence proper-noun suggestions.
- **Reminder Clarifications:** Resolve or dismiss reminders missing a time/place.
- **Suggested Links:** Accept (`✓`) or reject (`×`) suggested connections between memories.

---

## 7. Search & Grounded Memory Q&A

### Three-Legged Hybrid Search
Every search in **Vault** runs completely offline using three complementary signals:
1. **Structured Entity & Metadata Matching:** Matches people, projects, categories, and dates.
2. **Instant Lexical Search:** Fires on every keystroke with zero latency.
3. **Optional Semantic Vector Search:** When enabled in Settings, runs an on-device quantized embedding model (debounced ~180 ms) so searching *"vehicle garage location"* still finds *"Parked the car on level B2"*.

### Grounded Memory Assistant (Zero Hallucinations)
Ask natural-language questions in the Vault bar (by typing or voice):
- **Day & Schedule Queries:** *"What does my Tuesday look like?"*, *"What's on today?"*
- **Living List Queries:** *"What's on my grocery list?"*, *"What's left on my grocery list?"*, *"Show my packing list"* *(reports only unchecked items and notes how many are already checked off)*
- **Commitments & People Recall:** *"What did I promise Rahul?"*, *"What did I discuss with Priya yesterday?"*
- **Overdue & Pending Tasks:** *"What am I forgetting?"*, *"What are my pending tasks?"*
- **Micro-Fact Lookup:** *"Where did I park?"*, *"What's my gym locker pin?"*
- **Multi-Turn Follow-Ups:** Follow up with *"When is that due?"* or *"Tell me more about it"*.

**Strict Grounding Rules:**
- Every answer includes **clickable citations** to the exact source memories.
- If a note doesn't match the requested date (e.g., asking about *"yesterday"* when the note is from last week), Muki explicitly reports the date mismatch instead of guessing.
- If Muki doesn't have evidence in your vault, it abstains honestly rather than inventing facts.

---

## 8. Personal Vocabulary (Proper-Noun Learning)

Speech engines often mishear Indian/international names, project codenames, and niche jargon. Muki solves this locally with its **Lexicon Engine**:

- **Automatic Learning:** Editing a misspelled name in any memory transcript teaches Muki the canonical spelling and alias automatically.
- **Manual Management:** Go to **Settings → Intelligence → Voice Transcription → Personal Vocabulary** to add entries tagged as **Person**, **Project**, **Place**, or **Term**, along with optional comma-separated aliases (common mishearings).
- **How It Helps Everywhere:**
  1. Passes your custom terms as **speech biasing hints** to OS speech recognition (`contextualStrings`) and **Whisper** (`prompt`).
  2. Applies phonetic/edit-distance post-corrections to transcripts and **Voice Search** queries (auto-applying high-confidence fixes with undo, and surfacing medium-confidence ones in Quick Review).

---

## 9. Settings, Offline AI Models & Experimental AI Labs

Tap the **Shield icon** at the top-right of any screen to open **Privacy & Preferences**:

### General
- **Appearance:** `System` / `Light` / `Dark` warm paper-and-ink theme.
- **Floating Voice Badge** *(Android)*: Toggle the floating mascot capture orb and manage overlay/mic permissions.
- **Quick Recording Setup** *(iOS)*: Guided setup card showing how to add **Record a thought** to Control Center (`iOS 18+`), Lock Screen, and the iPhone Action Button, plus quick access to review any pending recording.
- **Sample Memories:** Toggle demo memories on or off anytime.
- **App Updates (About):** Displays your current version and lets you manually **Check for updates** anytime.

### Intelligence → Voice Transcription
- **Phone Built-in (Default · 0 MB):** Instant live on-device dictation that **fails closed** if your device does not support strict offline OS speech recognition (never silently falls back to cloud OS speech; includes a button on Android to verify/download the offline English pack). Even when live offline dictation is unavailable, local audio recording still works seamlessly with On-Device Whisper.
- **On-Device Whisper (`whisper.rn`):** Download open-source quantized GGML models from HuggingFace for high-accuracy offline transcription:
  - **Tiny (English)** — `32 MB` (fastest)
  - **Base (Multilingual · Recommended)** — `60 MB` (great for accents, proper nouns & Hinglish)
  - **Small (High Accuracy)** — `190 MB` (best in noisy environments)
- **Personal Vocabulary:** Add/delete custom names, projects, places, and terms.

### Intelligence → Smart Offline Search
- **Off (Keyword Only):** `0 MB` extra storage, instant keyword + entity search.
- **English Smart Search (`bge-small-en`):** `35 MB` download, ~75 MB active RAM.
- **Multilingual & Hinglish Search (`multilingual-e5-small`):** `126 MB` download, cross-language semantic recall for English, Hindi & Hinglish.
- Automatically backfills embeddings for existing memories and displays live indexing progress.

### Intelligence → AI Understanding (Experimental AI Labs)
> **Disabled by default.** When off, zero experimental code runs and Muki uses its fast built-in local NLU engine.

When enabled, you can experiment with:
1. **On-Device AI (`llama.rn` GGUF):** 100% offline local LLM classification with automatic RAM-based device recommendations and exclusive model memory leasing (`ModelResourceGovernor` ensures Whisper, Embeddings, and Local LLM never fight for RAM at the same time):
   - **Qwen 2.5 0.5B (Fastest)** — `395 MB`
   - **Gemma 3 1B (Balanced)** — `720 MB`
   - **Qwen 2.5 1.5B (Multilingual)** — `985 MB`
   - **Custom GGUF URL** (HTTPS-validated)
2. **Local Kev Server:** Connect to a self-hosted private LAN/loopback endpoint.
3. **Opt-in Cloud Modes (`Jev Cloud` or BYOK `Cloud LLM` — Gemini, OpenAI, OpenRouter):** Requires turning on a separate explicit **Allow Cloud Requests** switch. API keys are stored strictly in hardware-backed `expo-secure-store` (never in SQLite or exported backup archives).

---

## 10. Privacy, Backup & Complete Data Ownership

- **Local-First Vault:** All memories, tasks, reminders, vocabulary entries, vector embeddings, and audio recordings live exclusively in local SQLite + app document storage (`muki_audio/`).
- **Cloud Backup Blocked on Android:** Explicitly enforces `android:allowBackup="false"` and excludes all domains from Android Auto Backup & device transfer.
- **Export Backup (Portable ZIP):** Go to **Settings → Your Data → Export Backup** to stream a portable `.zip` archive (`muki-backup-v2-YYYY-MM-DD.zip`) containing a versioned `manifest.json` plus all original audio recordings (`audio/<assetId>.<ext>`) with CRC-32 integrity checksums. Archives are streamed entry-by-entry directly to disk to keep memory usage low, local device paths are stripped for cross-device portability, and sensitive API keys stored in `expo-secure-store` are **never** included.
- **Restore Backup (ZIP & Legacy JSON):** Go to **Settings → Your Data → Restore Backup** to import a portable `.zip` archive (restoring memories, tasks, reminders, commitments, vocabulary, and playable audio recordings into the new device's vault) or a legacy v1 `.json` backup. Archive paths and manifests are validated before writing to SQLite; missing or CRC-corrupted audio entries are skipped safely with warnings while all healthy notes and recordings restore.
- **Delete All Data:** Go to **Settings → Your Data → Delete All Data** (with confirmation) for a zero-trace wipe of every memory, task, reminder, audio recording, downloaded Whisper/Embedding/LLM model, pending overlay queue, and SecureStore secret.

---

## 11. Platform Availability Matrix (Android vs. iOS vs. Web)

| Feature | Android (Standalone) | iOS (Standalone) | Web Preview |
|---|:-:|:-:|:-:|
| Voice Capture + Live On-Device Dictation + Pause/Resume | Yes | Yes | Browser Web Speech |
| On-Device Whisper (`whisper.rn`) | Yes | Yes | No |
| Smart Offline Semantic Search (`llama.rn`) | Yes | Yes | Keyword only |
| On-Device Experimental GGUF LLM (`llama.rn`) | Yes | Yes | No |
| Adaptive Companion Micro-Widgets (Checklists, Routines & Timers) | Yes | Yes | Yes |
| Interactive Living Lists + Voice Check-Off / Removal | Yes | Yes | Yes |
| Grounded Memory Q&A | Yes | Yes | Yes |
| Personal Vocabulary (Lexicon) | Yes | Yes | Yes |
| Native Repeating & One-Shot Reminder Notifications + Snooze | Yes | Yes | No |
| Location-Triggered Geofence Reminders | Unavailable *(no GPS permissions)* | Unavailable *(no GPS permissions)* | Unavailable |
| Portable ZIP Backup/Restore (with Audio) & Legacy JSON Import | Yes | Yes | File download / import |
| Zero-Trace Data Wipe | Yes | Yes | Local wipe |
| **Floating Voice Badge** | **Yes** | No *(Android-only)* | No |
| **Android Quick Settings Tiles** | **Yes** | No *(Android-only)* | No |
| **iOS Control Center & Lock Screen Controls (`iOS 18+`)** | No *(iOS-only)* | **Yes** *(background capture + Live Activity)* | No |
| **Dynamic Island & Lock Screen Live Activity (`iOS 16.1+`)** | No *(iOS-only)* | **Yes** | No |
| **iOS Lock Screen Widget (`iOS 16+`) & Action Button Shortcut (`iOS 16.4+`)** | No *(iOS-only)* | **Yes** | No |
| **App Icon Long-Press Quick Actions** | **Yes** | **Yes** | No |
| **In-App Update Notifications** | **Yes** | **Yes** | No |

### Extensible Widget Roadmap (Future Plugins)
Because the micro-widget system uses a pluggable detector + renderer registry (`src/core/widgets/` & `src/ui/widgets/`), additional everyday widgets can be added without modifying screen boilerplate based on user feedback—such as **Quick-Copy Fact Pins** (parking spot, lock codes, Wi-Fi), **IOU / Money Trackers**, and **Health / Symptom Logs**.
