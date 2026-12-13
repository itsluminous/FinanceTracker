# Release notes

When a `v*` tag is pushed, the release workflow publishes a GitHub Release for it.
The release carries the signed APK (`personalfinance-<version>.apk`) and `SHA256SUMS`.

Its notes come from this folder, from the file named after the version without the leading `v`:

| Tag | Notes file |
|---|---|
| `v0.1.0` | `docs/release-notes/0.1.0.md` |
| `v1.2.3-rc.1` | `docs/release-notes/1.2.3-rc.1.md` |

- The file is read from the tagged commit, so commit it before you tag.
- It must be a regular file. A symlink fails the run.
- Write it in Markdown, in plain words, for the people who install the app.
- Without a file, or with a blank one, the release gets GitHub's generated notes.
- A release that already has notes keeps them. To change them, edit the release on GitHub.
