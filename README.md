# FinFlow — Personal Finance Manager (100% Free Firebase Spark Plan)

A complete, production-ready, responsive Personal Finance Manager built with **HTML5, CSS3, Vanilla JavaScript (ES6+ Modules), Firebase Authentication, Cloud Firestore, Firebase Hosting, Chart.js, and Lucide Icons**.

**Runs 100% on the free Firebase Spark Plan** — no Blaze plan, billing card, or Cloud Functions deployment required.

---

## Features

- **Secure Authentication (Free Spark Plan)**:
  - Register with Full Name, Unique Username, Phone Number, Email, and Password.
  - Sign in using **Email + Password**, **Username + Password**, or **Phone Number + Password**.
  - Passwords are managed exclusively by Firebase Authentication (never stored in Firestore).
  - Username & phone uniqueness and login lookup use atomic Firestore transactions + `userLookups/{type}_{value}` documents protected by strict `firestore.rules` (`allow get: if true; allow list: if false;` — single-doc exact lookup only, collection listing/enumeration blocked).
  - Password reset email, session persistence (`Keep me signed in`), and route protection on all authenticated pages.
- **Dynamic Dashboard**:
  - 6 live summary cards: Total Available Balance, Total Income, Total Expenses, Pending Borrowed, Pending Lent, and Net Savings.
  - Monthly budget progress bar with configurable warning alerts.
  - Interactive Chart.js visualizations: Income vs. Expenses (6 months), Category Expense Breakdown, and Monthly Spending Trend.
  - Quick Action buttons (Add Income, Add Expense, Borrow Money, Lend Money).
- **Income & Expense Management + Quick Smart Entry**:
  - Dedicated `Add Transaction` quick-entry page and `Transactions` management page.
  - Smart keyboard-navigable autocomplete for descriptions, recent amounts, last-used categories, and payment methods (`Cash`, `UPI`, `Bank Transfer`, `Card`, `Other`).
  - Global search (`Ctrl+K`), multi-filter toolbar, sorting, pagination, and CSV export.
- **Borrowed & Lent Money Tracker + Repayments**:
  - **Pending Borrowed**, **Pending Lent**, and **Net Position** use each person's remaining balance after repayments and receipts. Borrowed and lent amounts cancel only within the same person's ledger. This calculation leaves individual loans unchanged.
  - In each person's export summary, lending against a larger debt counts as **Repaid**. Borrowing against a larger loan counts as **Received**. A saved mutual offset counts once. The history keeps the original transaction types.
  - PDF and Excel exports show balances after each event, newest first. Orange means you owe money and blue means money is owed to you. In Excel the underlying balance is positive for debt and negative for money to collect. Loan outstanding amounts and statuses show the current state.
  - Run `npm test` to check the ledger calculations locally without Firebase.
  - Atomic partial & full repayments using Firestore Transactions (`runTransaction`) with automatic status updates (`Pending` → `Partially Paid` → `Completed`) and full repayment history subcollection.
  - Due-date tracking with header reminder bell for overdue or upcoming (≤7 days) loans.
- **Categories & Settings**:
  - 21 default common categories (6 Income, 15 Expense) built in + optional central `commonCategories` collection, plus unlimited user custom categories with icons and colors.
  - Deleting a custom category preserves all historical transactions.
  - Multi-currency support (default: `INR ₹`), Light & Dark themes, monthly budget limits, and CSV / full JSON data backup.
- **Installable PWA**: Includes `manifest.json` and `sw.js`.

---

## Project Structure

```text
personal-finance-manager/
├── index.html                  # Landing page & auth redirector
├── login.html                  # Login (Email / Username / Phone)
├── register.html               # Registration
├── forgot-password.html        # Password reset
├── manifest.json               # PWA manifest
├── sw.js                       # PWA service worker
├── pages/
│   ├── dashboard.html
│   ├── transactions.html
│   ├── add-transaction.html
│   ├── money-tracker.html
│   ├── reports.html
│   ├── categories.html
│   └── settings.html
├── css/
│   ├── style.css
│   ├── dashboard.css
│   ├── forms.css
│   └── responsive.css
├── js/
│   ├── firebase-config.js      # Add your Firebase config here
│   ├── firebase.js
│   ├── auth.js
│   ├── db.js
│   ├── layout.js
│   ├── dashboard.js
│   ├── transactions.js
│   ├── add-transaction.js
│   ├── ledger.js
│   ├── export.js
│   ├── loans.js
│   ├── repayments.js
│   ├── categories.js
│   ├── reports.js
│   ├── settings.js
│   ├── autocomplete.js
│   ├── validation.js
│   └── utils.js
├── firestore.rules
├── firestore.indexes.json
├── firebase.json
├── package.json
└── README.md
```

---

## Step-by-Step Firebase Setup Guide (Free Spark Plan)

### 1. Create a Firebase Project
1. Go to the [Firebase Console](https://console.firebase.google.com/).
2. Click **Add project**, enter a project name (e.g., `finflow-finance`), and finish creating the project. Keep it on the default **Spark (Free)** plan.

### 2. Register a Web Application & Get Config Values
1. In your Firebase project overview, click the **Web (`</>`)** icon to register a web app.
2. Give it a nickname (e.g., `FinFlow Web`).
3. Copy the `firebaseConfig` object shown on screen.
4. Open `js/firebase-config.js` in this project and paste your `firebaseConfig` values:
   ```js
   export const firebaseConfig = {
     apiKey: "YOUR_REAL_API_KEY",
     authDomain: "your-project.firebaseapp.com",
     projectId: "your-project",
     storageBucket: "your-project.firebasestorage.app",
     messagingSenderId: "1234567890",
     appId: "1:1234567890:web:abcdef"
   };
   ```

### 3. Enable Firebase Authentication
1. In the Firebase Console, open **Build → Authentication → Get started**.
2. Go to the **Sign-in method** tab.
3. Enable **Email/Password** and click **Save**.
4. *(Recommended)* Under **Authentication → Settings → Authorized domains**, ensure `localhost` is listed for local testing.

### 4. Create the Cloud Firestore Database
1. Open **Build → Firestore Database → Create database**.
2. Choose **Start in production mode** (we deploy our strict rules from `firestore.rules`).
3. Select the Cloud Firestore location closest to your users.

### 5. Install Firebase CLI & Link Your Project
```bash
npm install -g firebase-tools
firebase login
firebase use --add
```
Select your Firebase project and assign an alias (e.g., `production`).

### 6. Deploy Firestore Rules, Indexes, and Hosting (No Blaze Plan Needed)
Deploy the security rules, composite indexes, and web app hosting on the free Spark plan:
```bash
firebase deploy
```
*(Or individually: `firebase deploy --only firestore:rules,firestore:indexes` and `firebase deploy --only hosting`.)*

> **Note on Username & Phone Login on Spark Plan:**
> You do **not** need `firebase deploy --only functions` or the Blaze plan.
> `js/auth.js` uses Firestore transactions to reserve `userLookups/username_<username>` and `userLookups/phone_<phone>` during registration, and `firestore.rules` permits only exact single-document `get` lookups while blocking all `list`/collection queries and keeping all financial data under `users/{uid}` strictly private to the signed-in owner.

### 7. Optional: Seeding `commonCategories` in Firestore
All 21 default income and expense categories work out-of-the-box via `DEFAULT_COMMON_CATEGORIES` in `js/db.js`. If you also want them stored in the central `commonCategories` Firestore collection, you can add documents to `commonCategories` directly from the Firebase Console (or via a one-time local Admin SDK script).

### 8. Run the Application Locally
Because the app uses ES6 modules (`type="module"`), serve it over HTTP rather than opening `file://` directly:

Using Node.js:
```bash
npm run dev
```
Or using Python:
```bash
python -m http.server 5000
```
Then open `http://localhost:5000` in your browser.

---

## Verification Checklist

Test the complete end-to-end user journey after deploying:
1. **Register** a new account (`User A`) on `register.html` with full name, unique username, phone number, email, and password.
2. **Logout** from the sidebar and **Sign In** again using `User A`'s **username**, **phone number**, and **email**.
3. On **Dashboard**, verify empty states and click **Add Income** and **Add Expense**; confirm summary cards and Chart.js charts update live.
4. Go to **Categories**, create a custom category, use it in **Add Transaction**, then delete the custom category and confirm historical transactions still display cleanly.
5. Go to **Money Tracker**, add a **Borrowed** loan (e.g. ₹10,000 from Rahul) and a **Lent** loan; record a partial repayment (₹3,000 → `Partially Paid`, Outstanding ₹7,000) and then the remaining ₹7,000 → automatically marked `Completed`.
6. Open **Reports**, switch between Daily / Weekly / Monthly / Yearly / Custom ranges, and click **Export Report CSV**.
7. Open **Profile & Settings**, edit your phone number or currency, and confirm it saves cleanly.
8. Register a second account (`User B`) in an incognito window and verify `User B` sees completely empty, isolated data and cannot read `User A`'s Firestore documents.
