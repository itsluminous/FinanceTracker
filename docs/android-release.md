# Android release

The release workflow (`.github/workflows/release.yml`) builds a signed APK.
It runs on a pushed `v*` tag, or from **Actions > Release > Run workflow** on `main`.
A tag run also publishes the APK on the GitHub Release for that tag.
A release fails until the six secrets below exist. It never ships an unsigned APK.

CI (`ci.yml`) needs no secrets. It builds an unsigned release APK with placeholder Supabase values.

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
