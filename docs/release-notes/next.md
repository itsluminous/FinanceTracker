# Next release

Rename this file to the version you tag, for example `0.2.0.md`, before you push the tag.

## Fully automatic for more providers

- "Fully automatic" is now offered for SBI, Canara, EPFO, NPS (Protean), Zerodha, Tata AIA and Groww, as it is for HDFC and PNB.
- The app types the saved login and taps each sign-in button itself. It stops only for a CAPTCHA or an OTP, and asks for it in the Refresh window. Type it there and tap Submit, and the app goes on.
- ICICI and MF Central stay at "Fill my login, I tap Login". Their sign-in has a picture puzzle and a security question that the app cannot answer.
- If the site answers the login with a page the app does not know, the login stops there. The app taps nothing more, and the next refresh skips that login until it is checked.
- A login saved before keeps its choice. To change it, tap Change next to "Logs in:" on the login's card.

## New saved fields

- Groww now saves the email, the login password and the PIN. The app types the PIN on Groww's own keypad.
- A Groww login saved before has no login password yet. Its card says so. Until it is added in Settings, the refresh stops at Groww's password step and skips the login next time.
- Tata AIA now saves the date of birth, and the app types it with the login.
