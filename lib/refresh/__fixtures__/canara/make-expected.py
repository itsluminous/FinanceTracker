"""Writes expected.json: what the adapter must classify and read on each of the hand-written pages.

It reads no page: it only names them, so a page and its entry are written in one place each. Run
after make-synthetic.py, from this folder: python3 make-expected.py
"""
import json

O = 'https://online.canarabank.bank.in'
# What extractHoldings gives when a list is refused: one holding the engine cannot value, so the
# step fails as layout_changed instead of part of a list being saved. (JSON writes its NaN as null.)
BAD_B = [{'ref': '0000', 'kind': 'account', 'label': 'Account', 'valuePaise': None}]
BAD_D = [{'ref': 'fd-0000', 'kind': 'fixed_deposit', 'label': 'Fixed deposit', 'valuePaise': None, 'maturityDate': ''}]
B = [
    {'ref': '4321', 'kind': 'savings', 'label': 'Savings', 'valuePaise': 21050025},
    {'ref': '8765', 'kind': 'savings', 'label': 'Savings', 'valuePaise': 150000},
]
D = [
    {'ref': 'fd-1111', 'kind': 'fixed_deposit', 'label': 'Fixed deposit', 'valuePaise': 10000000, 'maturityDate': '2027-03-31'},
    {'ref': 'fd-2222', 'kind': 'fixed_deposit', 'label': 'Fixed deposit', 'valuePaise': 5000000, 'maturityDate': '2028-06-15'},
]


def f(file, query, view, holdings=None):
    out = {'file': file, 'url': O + '/' + query, 'view': view, 'layout': 'mobile', 'title': 'Canara Bank - Netbanking Login'}
    if holdings is not None:
        out['holdings'] = holdings
    return out


fixtures = [
    # The pages of one visit, in the state Canara's own were captured in: every amount and count on
    # them reads 0, so a read of them is refused.
    f('synthetic/login.html', '?module=login', 'login'),
    f('synthetic/after-back.html', '?module=login', 'login'),
    f('synthetic/login-otp.html', '?module=login&page=login-otp', 'otp'),
    f('synthetic/mobile-landing.html', '?module=customer', 'home', {'balances': BAD_B, 'deposits': BAD_D}),
    f('synthetic/landing-app-qr.html', '?module=customer&fx=wide', 'home', {'balances': BAD_B}),
    f('synthetic/mobile-phone-menu-open-landing.html', '?module=customer&fx=menu', 'home'),
    f('synthetic/mobile-phone-menu-open.html', '?module=customer&page=X&fx=menu', 'unknown'),
    f('synthetic/mobile-account-summary.html', '?module=customer&page=X', 'accounts', {'balances': BAD_B, 'deposits': BAD_D}),
    f('synthetic/mobile-account-summary-term-deposits.html', '?module=customer&page=X&fx=td', 'accounts', {'deposits': BAD_D, 'balances': BAD_B}),
    f('synthetic/account-summary.html', '?module=customer&page=X&fx=wide', 'unknown'),
    f('synthetic/mobile-logged-out.html', '?module=customer&page=X&fx=out', 'home'),
    # The same phone pages with made-up rows.
    f('mobile/accounts.html', '?module=customer&page=X&fx=s-accounts', 'accounts', {'balances': B, 'deposits': BAD_D}),
    f('mobile/accounts-overdrawn.html', '?module=customer&page=X&fx=s-overdrawn', 'accounts', {'balances': [B[0], {**B[1], 'valuePaise': -150000}]}),
    f('mobile/deposits.html', '?module=customer&page=X&fx=s-deposits', 'accounts', {'deposits': D, 'balances': BAD_B}),
    f('mobile/deposits-none.html', '?module=customer&page=X&fx=s-none', 'accounts', {'deposits': []}),
    f('mobile/landing-app-qr.html', '?module=customer&fx=s-qr', 'home', {'balances': BAD_B}),
    f('mobile/landing-other-notice.html', '?module=customer&fx=s-other', 'home'),
    f('mobile/landing-two-notices.html', '?module=customer&fx=s-two', 'home'),
    f('mobile/landing-password.html', '?module=customer&fx=s-password', 'security_prompt'),
    # The lean pages every engine run serves: each must read as the page it stands for does.
    f('mobile/login.html', '?module=login&fx=lean', 'login'),
    f('mobile/home.html', '?module=customer&fx=lean', 'home', {'balances': BAD_B, 'deposits': BAD_D}),
    f('mobile/menu.html', '?module=customer&fx=lean-menu', 'home'),
    f('mobile/logged-out.html', '?module=customer&page=X&fx=lean-out', 'home'),
]
for n in ['mismatch', 'count', 'counts-differ', 'unknown-type', 'title-differs', 'bad-number', 'bad-amount', 'duplicate', 'empty', 'stale']:
    fixtures.append(f(f'mobile/accounts-{n}.html', f'?module=customer&page=X&fx=s-{n}', 'accounts', {'balances': BAD_B}))
for n in ['mismatch', 'count', 'bad-date', 'no-suffix', 'negative', 'duplicate', 'stale']:
    fixtures.append(f(f'mobile/deposits-{n}.html', f'?module=customer&page=X&fx=s-d-{n}', 'accounts', {'deposits': BAD_D}))

with open('expected.json', 'w', encoding='utf-8') as fh:
    json.dump({
        'provider': 'canara',
        '_synthetic': "Every page here is HAND-WRITTEN by make-synthetic.py: Canara's markup in the shape the reader needs, with a made-up "
                      "owner, accounts, deposits, amounts, counts and dates. No real page and no value from one is in this folder. "
                      "synthetic/ holds the pages of one visit, where every amount and count reads 0 so a read of them is refused; "
                      "mobile/ holds the same pages with made-up rows, and one page per rule the reader enforces.",
        '_real': 'Canara\'s own pages stay outside the repo and are checked only on kupraki\'s machine, by '
                 '__tests__/canara-capture.local.test.ts with CANARA_CAPTURE_DIR set.',
        'fixtures': fixtures,
    }, fh, indent=2, ensure_ascii=False)
    fh.write('\n')
print(len(fixtures))
