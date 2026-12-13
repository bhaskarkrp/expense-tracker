<p align="center">
  <img src="docs/banner.svg" alt="Expense Tracker: bank SMS to split to monthly categories, all on your phone" width="100%"/>
</p>

<p align="center">
  <img alt="Platform" src="https://img.shields.io/badge/platform-Android-3DDC84?logo=android&logoColor=white">
  <img alt="Expo SDK 58" src="https://img.shields.io/badge/Expo-SDK%2058-000020?logo=expo">
  <img alt="TypeScript" src="https://img.shields.io/badge/TypeScript-strict-3178C6?logo=typescript&logoColor=white">
  <img alt="Tests" src="https://img.shields.io/badge/tests-67%20passing-15803D">
  <img alt="Privacy" src="https://img.shields.io/badge/network-none-DC2626">
</p>

An Android app that reads your bank, card and UPI SMS, asks whether to **split** each
payment and with whom, and logs **your share** by **category**, month by month.

**Privacy model:** no server, no account, no analytics, no third-party apps. The private build
**has no `INTERNET` permission**, so Android itself blocks every network request.

---

## Contents
- [Features](#features)
- [Screenshots](#screenshots)
- [Architecture](#architecture)
- [How a payment flows through the app](#how-a-payment-flows-through-the-app)
- [Data model](#data-model)
- [Project structure](#project-structure)
- [Build and install](#build-and-install)
- [First run (iQOO / Vivo and other Android phones)](#first-run-iqoo--vivo-and-other-android-phones)
- [Testing](#testing)
- [Known limits](#known-limits)

## Features

| | |
|---|---|
| 📩 **Automatic capture** | Bank SMS (SBI, HDFC, ICICI, Axis, Kotak, slice and other cards) read as they arrive; optionally GPay / PhonePe / Paytm / bank-app notifications |
| 🔔 **"Log or split?" prompt** | A notification for each payment opens the **Inbox** |
| ➗ **Splits** | Equal, exact ₹ or percent, with or without you; leftover paise go to you |
| ⚡ **Bulk actions** | Select many Inbox payments → **Just me** or **Split** with one category; re-categorise many expenses at once |
| 📊 **Monthly view** | Your spend by category, paid vs lent, month switcher |
| 🤝 **Who owes you** | Per person and per expense; mark paid or settle all |
| ⏳ **Late or missing SMS** | Add by hand (pending); it's confirmed automatically when the SMS arrives (same reference, or same amount within 48 h) |
| 🔍 **Check SMS** | Rescan this month, last month or 3 months; shows what happened to every bank message, and brings missed ones in |
| 🔁 **No duplicates** | SMS + GPay alert for one payment count once; rescans never double-count |
| 🧾 **Statement import** | CSV statement confirms pending entries, adds missed payments for review, skips credits and card-bill payments |
| 💾 **Backup folder** | A folder you pick: `meta.json` + `YYYY-MM.json` + `YYYY-MM.csv` per month, updated after every change; view past months from the files; restore after reinstall |
| 🧠 **Learns categories** | Remembers merchant → category from your choices (rule-based, on device) |

## Screenshots

<sub>Demo data only (made-up people and payments), captured from an Android emulator.</sub>

| Monthly | Expenses | Inbox | Bulk split |
|:---:|:---:|:---:|:---:|
| <img src="docs/screenshots/monthly.png" width="200" alt="Monthly spend by category"> | <img src="docs/screenshots/monthly-list.png" width="200" alt="Expense list with status"> | <img src="docs/screenshots/inbox.png" width="200" alt="Inbox of captured bank SMS"> | <img src="docs/screenshots/bulk-split.png" width="200" alt="Split several payments at once"> |
| Your share by category | Note as the name, merchant underneath; ✅ ⏳ ⚠️ status | Payments captured from bank SMS | Select several → category + group |

| Split | Who owes you | Check SMS |
|:---:|:---:|:---:|
| <img src="docs/screenshots/split.png" width="200" alt="Split an expense with a group"> | <img src="docs/screenshots/owed.png" width="200" alt="Who owes you"> | <img src="docs/screenshots/scan.png" width="200" alt="Check SMS for missed payments"> |
| Equal, exact or percent; groups | Per person, settle up | What happened to every bank message |

<details>
<summary>Regenerating the screenshots</summary>

```bash
# demo database built with the app's own schema and queries (made-up data)
node --experimental-strip-types --experimental-sqlite --no-warnings \
  --import ./tests/helpers/resolve-ts.mjs scripts/make-demo-db.ts demo.db
# copy it into the app on an emulator (adb root), send test SMS with `adb emu sms send`,
# then for each screen:
scripts/screenshot.sh monthly
```
</details>

## Architecture

```mermaid
flowchart TB
  subgraph Phone["📱 Android phone (nothing leaves this box)"]
    direction TB
    subgraph Native["Native module · Kotlin (modules/expense-capture)"]
      SMS["SmsReceiver<br/>SMS_RECEIVED broadcast"]
      NL["PaymentNotificationListener<br/>GPay · PhonePe · Paytm · bank apps"]
      Q[("CaptureStore<br/>private queue")]
      N["Notifier<br/>'₹840 paid. Log or split it?'"]
      INBOX["readSmsInbox()<br/>catch-up scan"]
      SMS --> Q
      NL --> Q
      SMS --> N
      NL --> N
    end

    subgraph JS["React Native app · TypeScript"]
      SYNC["services/ingest<br/>sync on open / resume / event"]
      CORE["services/ingestCore<br/>parse → dedupe → match"]
      LIB["lib/<br/>parser · split · matching · statement"]
      UI["Screens (Expo Router)<br/>Monthly · Inbox · Owed · Setup"]
      BK["services/backup"]
      ST["services/statementImport"]
    end

    DB[("SQLite<br/>expenses.db")]
    FOLDER[["📁 Backup folder you chose<br/>meta.json · YYYY-MM.json · YYYY-MM.csv"]]
    CSV[["🧾 Bank statement CSV"]]

    Q -- "getQueued / ackQueued" --> SYNC
    INBOX --> SYNC
    SYNC --> CORE
    CORE --> LIB
    CORE --> DB
    UI <--> DB
    UI --> BK --> FOLDER
    CSV --> ST --> DB
    N -. "tap opens expensetracker://review" .-> UI
  end

  NET["🌐 Internet"]
  Phone -. "blocked: no INTERNET permission" .-x NET
```

**Design choices**

- **Native capture, JS logic.** The Kotlin side only listens, queues and notifies, using a light
  regex to decide whether a message is worth keeping. All real parsing, matching and storage is in
  TypeScript, so it's unit-tested and shared by the live receiver, the inbox scan and Check SMS.
- **Queue + catch-up.** Phones (especially iQOO / Vivo / Xiaomi) kill background apps. Anything the
  receiver caught waits in a private queue; anything it missed is read from the SMS inbox the next
  time the app opens. A content hash makes both paths idempotent.
- **Money in paise.** All amounts are integers; leftover paise from splits go to you.
- **Local-time dates.** Stored as `YYYY-MM-DDTHH:mm` so a payment at 11:59 pm on 31 Dec stays in
  December. Dates are taken from the SMS text, not its arrival time.
- **No network by construction.** `app.config.ts` removes `INTERNET` when `PRIVATE_BUILD=1`.
  Dev builds keep it only so the Metro dev server can load code.

## How a payment flows through the app

```mermaid
sequenceDiagram
  autonumber
  participant Bank as Bank SMS
  participant RX as SmsReceiver (Kotlin)
  participant Q as CaptureStore queue
  participant App as App (ingest)
  participant DB as SQLite
  actor You

  Bank->>RX: "Rs.840 debited … To SWIGGY … Ref 4345…"
  RX->>Q: save raw message
  RX-->>You: notification "₹840 paid. Log or split it?"
  You->>App: tap notification / open app
  App->>Q: getQueued()
  App->>App: parseMessage() → amount, merchant, ref, date
  alt same payment already seen (ref, or GPay alert ±15 min)
    App->>DB: capture = duplicate
  else matches an entry you added by hand (ref, or amount ±48 h)
    App->>DB: expense → ✅ confirmed
  else card-bill payment / failed / reminder
    App->>DB: capture = skipped (visible, can be logged anyway)
  else new payment
    App->>DB: capture = new (Inbox)
    You->>App: Just me / Split + category
    App->>DB: expense + splits (your share, who owes you)
  end
  App->>Q: ackQueued()
  App->>App: write month file to backup folder
```

**Expense status**

| Status | Meaning |
|---|---|
| ⏳ Pending | Added by hand; no SMS or statement row confirms it yet (cash stays pending; it still counts) |
| ✅ Confirmed | Backed by an SMS, app alert or statement |
| ⚠️ Review | Found only in an imported statement; check it |

## Data model

```mermaid
erDiagram
  categories ||--o{ expenses : "category_id"
  expenses ||--o{ splits : "expense_id"
  people ||--o{ splits : "person_id"
  groups ||--o{ group_members : "has"
  people ||--o{ group_members : "in"
  expenses ||--o{ captures : "logged or matched"
  categories ||--o{ merchant_categories : "learned"

  expenses {
    int id PK
    text occurred_at "local time"
    text month "YYYY-MM"
    int total_paise
    int my_share_paise
    text merchant
    text note
    text status "pending, confirmed, statement_only"
    text source "manual, sms, notification, statement"
    text ref "bank reference"
  }
  splits {
    int expense_id FK
    int person_id FK
    int amount_paise "they owe you"
    text settled_at
  }
  captures {
    text body_hash UK "dedupe key"
    text source "sms or notification"
    text body
    int amount_paise
    text status "new, logged, matched, duplicate, ignored"
  }
  people {
    int id PK
    text name
  }
  groups {
    int id PK
    text name
  }
  group_members {
    int group_id FK
    int person_id FK
  }
  categories {
    int id PK
    text name
    text icon
  }
  merchant_categories {
    text merchant_key PK
    int category_id FK
  }
```

## Project structure

```
src/app/                    screens (Expo Router)
  (tabs)/index.tsx          Monthly: totals by category, expenses, bulk category
  (tabs)/review.tsx         Inbox: captured payments, bulk Just me / Split
  (tabs)/owed.tsx           Who owes you
  (tabs)/settings.tsx       Setup: capture permissions, backup, statement, people, groups, categories
  expense/[id].tsx          Add / edit / split ("new", or ?capture=<id> from the Inbox)
  person/[id].tsx           One person's unsettled splits
  scan.tsx                  Check SMS for a period
  archive/                  Past months read from backup files
src/lib/                    pure logic: parser, split, matching, statement CSV, money, dates, labels
src/services/               ingest (+ testable ingestCore), backup, statement import, events
src/db/                     SQLite schema/migrations + queries
src/components/             UI kit, category picker, bulk log sheet
modules/expense-capture/    native Android module (Kotlin)
tests/                      unit + end-to-end tests (Node's built-in SQLite)
docs/                       banner, screenshots
scripts/make-demo-db.ts     demo database (made-up data) for screenshots
scripts/screenshot.sh       capture a phone screenshot into docs/screenshots
```

## Build and install

Requirements: Node 22+, JDK 17, Android SDK (`~/Android/Sdk`).

```bash
npm install
npm test                       # 67 tests
npm run typecheck
```

**Private release APK (no internet permission)**

```bash
export ANDROID_HOME=$HOME/Android/Sdk
PRIVATE_BUILD=1 npx expo prebuild --platform android --clean
echo "sdk.dir=$ANDROID_HOME" > android/local.properties
cd android && ./gradlew assembleRelease -PreactNativeArchitectures=arm64-v8a
# → android/app/build/outputs/apk/release/app-release.apk
```

Install with USB debugging on (installing over the old version keeps your data):

```bash
adb install -r android/app/build/outputs/apk/release/app-release.apk
```

> Google Play Protect blocks sideloaded apps that read SMS when they're installed from a file
> manager. Installing over `adb` avoids that.

**Development build (live reload)**

```bash
npx expo prebuild --platform android --clean   # keeps INTERNET for the Metro dev server
npx expo run:android
```

## First run (iQOO / Vivo and other Android phones)

1. **Setup → Allow SMS + notifications.** If Android says *Restricted setting*:
   App info → ⋮ → **Allow restricted settings**, then grant **SMS** and **Notifications** under Permissions.
2. **Setup → Allow running in background.** On iQOO / Vivo also:
   App info → Battery → allow background activity; iManager → **Auto-start** on; lock the app in Recents.
3. Optional: **Turn on notification access** for GPay / PhonePe / Paytm alerts.
4. **Choose backup folder** (e.g. `Documents/ExpenseTracker`).
5. Add people and groups.

The first scan reads SMS from the 1st of last month. Use **Check SMS → 3 months** to go further back.

## Testing

| Layer | What's covered |
|---|---|
| `tests/parser.test.ts` | SBI, HDFC, ICICI, Axis, Kotak, slice SMS formats; GPay / PhonePe alerts; OTPs, credits, declines, reminders, card-bill payments; month boundaries |
| `tests/split.test.ts` | Equal / exact / percent, paise rounding, totals always add up |
| `tests/matching-statement.test.ts` | Reference / amount / time matching, ambiguity, duplicate detection, statement CSV formats |
| `tests/flow.test.ts` | End to end on real SQLite: migrations, splits and settling, SMS → Inbox, SMS + GPay dedupe, pending → confirmed, statement import and re-import, Check SMS, bulk category, bulk split |

Manual checklist on a phone:

- [ ] **Setup → Send a test bank SMS** → notification → tap → payment in the Inbox
- [ ] Inbox → **Split** → people → "Your share" updates → Save → Monthly and Owed update
- [ ] Inbox → **Select several → Just me / Split** → category → all logged
- [ ] Add ₹250 by hand, then send the SBI test SMS (₹250) → the entry becomes ✅ Confirmed
- [ ] Swipe the app away, make a payment, reopen → payment appears (inbox catch-up)
- [ ] Uninstall → reinstall → choose the same backup folder → **Restore**
- [ ] **Setup → Privacy** says "no internet permission"

**Adding a bank format:** if a real SMS is missed or misread, add it (account number masked)
to `SAMPLES` in `tests/parser.test.ts`, run `npm test`, then adjust `src/lib/parser.ts`.

## Known limits

- Android only: iOS doesn't let apps read SMS.
- Statements must be CSV (PDF and Excel aren't read; save Excel as CSV).
- Rule-based SMS parsing: new bank formats may need a sample and a rule.
- The backup folder is on the phone; copy it off the phone now and then.
