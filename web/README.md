# AI E-Challan: web version (HTML + CSS + JavaScript + Firebase)

This folder is the whole app. There is no backend server, no MongoDB, no Node
build and no IP-camera setup. Pages are plain HTML files. Data and logins live in
Firebase. Vehicle detection runs inside the browser.

## 1. One-time Firebase console setup (about 3 minutes)

Open <https://console.firebase.google.com> and select your Firebase project.

1. **Authentication → Sign-in method → Email/Password → Enable → Save.**
   Users log in with a User ID such as `ADMIN01`. The app turns it into the email
   address stored for that user.
2. **Firestore Database.** Create it if you haven't already. Production mode is
   fine, and the region can be anything near you.
3. **Firestore Database → Rules.** Replace everything with the contents of
   [`firestore.rules`](firestore.rules), then click **Publish**.
   *This step matters.* The rules are what stop strangers from reading or
   changing your data. While Firestore is in "test mode", anyone with the
   project id can read and write everything.
4. *(Optional)* In Google Cloud Console → APIs & Services → Credentials, restrict
   the browser API key to your deployed domains and `localhost`.
   A Firebase web API key is not a secret. Restricting it only limits misuse.

## 2. Run it on this computer

Double-click **`START.bat`**, or run:

```
python serve.py
```

Then open <http://localhost:5500>. Keep the window open while you use the app.

> Opening `index.html` directly from a folder (`file://…`) will **not** work,
> because browsers block ES modules there. Use `START.bat` or `serve.py`.

## 3. First run

1. On the first visit, the login page shows **First-time setup**. Create the
   administrator account there. Only the very first person can do this.
2. Go to **Settings → Demo data → Load demo data**. This adds 3 cameras and 3
   fictional vehicles.
3. Open **Camera Station** and pick a camera. Choose a source:
   - **This device's camera**: a webcam or phone camera.
   - **Video file** or **Image file** from disk.
   - **Sample image**: the bundled traffic photo.

   Press **Start**. Detections show up live in **Violations** and on the
   **Dashboard**.
4. Approve a violation, then **Issue challan**. Open the challan to notify the
   owner (SMS app, WhatsApp or a copied link), record a payment, or print it.

Other officers can use the **Request account** tab on the login page. An admin approves
them under **Users**. Admins can also create users directly.

## 4. Put it online (free) and use it on phones

Phones only allow camera access on `https://`, so to use phones you need to
publish the app. All three options below are free and give you https. Deploy
the **`web`** folder only. `old-backup/` holds your keys and must never be
uploaded.

### Option A: Firebase Hosting (recommended, same project)

Run these in a terminal opened in the `web` folder. Node.js must be installed.

```
npx firebase-tools login
npx firebase-tools deploy --only hosting,firestore:rules
```

- The site is hosted at the URL shown by Firebase Hosting for your project.
- The same command also publishes `firestore.rules`.
- To update after a change, run the `deploy` line again.
- `npx` runs the Firebase CLI without installing anything globally.

### Option B: Netlify Drop (no terminal)

1. Sign up free at <https://app.netlify.com>.
2. Open <https://app.netlify.com/drop> and drag the **`web`** folder onto the
   page. You get a URL like `https://random-name.netlify.app`. You can rename it
   under **Site configuration → Change site name**.
3. To update: open the site in Netlify, go to **Deploys**, and drag the `web`
   folder there again.
4. Publish `firestore.rules` yourself, as described in step 1 of this README.

### Option C: Vercel

In the `web` folder, run `npx vercel` (first time) and then `npx vercel --prod`.
Publish `firestore.rules` yourself, as for Netlify.

> On Netlify or Vercel, also add the new domain under Firebase console →
> **Authentication → Settings → Authorized domains**.

### Install it on a phone (PWA)

- **Android (Chrome or Edge):** open the site and log in. Tap **Install** on
  the *Install E-Challan* banner, or use browser menu ⋮ → **Install app**.
- **iPhone (Safari):** open the site, then tap **Share** → **Add to Home
  Screen**.

The app then opens full-screen from its home-screen icon. It has a bottom tab
bar (Home, Camera, Violations, Challans, More), and you can long-press the icon
for shortcuts.

The phone keeps the app files and AI libraries, so the app opens fast and uses
less mobile data. Data is always live from Firestore. With no internet, it shows
an offline screen. After each redeploy, phones get the new version the next time
the app is opened.

## 5. What detects what

| Violation | How it's detected |
|---|---|
| Triple riding | TensorFlow.js COCO-SSD in the browser: 3 or more people on one motorcycle for 3 frames in a row |
| Wrong-side driving | Vehicle tracking compared with the camera's *permitted traffic direction* (set this in **Cameras**) |
| No helmet / prohibited container | Optional: Groq vision AI. Add a Groq API key in **Settings → AI & OCR** |
| Signal violation / anything else | The officer clicks a button under *Report what you see* on the Camera Station |
| Number plate | Tesseract.js in the browser, or OCR.Space if you add its key |

There is also an **Analyse an image** tool on the Violations page for uploaded
photos.

Only plates that exactly match a registered vehicle can receive an automatic
challan. Automatic challans are off by default; turn them on under **Settings**.
Everything else waits for an officer to review it.

## 6. Limits and trade-offs (free Spark plan)

- Firestore free quota is about **50,000 reads and 20,000 writes per day**.
  - Each running camera writes a heartbeat and snapshot every 5 seconds, which
    is about 17,000 writes per day for a full day.
  - Run one or two stations at a time, or raise *Live snapshot every (s)* in
    **Settings**.
- Evidence photos are stored as compressed JPEG inside Firestore (each document
  is limited to 1 MB). Cloud Storage needs the paid Blaze plan.
- No real SMS gateway or online payment is built in. The owner gets a public
  notice link (`notice.html`), and officers record payments by hand. You can put
  your own UPI or payment link in **Settings**.
- API keys entered in Settings (Groq, OCR.Space) are stored in Firestore. Any
  signed-in staff member can read them, and they are sent from the browser. Use
  keys with low spending limits.
- In-browser detection is lighter than the old Python/YOLO pipeline. Expect
  more false positives and misses, which is why officer review is the default.

## Files

```
index.html          login / first-time setup
dashboard.html …    one HTML page per screen
notice.html         public challan lookup for vehicle owners (no login)
css/style.css       all styling
js/firebase-config.js   blank tracked template
js/firebase-config.local.example.js   copy/rename to the gitignored local configuration
js/*.js             shared logic (auth, database, detection, OCR, challans)
js/pages/*.js       code for each page
firestore.rules     security rules (paste into the console, or deploy)
manifest.webmanifest, sw.js, offline.html, js/pwa.js   installable app (PWA)
assets/icons/       app icons
firebase.json, _headers, vercel.json   hosting config (Firebase / Netlify / Vercel)
serve.py, START.bat local web server
```
