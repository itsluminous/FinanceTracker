# Android release

The release workflow (`.github/workflows/release.yml`) builds a signed APK.
It runs on a pushed `v*` tag, or from **Actions > Release > Run workflow** on `main`.
A tag run also publishes the APK on the GitHub Release for that tag.
A release fails until the six secrets below exist. It never ships an unsigned APK.

CI (`ci.yml`) uploads a debug APK from every run. A push to `main` or `develop` builds it with the real Supabase values,
read from the environment `ci-android-apk`. A pull request builds it with placeholders, so it cannot sign in.
See [Test a CI build on your phone](#test-a-ci-build-on-your-phone).

## Environment to create

The release job runs in a GitHub environment named `android-release`.
This keeps the signing key away from other branches.

1. Open **Settings > Environments > New environment** and name it `android-release`.
2. Under **Deployment branches and tags**, choose **Selected branches and tags**.
   Add the branch `main` and the tag pattern `v*`.
3. Add yourself as a required reviewer. Each release then waits for your approval before it can read the key.
4. A `v*` tag on any commit matches the tag rule. So also limit who may create `v*` tags with a tag ruleset
   (**Settings > Rules > Rulesets > New tag ruleset**, target `v*`, restrict creations).

## Secrets to create

Create them as secrets of the `android-release` environment. Names must match exactly.

| Secret | Value |
|---|---|
| `SIGNING_KEYSTORE_BASE64` | The keystore file, base64 on one line |
| `SIGNING_KEYSTORE_PASSWORD` | The keystore password |
| `SIGNING_KEY_ALIAS` | The alias of the signing key in the keystore |
| `SIGNING_KEY_PASSWORD` | The key password. For a PKCS12 keystore it is the keystore password |
| `NEXT_PUBLIC_SUPABASE_URL` | The Supabase project URL, as in the Vercel settings |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | The Supabase anon key, as in the Vercel settings |

The two Supabase values are public. They already ship in the website.
The workflow checks the key is the anon key and refuses a service_role or secret key.

Each `gh secret set` without a pipe asks for the value, so no value lands in a file or your shell history:

```bash
base64 -i ~/keys/personalfinance.keystore | tr -d '\n' \
  | gh secret set SIGNING_KEYSTORE_BASE64 --env android-release --repo itsluminous/FinanceTracker
gh secret set SIGNING_KEYSTORE_PASSWORD --env android-release --repo itsluminous/FinanceTracker
gh secret set SIGNING_KEY_ALIAS --env android-release --repo itsluminous/FinanceTracker
gh secret set SIGNING_KEY_PASSWORD --env android-release --repo itsluminous/FinanceTracker
gh secret set NEXT_PUBLIC_SUPABASE_URL --env android-release --repo itsluminous/FinanceTracker
gh secret set NEXT_PUBLIC_SUPABASE_ANON_KEY --env android-release --repo itsluminous/FinanceTracker
```

On Linux, use `base64 -w0 FILE` in place of `base64 -i FILE | tr -d '\n'`.

## Making the signing key

Make it once, outside the repository, and keep it:

```bash
mkdir -p ~/keys && chmod 700 ~/keys
keytool -genkeypair -keystore ~/keys/personalfinance.keystore -storetype PKCS12 \
  -alias personalfinance -keyalg RSA -keysize 4096 -validity 10000 \
  -dname "CN=Personal Finance"
```

Back up the keystore and its password.
Android installs an update only when it is signed with the same key.
Losing the key means uninstalling the app before a build with a new key installs.
Never commit a keystore. The repository ignores `*.jks`, `*.keystore`, `*.p12` and `*.b64` files, but keep the keystore outside it.

## App Links and the signing key

Links to https://the-finance-tracker-app.vercel.app open the app only when the site serves
`/.well-known/assetlinks.json` with the release key's SHA-256 fingerprint.
The host is set in `android/app/src/main/AndroidManifest.xml` and in `AppLink.HOST`. A JVM test checks they match.
The file to serve is prepared in `docs/android/assetlinks.template.json`. Its fingerprint is a placeholder.

To turn App Links on:

1. Build the first signed release.
2. Read the fingerprint from the keystore:
   `keytool -list -v -keystore ~/keys/personalfinance.keystore -alias personalfinance`
   Take the `SHA256:` line. It must look like `14:6D:E9:...`, upper case pairs with colons.
   (apksigner prints the same value in lower case with no colons. Android does not accept that form.)
3. Copy the template to `public/.well-known/assetlinks.json` and put the fingerprint in place of `REPLACE_WITH_RELEASE_CERT_SHA256`.
4. Deploy the website on Vercel. Check that https://the-finance-tracker-app.vercel.app/.well-known/assetlinks.json shows the file.
5. Install the APK. Android checks the file when the app is installed.

A release signed with another key still installs, but Android stops opening links in it.
Debug builds use another key. On a debug build, links open the app only after the site is allowed under
"Open by default" in the app's Android settings.

## Cutting a release

- **Tag.** Commit `docs/release-notes/1.2.3.md` first if you want hand-written notes.
  Then run `git tag v1.2.3 && git push origin v1.2.3`. The versionName becomes `1.2.3`.
- **Manual.** Actions > Release > Run workflow on `main`, with an optional version name.
  Without one it is `0.0.0-dev.<run number>`. A manual run only uploads a workflow artifact. It never publishes a release.

The versionCode is the workflow run number, so each new run gets a higher one.
A re-run keeps its number. Renaming `release.yml` restarts the count at 1, which would stop updates installing.

## Release page

A tag run has a second job, `publish-release`. It holds no signing secrets and is the only job that can write to the repository.
It runs `.github/scripts/publish-release.sh`, which:

- checks the tag matches the built version and still points at the built commit
- checks `SHA256SUMS` lists only the APK and matches it
- creates the release as a draft, with notes from `docs/release-notes/<version>.md` or GitHub's generated notes
- uploads `personalfinance-<version>.apk` and `SHA256SUMS`, then publishes the draft
- keeps the notes of a release that already has some

`bash .github/scripts/test-publish-release.sh` tests the script with a fake `gh`.

## Test a CI build on your phone

The latest push to `main` or `develop` uploads a debug APK that can sign in, once the whole CI run passes.
A pull request uploads one that cannot: it opens on "We cannot reach the database".
Both are kept for 14 days. A manual Release run on `main` (see [Cutting a release](#cutting-a-release))
is still the test of the signed build itself.

### Setting up the sign-in values

The push build reads `NEXT_PUBLIC_SUPABASE_URL` and `NEXT_PUBLIC_SUPABASE_ANON_KEY` from the environment `ci-android-apk`.
Set it up in this order, so no other branch can read the values:

1. Remove any repository-level copy. Run `gh secret list --repo itsluminous/FinanceTracker`.
   If either name is listed, run `gh secret delete <name> --repo itsluminous/FinanceTracker`.
   A repository secret reaches every branch, and an older version of the README asked for one.
   Until it is gone, the web job fails on purpose.
2. Open **Settings > Environments** and create `ci-android-apk`, or open it if a CI run already created it.
3. Under **Deployment branches and tags**, choose **Selected branches and tags** and add the branch `main`.
   Add `develop` too once that branch exists.
   Only jobs on those branches then get its secrets.
   A pull request, a fork or any other branch gets nothing, even with an edited `ci.yml`.
4. Limit who can push to those branches with a branch ruleset
   (**Settings > Rules > Rulesets > New branch ruleset**, target `main` and `develop`, restrict creations and updates).
   Add **Repository admin** to the bypass list, so your own pushes still go through, and set **Enforcement status** to **Active**.
   Anyone who can push to them can read the values.
5. Only then add the two secrets to the environment, with the same values as in the Vercel settings:

```bash
gh secret set NEXT_PUBLIC_SUPABASE_URL --env ci-android-apk --repo itsluminous/FinanceTracker
gh secret set NEXT_PUBLIC_SUPABASE_ANON_KEY --env ci-android-apk --repo itsluminous/FinanceTracker
```

The job reads the environment's branch rule before it uses the secrets.
If the rule admits anything but `main` and `develop`, the job fails and uses nothing.
The anon key is public by design: the website already ships it, and row level security guards the data.
The job checks it is the anon key and refuses a service_role or secret key.
It also checks that the APK holds no other Supabase key in plain form.
Until both secrets exist, the push build uses the placeholders, its file name ends in `-nosignin`, and the run shows a warning.

Anyone signed in to GitHub can download a push build. It holds the same two values as the website.
The values are public, so a pull request can also build an app that signs in.
If a pull request build shows a sign-in page, do not sign in.

### Installing a build

1. Sign in to GitHub, open the repository and go to **Actions > CI**.
2. Open the run for the commit or pull request you want to try.
3. On the run's **Summary** page, under **Artifacts**, download the APK.
   A push build is `personalfinance-debug-<commit>.apk`, with the first 7 characters of the commit.
   A pull request build is `personalfinance-debug-pr<number>-<commit>.apk`, after the branch's latest commit.
   It is that commit merged into the target branch, as GitHub tests a pull request.
4. Install it in one of three ways. Do steps 1 to 3 in the phone's browser and open the download.
   Or copy the file to the phone and open it in the Files app.
   Or connect the phone with USB debugging on and run `adb install <file>.apk`.
   The first two ask once to allow installs from that app.
   On the phone, **Settings > Apps > Personal Finance** shows the version `0.0.0-ci.<commit>`
   (`0.0.0-ci.pr<number>.<commit>` for a pull request).

Install builds only from commits you trust. A pull request from a fork gets a build too, made from the fork's code.
Its run shows the branch as `<fork owner>:<branch>`. To stop such runs until you approve them, set
**Settings > Actions > General > Approval for running fork pull request workflows from contributors** to **Require approval for all external contributors**.

### How it differs from a release

- A push build signs in to the real database, so it shows real data. A pull request build cannot sign in.
  The app lock, the screenshot block and the balance eye use the same code as a release.
- Its version is `0.0.0-ci...` with version code 1. A release takes its tag and the run number.
- It is signed with the Android debug key of the CI machine. Each run gets a fresh machine, so expect a new key every time.
  It uses the same app id as a release. Android installs it only after you uninstall the release app or an earlier CI build,
  and a release installs over it only after you uninstall it. Uninstalling deletes the app's data on the phone.
- It is debuggable. Over USB, Chrome's `chrome://inspect` can read the app's pages, and `adb` can read its files.
  With USB debugging on, a computer you have accepted on the phone can read the app's pages and files,
  the saved sign-in included, and the app lock does not stop it.
  Use a test account, or sign out and uninstall when you are done.
- Links to the website do not open it on their own.
  Allow the site under "Open by default" in the app's Android settings, as for any debug build.

The app's name and code shrinking (off in both) are the same as in a release.

## Checking a download

```bash
shasum -a 256 -c SHA256SUMS
$ANDROID_HOME/build-tools/<version>/apksigner verify --print-certs personalfinance-<version>.apk
```

## Local builds

With no signing variables, `./gradlew --no-daemon assembleRelease` (in `android/`) builds an unsigned
`app-release-unsigned.apk`. To sign locally, set all four signing variables. Setting only some fails.

```bash
export ANDROID_SIGNING_STORE_FILE=~/keys/personalfinance.keystore ANDROID_SIGNING_KEY_ALIAS=personalfinance
read -rs ANDROID_SIGNING_STORE_PASSWORD; export ANDROID_SIGNING_STORE_PASSWORD
export ANDROID_SIGNING_KEY_PASSWORD="$ANDROID_SIGNING_STORE_PASSWORD"
./gradlew --no-daemon assembleRelease
```

`ANDROID_VERSION_NAME` and `ANDROID_VERSION_CODE` default to `1.0` and `1`.

## App icon

The launcher icon is the website's icon: the emoji and tile colour in `lib/app-icon.ts`, which
`app/icon.tsx` (favicon) and `app/apple-icon.tsx` (home screen icon) also draw. `app/icon.svg` holds
the same emoji as text, so change it too. After changing the icon, regenerate the Android files and
commit them with the change:

```bash
npm ci
node scripts/make-android-icons.mjs          # needs Node 22.18 or newer and network access
node scripts/make-android-icons.mjs --check  # renders again and fails if a committed file differs
```

Node may print a `MODULE_TYPELESS_PACKAGE_JSON` warning about `lib/app-icon.ts`. It is harmless:
do not add `"type": "module"` to `package.json`. If the Twemoji image cannot be fetched (offline, or the
CDN answers with an error), the script stops with "Could not render the icons" and exit code 2, and
writes nothing. `--check` exits 1 when a committed file is out of date.

The script renders with next/og, as the website build does, so the emoji is the same Twemoji image.
It writes `ic_launcher.png` and `ic_launcher_round.png` (48 dp for Android 7: the home screen icon as
a 44 dp rounded square and a 44 dp circle), the adaptive `ic_launcher_foreground.png` (108 dp, the
emoji inside the 66 dp safe zone so circle and squircle masks keep it whole), the background colour
`values/ic_launcher_background.xml`, and `scripts/android-icons.stamp.json`.
`__tests__/android-icons.test.ts` fails until the files match `lib/app-icon.ts` and the script.
There is no Android 13 themed (monochrome) icon: the website icon is a full-colour emoji with no
one-colour form. With themed icons on, Android 13 to 15 show the colour icon; a later Android may
tint it itself.
