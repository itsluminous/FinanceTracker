# Findings: login modes for every provider with a reader

## Outcome

Eight more providers now offer "Fill my login, I tap Login" in the Add dialog and under "Logs in:" with Change. The screens are unchanged. New logins start at filling, and existing logins keep their mode. **Status: on GitHub main.** kupraki said "Push to main now"; pf-login-modes-all was merged with origin/main (bf9d9d2, no conflicts) and pushed as f37e8f4, a fast-forward with no force and no PR. Any failed login is also skipped until kupraki clears it.

| Provider | Highest mode | Why not higher |
|---|---|---|
| HDFC, PNB | Fully automatic | Unchanged |
| EPFO | Fill | OTP is six separate boxes; refusal page not captured |
| SBI | Fill | Same as EPFO |
| ICICI | Fill | Invisible reCAPTCHA can raise a picture puzzle |
| MF Central | Fill | reCAPTCHA, then a security question |
| Protean CRA | Fill | A terms checkbox the engine cannot tick |
| Canara, Zerodha | Fill | No captured wrong-password page |
| Tata AIA | Fill, username only | Date of birth is not in the vault |
| Groww | Typing | The vault's password field holds the PIN; the login password is not saved |

## Cause

Before this change only HDFC and PNB offered a mode above typing. For the other providers, the engine's filling mode drove every page after the fill itself. That ends the login as layout_changed on a six-box OTP (EPFO, SBI) or a reCAPTCHA (ICICI, MF Central). The new adapter flag `handsOverAfterFill` makes the engine fill once, tap nothing, and wait for the person to finish on the page. The Groww adapter mapped the saved PIN onto Groww's login password; that mapping is removed.

## Confidence and falsifier

HIGH for the fill on all eight.

- LIVE: on HEAD, each adapter's `loginForm`, run on kupraki's real sign-in page, names exactly the saved fields. Each selector matches one element, and each password box is `type=password`. The pages were read locally, one provider per call. Nothing from them is in git, fixtures, logs or evidence.
- LIVE: dev-preview runs on made-up vault entries and stand-in pages filled EPFO and Zerodha, tapped nothing, and finished once the person did the rest. HDFC still finishes in Fully automatic.
- LIVE: every ci.yml step that runs locally exits 0 on the pushed merge f37e8f4, with 2654 tests passing; `out/index.html` and check-export pass. Each fix was red on the code before it. The secrets check and the push-only APK job run on GitHub.
- INFERRED: the Android WebView does the same. It was not driven, and the fake host stands in for it.

The falsifier: a real sign-in page where a selector matches no element or two, or where the password box is not `type=password`. In that case the engine types nothing and the person types the login.

## Recommendation

Watch the GitHub CI run on f37e8f4. Revisit Fully automatic per provider only once that provider's wrong-password and wrong-CAPTCHA pages are captured.

## Decisions to evaluate

- The hand-over flag. Fully automatic on these providers runs as filling and never taps Login.
- Tata AIA fills the username only. Groww stays at typing.
- No migration. The fill-by-default test now pins the shipped list (HDFC, PNB).
- The engine types a field only into exactly one match, and the password only into a password box, while the address is the sign-in page. It checks this on the page it reads and again on the page it types on. MF Central fills only on /investor/signin.
- A page with no form yet is waited for, as on MF Central's intro. A form that fails the checks above is given up after three tries.
- A quick login within one poll of the fill still fails as a session left open (fails closed).

Details: DECISIONS.md, "Decisions: login modes for every provider with a reader".

## Open questions

- Answered by kupraki on 21 Dec 2026: existing logins of the eight keep their mode ("Keep existing logins as they are"). No migration.
- Fully automatic for any of the eight, once its refusal pages are captured?
- Answered by kupraki on 21 Dec 2026: any failed login, of any provider, is now skipped until kupraki taps "I checked. Try this login again" (6b22ee8, 877bd21). A cancelled run, a locked vault and a provider with no reader do not count. Superseded on 26 Dec 2026: only a login the site may have counted is skipped (DECISIONS.md, `login_unconfirmed`).

## Evidence

- Provider table and inventory: local notes only. The real-page runs are in local logs.
- `zerodha-after-fill.png`, `zerodha-after-finished.png`, `epfo-after-fill.png`, `epfo-after-finished.png`, `login-handover-zerodha-epfo.mp4` (39 s, H.264).
- `settings-accounts-after.png`, `settings-change-epfo-after.png`, `settings-change-sheet-epfo-after.png`, `settings-change-sheet-hdfc-after.png`.
- `hdfc-fill-default.png`, `hdfc-auto-finished.png`, `hdfc-auto-unchanged.png`.
- `login-modes-before-after.txt`: offered and default modes per provider, before and after.
- `ci-results.txt`. `code-review.md`: Series L, 3 rounds, clean on L3; Series F, 2 rounds, clean on F2.

## Residuals

- The Android WebView was not driven. The native fill takes the first match of a selector, so the one-match check runs one read earlier than the typing.
- The EPFO stand-in page has no OTP step, so its video ends at the home page.
- No "before" screenshot of the Add dialog was captured. The before state is the registry diff in `login-modes-before-after.txt`.
- The local EPFO and ICICI capture tests fail with ENOENT here (a capture file is missing). CI skips them.
- `verify_20261224_logins_fill_by_default.sql` holds only right after that migration. Once an EPFO or other login is saved at filling, its "no other provider" row reads false. The migration files were not edited.
- The failed-login block lives in the run history (the last 7 days). A login with no refresh at all for 7 days is tried again. A clear made on one device holds there; another device still skips the login until it is cleared there too or a login is done.
- Dev-preview page nits: contrast, landmarks and no status role. These match the sibling dev pages. Pre-existing: no warning near the end of the 5 minutes.
