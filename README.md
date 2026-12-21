# Personal Finance Tracker

[![CI](https://github.com/itsluminous/FinanceTracker/actions/workflows/ci.yml/badge.svg)](https://github.com/itsluminous/FinanceTracker/actions/workflows/ci.yml)
[![Next.js](https://img.shields.io/badge/Next.js-16.1.1-black?logo=next.js)](https://nextjs.org/)
[![TypeScript](https://img.shields.io/badge/TypeScript-5.x-blue?logo=typescript)](https://www.typescriptlang.org/)
[![Supabase](https://img.shields.io/badge/Supabase-PostgreSQL-green?logo=supabase)](https://supabase.com/)

A web app for tracking a family's savings and investments. It is a static site: the browser talks straight to Supabase, and the database's row level security decides who sees what.

## Features

- 🔐 **Sign in and sign up** with email and password (Supabase Auth)
- 👪 **Families.** Create a family, or accept an invitation to one. An invitation does nothing until you tap Accept
- 🛡️ **Row level security.** Every read and write is checked in the database. There is no server code and no service key
- 🙈 **Balance privacy.** Balances are hidden by default. The eye button shows them for 15 minutes

The new home page, charts and entry screens are being rebuilt.

## Quick Start

### Prerequisites

- Node.js 20.x or higher
- npm or yarn
- Supabase account

### Installation

1. Clone the repository

2. Install dependencies:
   ```bash
   npm install
   ```

3. Set up environment variables:
   ```bash
   cp .env.local.example .env.local
   ```
   Edit `.env.local` and add your Supabase credentials:
   ```env
   NEXT_PUBLIC_SUPABASE_URL=your_supabase_url
   NEXT_PUBLIC_SUPABASE_ANON_KEY=your_supabase_anon_key
   ```

4. Set up the database:
   - Go to your Supabase project dashboard
   - Navigate to SQL Editor
   - For a new project, run `supabase/DB_Setup.sql`
   - For the existing project, run the files in `supabase/migrations/` in name order, then the matching `supabase/verify_*.sql`. Each migration has a `supabase/ROLLBACK_*.md` beside it
   - The last one, `..._drop_old_tables.sql`, deletes the old app's tables. Before it, take a backup and run the pre-check, as `supabase/ROLLBACK_20261221_drop_old_tables.md` says. After it, `supabase/verify_20261213_migrate_history.sql` no longer runs, because the old tables are gone

5. Run the development server:
   ```bash
   npm run dev
   ```

6. Open [http://localhost:3000](http://localhost:3000) in your browser

## Available Scripts

```bash
# Development
npm run dev          # Start development server
npm run dev:preview  # Run the app against made-up families, no Supabase needed. Open /dev/preview

# Testing
npm test             # Run all tests once
npm run test:watch   # Run tests in watch mode
npm run test:ui      # Run tests with UI

# Checks
npm run lint         # Run ESLint
npm run typecheck    # Run the TypeScript checker

# Building
npm run build        # Build the static site into out/
npm run build:android  # Build the site and copy it into the Android app
```

## Android app

The Android app carries the built site inside the APK. It never loads the app's code from the web.
On the phone it matches the status bar to the theme.
It also has the native parts for the app lock (fingerprint, face or screen lock, and no screenshots while the lock is on) and for opening website links in the app.
The screens that use them come with the app lock and links work.
While a refresh runs with the app on screen, the screen does not time out. The power button still turns it off.
The phone also does not lock itself during a refresh. If you put it down, tap Stop or press the power button. Turning the screen off locks the vault (unless Keep unlocked is on), so the app fills no more logins in that run.

You need Node.js 22, JDK 21 and the Android SDK (platform 36).

```bash
npm run build:android
cd android
./gradlew --no-daemon assembleDebug testDebugUnitTest lint
```

The debug APK is in `android/app/build/outputs/apk/debug/`.
CI uploads one from each run. A push to `main` or `develop` can sign in, a pull request build of this repository's code cannot. See [Test a CI build on your phone](docs/android-release.md#test-a-ci-build-on-your-phone).
Releases are built and signed on GitHub. See [docs/android-release.md](docs/android-release.md).

The instrumented tests need a phone or an emulator, and CI does not run them:

```bash
npm run build:android
cd android
./gradlew --no-daemon :app:connectedDebugAndroidTest
```

## Technology Stack

- **Frontend**: Next.js 16, React 19, TypeScript
- **Styling**: Tailwind CSS, Radix UI (shadcn/ui)
- **Backend**: Supabase (PostgreSQL, Auth, RLS)
- **Charts**: Recharts
- **Forms**: React Hook Form with Zod validation
- **Testing**: Vitest, React Testing Library, fast-check (property-based testing)
- **Hosting**: Vercel

## Testing

### Running Tests

```bash
# Run all tests once
npm test

# Run tests in watch mode
npm run test:watch

# Run tests with UI
npm run test:ui
```

### What the tests cover

- The data layer calls the right tables and RPCs, and saves only the caller's own values
- Where a person lands after sign-in
- No server route, service key or person picker comes back
- Static checks of the SQL schema and history migration

### Personal data

Nothing personal goes into git: no page saved from a bank or EPFO site, even scrubbed, and no name, account number, PRAN, PAN, contact detail or balance from a real family. Test pages are hand-written with made-up values. Run `bash scripts/staged-check.sh` before every commit; CI runs it over the whole tree (`__tests__/personal-data.test.ts`). See `lib/refresh/__fixtures__/README.md`.

## Deployment

### Vercel Deployment (Recommended)

#### Option 1: Via Vercel Dashboard

1. Push your code to GitHub, GitLab, or Bitbucket
2. Log in to [Vercel](https://vercel.com)
3. Click "Add New Project"
4. Import your repository
5. Configure environment variables:
   - `NEXT_PUBLIC_SUPABASE_URL`
   - `NEXT_PUBLIC_SUPABASE_ANON_KEY`
6. Click "Deploy"

#### Option 2: Via Vercel CLI

```bash
# Install Vercel CLI
npm i -g vercel

# Login to Vercel
vercel login

# Deploy to production
vercel --prod

# Set environment variables
vercel env add NEXT_PUBLIC_SUPABASE_URL
vercel env add NEXT_PUBLIC_SUPABASE_ANON_KEY
```

### Pre-Deployment Checklist

Before deploying, ensure:

```bash
# All tests pass
npm test

# Linting passes
npm run lint

# Build succeeds
npm run build
```

### Post-Deployment Verification

After deployment, verify:

1. Sign up and sign in work
2. A new account with an invitation lands on Your invitations, and Accept joins the family
3. A new account with no invitation lands on Start your family
4. A member lands on the home page and sees the family's members
5. The site works on a phone and a desktop, in light and dark

## CI/CD

GitHub Actions (`.github/workflows/ci.yml`) runs on pushes and pull requests to `main` and `develop`. It runs lint, typecheck, tests and the static build, then checks that `out/index.html` exists and that the build holds no dev preview. It also builds the Android app and uploads its debug APK. Every action is pinned to a commit. Pull request builds use placeholder Supabase values. Push builds of `main` and `develop` read the real public values from the environment `ci-android-apk`, which no other branch can read.

## Project Structure

```
personal-finance-tracker/
├── app/                    # Pages: sign in, invitations, create a family, home
│   └── dev/                # Dev-only preview pages (page.dev.tsx), never built
├── components/            # React components
│   └── ui/               # Reusable UI components
├── android/               # The Android app (Capacitor)
├── lib/
│   ├── db/               # Data layer over supabase-js (families, members, invitations, values)
│   ├── native/           # Calls into the Android app (lock prompt, theme, Back)
│   └── dev-preview/      # Fake Supabase with made-up families, for npm run dev:preview
├── locales/en/            # Every string the app shows
├── __tests__/            # Test files
├── supabase/              # New schema, migrations, rollback notes and verify scripts
└── .github/workflows/    # CI
```

## Key Features

### Families
- Anyone can sign up
- After sign-in you see your invitations first, if you have any. Otherwise you create a family, or go home if you have one
- The person who creates a family is its first admin
- One family per person for now
- History from the old app sits in placeholder members. An admin invites the right email for each one

### Balance Privacy
- All monetary values are **hidden by default** on page load, shown as `₹ ••••••`
- Eye toggle in the top bar reveals balances — icon-only on mobile, icon + "Show balances" on desktop
- Masking covers every balance on the page: portfolio total, chart tooltips (tap/hover), chart axis ticks, summary values, analytics tables, and entry form totals
- Visibility automatically expires after **15 minutes** (auth session is unaffected)
- Visibility survives page reloads within the 15-minute window (sessionStorage)
- On phones, revealing balances triggers the device screen-lock check (biometric, with PIN/pattern fallback) via WebAuthn — best-effort: skipped if the device/browser can't perform it, but a cancelled/failed check keeps balances hidden
- Requires HTTPS for the screen-lock check (works on Vercel; skipped on plain-HTTP localhost)

### Responsive Design
- Mobile-first approach (< 640px)
- Tablet optimization (640px - 1024px)
- Desktop optimization (> 1024px)
- Smooth transitions and animations
- Touch-friendly interfaces

## Troubleshooting

### Build Issues

If the build fails:
1. Ensure all environment variables are set correctly
2. Check that Node.js version is 20.x or higher
3. Clear `.next` folder and rebuild: `rm -rf .next && npm run build`

### Database Issues

If database operations fail:
1. Check the Supabase address and key in `.env.local`
2. Check that `supabase/DB_Setup.sql` (new project) or the files in `supabase/migrations/` (existing project) have been run, and that the `supabase/verify_*.sql` results all pass
3. Check that row level security is on in the Supabase dashboard
4. Keep "Confirm email" and "Secure email change" on in Supabase Auth. Invitations rely on them

### Test Failures

If tests fail:
1. Ensure all dependencies are installed: `npm install`
2. Check that test environment is properly configured
3. Run tests individually to isolate issues: `npm test -- <test-file>`