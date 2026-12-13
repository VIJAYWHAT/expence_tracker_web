# FinFlow — Action Steps & Account Creation Troubleshooting

This separate guide lists the exact steps to finish configuring Firebase Console for project **`finflow-finance-c27ff`** and verify user registration & login on the **free Spark plan**.

---

## 1. Check These 3 Settings in Firebase Console (Required)

Open your project console:
`https://console.firebase.google.com/project/finflow-finance-c27ff/overview`

### Step A — Enable Email/Password Sign-In
1. In the left menu, click **Build → Authentication**.
2. If you see **Get started**, click it.
3. Click the **Sign-in method** tab.
4. Click **Email/Password** → toggle **Enable** ON → click **Save**.

### Step B — Verify Cloud Firestore Database Exists
1. In the left menu, click **Build → Firestore Database**.
2. If you see **Create database**, click it:
   - Choose **Standard Edition** / **Production mode** → **Next** → pick a location (e.g., `asia-south1`) → **Enable**.
3. If the database already exists, confirm the **Rules** tab shows the rules from `firestore.rules` (especially `match /userLookups/{lookupId}`).

### Step C — Check Authorized Domains (If Using Local IP / Custom URL)
1. Go to **Build → Authentication → Settings → Authorized domains**.
2. `localhost` and `finflow-finance-c27ff.web.app` are added automatically.
3. Always open your local server at **`http://localhost:5000`** (or your deployed site **`https://finflow-finance-c27ff.web.app`**) rather than `http://192.168.3.116:5000`, because LAN IP addresses are not authorized by Firebase Auth by default.

---

## 2. Redeploy the Updated Code & Rules

Run this single command from `D:\Expense tracker`:

```bash
firebase deploy
```

This uploads the updated `js/auth.js` (improved error reporting & immediate token refresh), HTML favicons, `sw.js`, `firestore.rules`, and `firestore.indexes.json` to `https://finflow-finance-c27ff.web.app`.

---

## 3. Run Locally Without Clean-URL `301` Redirects (Optional)

In your terminal log, `npx serve` returned:
- `GET /register.html -> 301 -> GET /register -> 200` (this is normal `serve` clean-URL behavior, **not** an error)
- `GET /favicon.ico -> 404` (now fixed by adding inline SVG favicons to all HTML pages)

If you prefer serving locally without `301` redirects, run:

```bash
npm run dev:python
```

Then open **`http://localhost:5000/register.html`** (or test directly on **`https://finflow-finance-c27ff.web.app`**).

---

## 4. What Any Registration Error Message Means

If account creation still shows a red banner on `/register`, the updated `js/auth.js` now displays the exact Firebase reason:

| Message Shown | Cause & How to Fix |
| --- | --- |
| `Email/Password sign-in is not enabled in Firebase Console...` | Complete **Step A** above in Firebase Console → Authentication → Sign-in method. |
| `Could not connect to Cloud Firestore...` or `Firestore database is not ready yet` | Complete **Step B** above in Firebase Console → Firestore Database. |
| `Permission denied by Firestore security rules...` | Run `firebase deploy --only firestore:rules` from `D:\Expense tracker`. |
| `This domain is not authorized for Firebase Auth...` | Use `http://localhost:5000` or `https://finflow-finance-c27ff.web.app` instead of the `192.168.x.x` LAN IP. |
| `This username is already taken` / `An account with this email address already exists` | Choose a different username/email or sign in on `login.html`. |

If an error still happens after Steps A–C, press **`F12` → Console tab** in the browser and share the exact red error line printed there.
