# Next release

Rename this file to the version you tag, for example `0.2.0.md`, before you push the tag.

## Refresh

- KFintech: the app now reads your NPS holdings from KFintech's NPS site, in all three login choices. In Fully automatic you type the CAPTCHA and the OTP in the Refresh window, and the app does the rest. In Fully automatic, a wrong CAPTCHA ends that login, and the app does not try it again until you tap "I checked. Try this login again". KFintech's mutual fund site is not read. Add those funds by hand, or through MF Central.
- A sign-in page that a site draws late (SBI, Canara, Tata AIA) is waited on for up to 20 seconds before the app types anything.
- Groww: the app taps "Use other email ID" itself, and goes on to the password step at once.
- A CAPTCHA of 2 letters (NPS, Protean) is taken.
- If a site changes its CAPTCHA picture while you answer, the app types nothing and asks the new one.
- A login that needs a field not saved yet says so, and names Settings, Accounts.
- A failed login now skips the next refresh only when the site may have counted it as a login try: the site turned it down, its OTP step failed, the site showed its security prompt, or the login stopped after your login details may have been sent. A page that did not load, a field that is not saved, or a CAPTCHA skipped before anything was typed no longer needs "I checked. Try this login again".
- ICICI can now log in fully automatically. The app types your user ID and password and taps Login. If ICICI shows a picture puzzle, the Refresh window asks you to solve it on the page, and the app carries on once ICICI moves past it. ICICI asked no OTP when this was checked, so if it ever shows a page the app does not know after Login, that login stops and is skipped until you say to try it again. ICICI logins you already saved keep the way they log in; pick Fully automatic in Settings, Accounts to use it.

## Settings

- Settings, Accounts no longer lists the accounts each login reads or their internal ids. A card shows the login, whether its details are saved, how it logs in, and Edit and Delete.

## Before you install

This release needs no database change.
