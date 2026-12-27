# AI Driven Camera Detected RTO E-Challan System

An AI-assisted traffic-enforcement web application for monitoring camera sources, detecting selected traffic violations, reviewing evidence, issuing RTO e-challans, tracking payments, and publishing challan information to vehicle owners.

The active application is the browser-based **`web/`** implementation. It uses plain HTML, CSS, and JavaScript with Firebase Authentication and Cloud Firestore. It does not require a FastAPI/React build or a locally installed database.

> This repository is a project and demonstration system, not a certified or production RTO enforcement platform. Camera detection should be reviewed by an authorized officer, and legal deployment requires appropriate authorization, calibration, privacy controls, and integration with official RTO/transport systems.

## Table of contents

- [How the project works](#how-the-project-works)
- [End-to-end workflow](#end-to-end-workflow)
- [Key features](#key-features)
- [Outputs and deliverables](#outputs-and-deliverables)
- [Project benefits](#project-benefits)
- [Technology stack](#technology-stack)
- [Project structure](#project-structure)
- [Run locally](#run-locally)
- [Firebase setup](#firebase-setup)
- [Using camera and AI features](#using-camera-and-ai-features)
- [Deployment](#deployment)
- [Roles and access](#roles-and-access)
- [Configuration and limits](#configuration-and-limits)
- [Detection capabilities and limitations](#detection-capabilities-and-limitations)
- [Security and privacy](#security-and-privacy)
- [Troubleshooting](#troubleshooting)
- [Repository migration note](#repository-migration-note)

## How the project works

1. A staff member signs in through Firebase Authentication.
2. A camera station receives a laptop/phone camera, uploaded video, uploaded image, or bundled sample image.
3. Browser-side AI and tracking logic analyze frames.
4. The app creates a violation record and compressed evidence image/metadata in Firestore.
5. An officer reviews and approves or rejects the record.
6. The officer may issue an e-challan using configured Motor Vehicles Act sections and fines.
7. Challan details are visible to authorized staff and through the public notice lookup.
8. Staff can notify vehicle owners by opening SMS/WhatsApp flows or copying the public notice link.
9. Payments are recorded manually, and reports aggregate challans, violations, and camera activity.

The system is mostly client-side. Firebase supplies identity and persistent/shared data. Detection and OCR run in the user's browser, while optional third-party AI/OCR services are called from the browser when configured.

## End-to-end workflow

### 1. Administration and setup

- Complete the first-time administrator setup.
- Configure RTO/state details, fine rules, public notice settings, API integrations, and camera stations.
- Create officers directly or approve officer account requests.
- Load demonstration data for presentations and testing.

### 2. Camera monitoring

- Open **Camera Station** and select an available device camera, an uploaded image/video, or the sample traffic image.
- Set or verify the permitted traffic direction for cameras that support wrong-side analysis.
- Start monitoring and review the live detection status.
- Camera heartbeats and snapshots may be sent to Firestore at configurable intervals.

### 3. Violation review

- Detection data appears on the Live Monitoring and Violations screens.
- An officer opens the record and inspects evidence and metadata.
- The record can be approved or rejected.
- The officer can report manual violations for conditions that cannot be detected automatically.

### 4. Number plate recognition

- Browser OCR processes plate crops using Tesseract.js.
- OCR.Space can be used when configured.
- Automatic challan creation should only occur when the OCR result exactly matches a registered vehicle and automatic challans are enabled.

### 5. E-challan creation

- The officer selects the applicable violation/rule and issues the challan.
- The challan includes vehicle/plate details, evidence reference, violation, configured section, fine, status, and timestamps.
- Challan PDF/print and public-notice flows are available where implemented.

### 6. Notice and payment

- Staff can open SMS or WhatsApp flows or copy the public notice link.
- Vehicle owners can use the public notice page to look up challan information without a staff login.
- Officers record payment status and payment details manually. The app does not process real payment by itself.

### 7. Reporting

- Dashboard and report views provide operational totals and charts.
- Reports can be filtered by date and exported to CSV where supported.
- Optional AI report summaries require a configured third-party provider.

## Key features

- Administrator and traffic-officer authentication
- First-time setup and officer account-request approval
- Browser camera, uploaded image, uploaded video, and sample-image sources
- Live camera monitoring and camera health alerts
- COCO-SSD browser detection
- Triple-riding and wrong-side-driving analysis
- Optional Groq vision analysis for no-helmet and prohibited-container cases
- Manual violation reporting
- Tesseract.js and optional OCR.Space number-plate recognition
- Vehicle registry
- Violation-rule and fine management
- Evidence capture and violation review
- E-challan creation and status tracking
- Public challan lookup
- SMS/WhatsApp handoff and payment recording
- Dashboard, charts, CSV reports, and AI summaries
- Installable PWA experience for supported mobile browsers
- Firebase Hosting, Netlify, and Vercel deployment configuration

## Outputs and deliverables

The project can produce:

- Live or captured traffic evidence images
- Violation records with type, confidence/source, camera, timestamp, and plate data
- Camera activity and health records
- Registered vehicle records
- Reviewed/approved/rejected violation records
- E-challan records containing applicable rule, section, fine, status, and public lookup identifier
- Challan print/PDF or browser print output
- Public notice links
- SMS or WhatsApp handoff content
- Manual payment records
- Dashboard totals and charts
- Filtered CSV exports
- Optional AI-generated report summaries
- PWA installation for compatible Android/iOS/desktop browsers

## Project benefits

- Reduces manual camera monitoring effort.
- Provides one place to review violations, challans, vehicles, and reports.
- Uses the browser for detection and OCR, avoiding a mandatory local backend/database setup.
- Supports demonstrations on a laptop or mobile camera.
- Provides faster officer review and structured audit records.
- Supports rapid deployment through Firebase Hosting or static hosting providers.
- Makes owner notice lookup publicly accessible through a dedicated notice page.
- Keeps the detection/review decision visible: the project can surface candidates, but final officer review remains central.

## Technology stack

| Area | Technology |
|---|---|
| Application UI | HTML5, CSS, JavaScript |
| Authentication | Firebase Authentication |
| Database/storage | Cloud Firestore |
| Object detection | TensorFlow.js COCO-SSD |
| OCR | Tesseract.js and optional OCR.Space |
| Optional vision AI | Groq API integration |
| Hosting | Firebase Hosting, Netlify, or Vercel |
| Local server | Python `serve.py` / `START.bat` |
| PWA | Web manifest, service worker, offline page |

## Project structure

```text
web/
  index.html                 Login and first-time setup
  dashboard.html             Operational dashboard
  live.html                  Live monitoring
  camera.html                Camera station
  violations.html            Violation review and analysis
  challans.html              Challan management
  cameras.html               Camera configuration
  vehicles.html              Vehicle registry
  rules.html                 Violation rules
  reports.html               Reports and exports
  users.html                 Staff and account requests
  alerts.html                Alerts
  settings.html              Application configuration
  notice.html                Public challan lookup
  css/                       Application styles
  js/                        Application logic
  js/pages/                  Page-specific logic
  assets/                    Images/icons
  firestore.rules            Firestore security rules
  firebase.json              Firebase Hosting configuration
  manifest.webmanifest       PWA metadata
  sw.js                      PWA service worker
  offline.html               Offline PWA page
  serve.py                   Local static server
  START.bat                  Windows local launcher

docs/
  presentation files/screenshots
old-backup/
  ignored backup environment files from the earlier implementation

.gitignore                   Local, secret, editor, and build exclusions
README.md                    Project documentation
```

## Run locally

### Prerequisites

- Python 3
- A modern browser
- A Firebase project
- For phone camera use or external deployment: HTTPS hosting

### Windows quick start

1. Open the `web` folder.
2. Double-click `START.bat`.
3. Open `http://localhost:5500`.
4. Keep the server window open while using the application.

To run directly:

```bat
cd web
python serve.py
```

Do not open `index.html` using `file://` for normal use. Browser module security and camera access behave differently outside an HTTP/HTTPS server.

## Firebase setup

The Firebase values in `web/js/firebase-config.js` are intentionally blank. Copy `firebase-config.local.example.js` to the gitignored `firebase-config.local.js`, then fill the local copy from your Firebase project settings. Do not commit API keys or credentials to this repository.

1. Open the Firebase console and select or create a project.
2. Enable **Authentication → Sign-in method → Email/Password**.
3. Create a Firestore database.
4. In **Firestore → Rules**, publish the contents of `web/firestore.rules`.
5. The app converts a User ID such as `ADMIN01` to the email address used by the application.
6. Use the login page's first-time setup to create the initial administrator.
7. Configure authorized domains for each deployed hostname.

To publish Firebase rules and the static app:

```bat
cd web
npx firebase-tools login
npx firebase-tools deploy --only hosting,firestore:rules
```

The Firebase web API key is normally a project identifier rather than a secret, but browser keys should be restricted to appropriate APIs/domains where possible.

## Using camera and AI features

### Camera sources

- Laptop or phone camera
- Uploaded video file
- Uploaded image file
- Bundled sample image

Camera access normally requires localhost or HTTPS. Browser permissions must be granted.

### Violation detection

| Violation | Detection method |
|---|---|
| Triple riding | TensorFlow.js COCO-SSD, currently based on repeated motorcycle/rider observations |
| Wrong-side driving | Browser tracking compared with the permitted direction configured for the camera |
| No helmet / prohibited container | Optional Groq vision AI |
| Signal/manual violations | Officer manual reporting or configured review workflow |
| Number plate | Tesseract.js or optional OCR.Space |

The app has an image-analysis tool on the Violations screen. Only plates that exactly match a registered vehicle should be used for automatic challan creation. Automatic challans are disabled by default in the documented workflow.

## Deployment

Deploy the **`web`** folder, not `old-backup/` or environment/backup files.

### Firebase Hosting

From `web/`, deploy hosting and Firestore rules:

```bat
npx firebase-tools deploy --only hosting,firestore:rules
```

### Netlify

Drag the `web/` folder into Netlify Drop, or deploy it through Netlify. Publish `firestore.rules` in Firebase separately unless integrated.

### Vercel

From `web/`:

```bat
npx vercel
npx vercel --prod
```

Add deployed domains to Firebase Authentication's authorized-domain list when Firebase Auth blocks the domain.

## Roles and access

| Role | Typical capabilities |
|---|---|
| Administrator | Setup, users/officer approvals, cameras, rules/settings, demo data, reports, challans |
| Traffic Officer | Camera monitoring, violation review, challan creation, vehicle lookup, payment recording |
| Public user | Public notice lookup without staff authentication |

Firestore rules must be reviewed and tested before real use. Authentication alone does not replace server-side authorization and secure data rules.

## Configuration and limits

- Groq and OCR.Space keys can be configured in the application settings.
- Keys entered through a browser application are exposed to the signed-in browser and should be restricted and used with low spending limits.
- Evidence images are compressed and stored in Firestore; documents have a 1 MB size limit.
- Firestore quotas depend on the Firebase billing plan.
- Camera snapshots/heartbeats can create significant write volume. Run limited concurrent stations and increase snapshot intervals when necessary.
- No real SMS gateway or online payment gateway is built in. SMS/WhatsApp flows and manual payment recording provide handoff/manual workflows.
- Cloud Storage is not the default evidence store in this browser implementation.
- Official RTO integration, e-signature/authority workflows, and legal challan issuance require additional backend, identity, audit, and compliance work.

## Detection capabilities and limitations

- Browser-side COCO-SSD is lighter than a dedicated production CV deployment.
- False positives and missed detections are possible.
- Camera angle, resolution, lighting, weather, occlusion, speed, and vehicle type affect results.
- Wrong-side logic requires correct camera direction configuration and cannot infer intent reliably.
- Plate OCR can fail on glare, perspective, dirt, nonstandard plates, and occlusion.
- Optional third-party AI/OCR services introduce cost, network, availability, and privacy dependencies.
- Detection is not a substitute for officer verification or official enforcement approval.
- Live free-tier quotas can be consumed quickly by repeated camera snapshots.

## Security and privacy

- Review `web/firestore.rules` before deployment.
- Restrict Firebase API keys/domains and third-party API spending limits.
- Do not commit `.env`, API keys, service-account files, or backup environment files.
- `old-backup/` is ignored and must not be deployed.
- Define data-retention, access-control, consent, and deletion policies before collecting real vehicle/people evidence.
- Use HTTPS for deployed camera applications.
- Test role access and public data exposure with Firebase rules/emulator tooling.
- Keep dependencies and Firebase CLI tooling updated.

## Troubleshooting

- **Camera unavailable:** use localhost or HTTPS, grant browser camera permission, and verify the device is not used by another application.
- **Login or authorized-domain error:** verify Email/Password Authentication and Firebase authorized domains.
- **Firestore permission denied:** publish `web/firestore.rules` and sign in with an account recognized by the rules.
- **Page is blank/opened by file:** serve `web/` through `serve.py`, `START.bat`, or hosting rather than `file://`.
- **Detection/OCR is poor:** improve light, camera angle, resolution, and frame stability; use officer review.
- **Third-party AI unavailable:** verify API key, account credit/quota, CORS/provider support, and network access.
- **Phone PWA install missing:** use HTTPS and a supported browser; PWA installation availability varies by platform.

## Repository migration note

The active `web/` application replaces the earlier FastAPI/React implementation. The earlier implementation may remain available in repository history; this README documents and commits the active browser/Firebase implementation.

For detailed application and Firebase instructions, also see [`web/README.md`](web/README.md).
