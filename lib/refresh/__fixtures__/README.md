# Refresh fixtures

Every page here is made up. No page saved from a provider site is in this repository, not even a
scrubbed one, and no value from kupraki's family data is (kupraki, 2026-12-17: never commit or push
personal information to git).

- `example/`, `hdfc/desktop`, `hdfc/mobile`, `pnb/desktop`, `pnb/mobile`: hand-written pages first made
  in BankrollTracker (commit 1d44ecd3e37e82608b78afbad3a3ae547d2c84e2, src/lib/refresh/__fixtures__).
- `<provider>/make-synthetic.py` (pnb, epfo, sbi, icici, canara, protean, kfintech, zerodha): writes that provider's pages
  from hand-written templates with made-up values, in the structure its reader uses (the tags, ids,
  classes, table layout and labels the adapter's selectors read). It reads no other file. Run it from
  its own folder after changing a template, then run the tests.
- `<provider>/synthetic/`: the sign-in, home, menu, logout and other pages a reader passes through.
  `kfintech/mobile` holds all of KFintech's: its sign-in, OTP and dashboard pages with made-up schemes and
  amounts, and the variants a refusal test needs. Its refused-sign-in, wrong-CAPTCHA, lock and wrong-OTP
  alert wordings were never seen and are made up.
  Where a scenario needs a page whose amounts and counts all read 0, the page says 0.
- `epfo/desktop`, `sbi/desktop`, `icici/desktop`, `canara/mobile`: the pages a read uses, with made-up
  accounts, owners (`TEST USER`), amounts and dates, and the variants a refusal test needs.
- `<provider>/expected.json`: what the adapter must classify and read on each page
  (`lib/refresh/testing/fixture-harness.ts`). `hdfc/pages.json` lists HDFC page addresses for the
  diagnostics path-word test.

Moving to PersonalFinance changed: `expected.json` names the provider by its registry id; the view
`fd_detail` is now `detail`; `accounts` and `fds` became `holdings.balances` and `holdings.deposits`
with amounts in whole paise and account refs as the last 4 digits (deposit refs follow
lib/refresh/holdings.ts).

## Real pages stay outside git

A capture kupraki makes of his own login stays in a folder outside every repository. Each provider has
a local test, `lib/refresh/__tests__/<provider>-capture.local.test.ts`, that reads it from
`<PROVIDER>_CAPTURE_DIR` (laid out as `real/<file>.html` and `real.json`) and is skipped when the
variable is unset, so CI and every other machine run none of it:

    HDFC_CAPTURE_DIR=~/repo/pf-fixtures-capture/hdfc npx vitest run lib/refresh/__tests__/hdfc-capture.local.test.ts

(and PNB_, EPFO_, SBI_, ICICI_, CANARA_ the same way; NPS_CAPTURE_DIR=~/repo/nps-capture for Protean,
KFINTECH_CAPTURE_DIR=~/repo/PersonalFinance-private/kfintech for KFintech's NPS site,
ZERODHA_CAPTURE_DIR=~/repo/zerodha-capture for Zerodha, GROWW_CAPTURE_DIR=~/repo/groww-capture for Groww).
`cdsl/` and `nsdl/` will hold only hand-written pages once their readers are built; their local tests read
`CDSL_CAPTURE_DIR` and `NSDL_CAPTURE_DIR`, and `depository-skeletons.test.ts` fails if a `real/` folder or
`real.json` shows up in them.
`zerodha/` holds hand-written pages only (`zerodha/make-synthetic.py`), and `zerodha-kinds.test.ts` fails if a
`real/` folder or `real.json` shows up there. The Zerodha local test
also refuses a client ID shape (two or three capital letters, then four to six digits) anywhere but `AA0000`.
`groww/` will hold only hand-written pages once its reader is built, and `groww-skeleton.test.ts` fails if a
`real/` folder or `real.json` shows up there. The Groww local test also refuses any email address but
`aaaa@aaaa.aaa`, because Groww logs in with an email or a phone.
`mfcentral/` holds hand-written pages only (`mfcentral/make-synthetic.py`), and `mfcentral-reader.test.ts` fails if a
`real/` folder or `real.json` shows up there. Its local test reads `MFCENTRAL_CAPTURE_DIR=~/repo/mfcentral-capture` and
also refuses any email address but `aaaa@aaaa.aaa`.
`tata-aia/` holds pages written by its `make-synthetic.py` (made-up policy numbers `C0000000..`, premiums and dates) in the
shape of kupraki's capture of 2026-12-19, its `expected.json`, and `policies.synthetic.json`. `absli/` holds only
`policies.synthetic.json`. Those files are made-up endowment policies run through each insurer's
word maps by `endowment-skeletons.test.ts`, which also fails if a `real/` folder or `real.json` shows up there. Their
local tests read `TATAAIA_CAPTURE_DIR=~/repo/tataaia-capture` and `ABSLI_CAPTURE_DIR=~/repo/absli-capture`, and also
refuse any email address but `aaaa@aaaa.aaa`.
`.gitignore` refuses `__fixtures__/*/real/`, `real.json` and `*-capture/` folders.

## Before every commit

Run `bash scripts/staged-check.sh` (add `--message <file>` to check the commit message too). It fails on a
staged real/ folder or real.json at any depth, a capture folder, a HAR or MHTML page save, an env file, an image
or other binary outside the app's icons (check it by hand), and on added lines that look like a PAN, IFSC, Aadhaar
or EPFO member id (made-up ids start `ZZ`), a run of 11 or more digits or a grouped account number, a mobile
number, an email that is not a placeholder, a named personal field (`custName`, `acctNo` and the like) with a
real-looking value, or a key. Write made-up account numbers starting `00` (`000099994321`) or masked
(`XXXXXXXX1234`); a line that must hold a real-looking made-up number (a redaction test) carries a `pf-made-up`
comment, and keys and private words are still checked on it. Set `PF_PRIVATE_WORDS_FILE` to a file kept outside
the repo, listing family names and real account numbers, to have exactly those caught too (in file names as
well). It prints file and check names, never the matching text. `__tests__/personal-data.test.ts` runs it over
every tracked file in CI, without the private words, which cannot be listed in a public repository.
