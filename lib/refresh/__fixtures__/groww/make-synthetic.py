#!/usr/bin/env python3
"""Writes Groww's SYNTHETIC pages and expected.json.

Every page here is hand-written in the shape Groww's phone site served on 2026-12-18 to the Android
WebView's user agent (kupraki's capture, which stays outside the repository): the tags, ids,
classes and labels the reader's selectors read, with made-up company and fund names (all start
with ZZ), quantities and amounts. It reads no other file. Run it from this folder, then run the
tests:

    python3 make-synthetic.py
"""
import json
import os

G = 'https://groww.in'
EXPLORE = f'{G}/stocks/user/explore'
STOCKS = f'{G}/stocks/user/investments'
FUNDS = f'{G}/mutual-funds/user/dashboard'
TITLE_LANDING = 'Groww - Online Demat, Trading and Direct Mutual Fund Investment in India'
TITLE_LOGIN = 'Log in to your account'
TITLE_EXPLORE = 'Invest in Stocks: Explore LIVE NSE/BSE on Groww'
TITLE_FUNDS = 'Mutual Funds Dashboard - Groww'

# Made-up stock rows: (name as Groww shows it, shares, current value, invested). The total is the
# sum in whole rupees, as Groww shows it.
STOCK_ROWS = [
    ('ZZ Testco', '10', '1,234.50', '1,000.00'),
    ('ZZ Sample Industries', '3', '7,500.30', '6,000.00'),
    ('ZZ Gold ETF', '100', '6,012.00', '5,500.00'),
    ('ZZ Silver ETF', '40', '3,601.20', '3,000.00'),
    ('ZZ ETF Nifty 50 BeES', '50', '12,527.50', '12,000.00'),
]
STOCK_TOTAL = '30,876'
STOCK_KINDS = ['demat_share', 'demat_share', 'gold_etf', 'silver_etf', 'fund_equity']

# Made-up funds: (name, current value, invested, pill). Values are whole rupees, as Groww shows them.
FUND_ROWS = [
    ('ZZ Sample Flexi Cap Fund Direct Growth', '50,210', '45,000', 'SIP'),
    ('ZZ Test Arbitrage Fund Direct Growth', '20,105', '20,000', ''),
    ('ZZ Demo Nifty 50 Index Fund Direct Growth', '1,02,340', '90,000', 'SIP'),
    ('ZZ Sample Gold Fund Direct Growth', '8,450', '8,000', ''),
    ('ZZ Example ELSS Tax Saver Fund Direct Growth', '15,600', '12,000', ''),
]
FUND_TOTAL = '1,96,705'
FUND_KINDS = ['fund_equity', 'fund_debt', 'fund_equity', 'fund_gold', 'fund_equity']

LABEL = {'demat_share': 'Share', 'gold_etf': 'Gold ETF', 'silver_etf': 'Silver ETF', 'fund_equity': 'Equity fund',
         'fund_debt': 'Debt fund', 'fund_gold': 'Gold fund'}
UNREADABLE = [{'ref': 'unreadable', 'kind': 'demat_share', 'label': 'Share', 'valuePaise': None}]


def imul(a, b):
    return (a * b) & 0xFFFFFFFF


def name_ref(section, name):
    """The adapter's nameRef, in Python: the same 53-bit hash of the folded name."""
    import unicodedata
    s = ' '.join(unicodedata.normalize('NFKC', name).split()).upper()
    h1 = (0xDEADBEEF ^ 0x9E3779B9) & 0xFFFFFFFF
    h2 = 0x41C6CE57
    for ch in s:
        c = ord(ch)
        h1 = imul(h1 ^ c, 2654435761)
        h2 = imul(h2 ^ c, 1597334677)
    h1 = imul(h1 ^ (h1 >> 16), 2246822507) ^ imul(h2 ^ (h2 >> 13), 3266489909)
    h2 = imul(h2 ^ (h2 >> 16), 2246822507) ^ imul(h1 ^ (h1 >> 13), 3266489909)
    n = 4294967296 * (2097151 & h2) + (h1 & 0xFFFFFFFF)
    return f"{'s' if section == 'stocks' else 'f'}-{n:014x}"


def paise(amount):
    whole, _, frac = amount.replace(',', '').partition('.')
    return int(whole) * 100 + int((frac + '00')[:2])


def stock_holdings(rows=STOCK_ROWS, kinds=STOCK_KINDS):
    return [{'ref': name_ref('stocks', r[0]), 'kind': k, 'label': LABEL[k], 'valuePaise': paise(r[2]), 'units': int(r[1])}
            for r, k in zip(rows, kinds)]


def fund_holdings(rows=FUND_ROWS, kinds=FUND_KINDS):
    return [{'ref': name_ref('funds', r[0]), 'kind': k, 'label': LABEL[k], 'valuePaise': paise(r[1])} for r, k in zip(rows, kinds)]


def head(title):
    return (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width, initial-scale=1"><title>{title}</title></head>')


def rodal(inner, shown=False):
    state = 'rodal-fade-enter" style="display: block;' if shown else 'rodal-fade-leave" style="display: none;'
    return (f'<div class="rodal {state}"><div class="rodal-mask"></div>'
            f'<div class="rodal-dialog"><div class="child-wrapper">{inner}</div></div></div>')


# The fund sheet: always in the page, hidden until a row is tapped. The reader never taps one.
FUND_SHEET = ('<div class="sdp283Title">ZZ Sample Flexi Cap Fund</div>'
              '<div class="sdp283Buttons"><button class="mint-btn-default">Redeem</button>'
              '<button class="mint-btn-default">Invest more</button></div>')


def chrome(body, active, tab=None, sheet_shown=False, extra=''):
    """A signed-in page: the header with the avatar, the Explore and Dashboard tabs, and the bottom bar."""
    tabs = ''
    if tab is not None:
        cls = ['contentAccent' if tab == 'Explore' else 'false', 'contentAccent' if tab == 'Dashboard' else 'false']
        tabs = (f'<div class="valign-wrapper tabs8Parent"><div class="dp12Tab {cls[0]}">Explore</div>'
                f'<div class="dp12Tab {cls[1]}">Dashboard</div></div>')
    item = lambda i, label: (f'<div id="{i}" class="rip100ParentWrapper bn11FlexChild" role="button"><img alt="">'
                             f'<div class="bodySmallHeavy{" bn11ActiveText" if active == label else ""}">{label}</div>'
                             '<span class="rip100StaticStyle"></span></div>')
    bar = f'<div class="valign-wrapper bn11Box">{item(0, "Stocks")}{item(1, "Mutual Funds")}</div>'
    return (f'<body><div id="__next"><header><div class="smh36ProfileIconDiv"><img alt="Profile"></div></header>'
            f'{tabs}<div id="swipeableDivParent"><div class="pos-rel">{body}</div></div>{bar}'
            f'{rodal(FUND_SHEET, sheet_shown)}{extra}</div></body></html>')


def stocks_page(rows=STOCK_ROWS, total=STOCK_TOTAL, count=None, column='Current (Invested)', tbody=None, row_extra=''):
    count = f'({len(rows)})' if count is None else count
    trs = ''.join(
        f'<tr><td class="tb10Td"><div class="bodyBase">{n}</div>'
        f'<div class="stk12HoldingRowHead contentSecondary bodySmall"><span class="totalQty">{q}</span> shares</div>{row_extra}</td>'
        f'<td class="valign-wrapper bodyBase"><div><span class="bodyBaseHeavy contentAccent">&#8377;{c}</span>'
        f'<div class="bodySmall">(&#8377;{i})</div></div></td></tr>' for n, q, c, i in rows)
    tbody = trs if tbody is None else tbody
    body = (f'<div id="stockInvestments"><div class="stk12DashDiv"><div class="stk12HoldingsHeadingDiv">Holdings'
            f'<span class="stk12HoldingsCount">{count}</span></div>'
            '<div class="stockInvTopFoldDiv valign-wrapper"><div class="width100"><div class="valign-wrapper stockInvStat">'
            f'<div class="left-align"><div class="stockInvAmt bodySmall">Invested</div><div class="bodyBaseHeavy">&#8377;27,500</div></div>'
            f'<div class="center-align"><div class="stockInvAmt bodySmall">Current</div><div class="bodyBaseHeavy">&#8377;{total}</div></div>'
            '<div class="right-align"><div class="stockInvAmt bodySmall"><span class="stk12ToggleDot"></span><span>Total returns</span></div>'
            '<div class="bodyBaseHeavy">+&#8377;3,376</div></div></div>'
            '<div class="valign-wrapper stockInvRetOrder"><div class="stockInv1D">1D Returns</div><div class="contentAccent">All orders</div></div>'
            '</div></div></div>'
            '<div class="tablediv backgroundPrimary holdingTable"><table class="tb10Table"><thead><tr class="stk12TableHead">'
            f'<th class="stk12TableHeadCell">Sort</th><th class="stk12TableHeadCell">{column}</th></tr></thead>'
            f'<tbody>{tbody}</tbody></table></div></div>')
    return head(TITLE_EXPLORE) + chrome(body, 'Stocks', 'Dashboard')


def funds_page(rows=FUND_ROWS, total=FUND_TOTAL, count=None, column='Current (Invested)', stale=False, sheet_shown=False):
    count = f'({len(rows)})' if count is None else count
    def row(n, c, i, pill):
        tag = f'<div class="contentSecondary sc11ExternalTag bodySmall">{pill}</div>' if pill else ''
        return (f'<div class="sci11Border"><div class="row sci11NameValueBox">'
                f'<div id="{n}" class="rip100ParentWrapper col s8 sci11Box sc11NameTruncate"><div>'
                f'<div class="sc11NameTruncate">{n}</div><div class="valign-wrapper">{tag}</div></div>'
                '<span class="rip100StaticStyle"></span></div>'
                f'<div id="schemeCell" class="rip100ParentWrapper col s4 sci11Box sci11Value">'
                f'<div class="contentPositive">&#8377;{c}</div><div class="bodyBase">&#8377;{i}</div>'
                '<span class="rip100StaticStyle"></span></div></div></div>')
    strip = (f'<div class="valign-wrapper vspace-between sit283RefreshMe{" sit283ButtonIn" if stale else ""}">'
             '<div>Data may be old</div><div class="sit283RefreshButton">Refresh</div></div>')
    body = (f'{strip}<div class="card pf32Card"><div class="valign-wrapper pf32InvBox">'
            '<div><div><div class="contentSecondary bodySmall">Invested</div><div class="bodySmallHeavy">&#8377;1,75,000</div></div></div>'
            f'<div class="center-align"><div><div class="contentSecondary bodySmall">Current</div><div class="bodySmallHeavy">&#8377;{total}</div></div></div>'
            '<div class="right-align pf32RightSide"><div class="contentSecondary bodySmall">Total Returns</div><div>+&#8377;21,705</div></div>'
            '</div></div>'
            '<a href="/mutual-funds/user/sip" class="sip22Card">SIPs</a>'
            '<div class="ims283PageAccordion"><h3 class="ac11Title"><div class="ims283PageAccordionTitle">Investments'
            f'<span class="contentSecondary bodyBase">{count}</span></div></h3></div>'
            '<div class="inv263AllInvestmentSpace"><div class="page-padding"><div class="valign-wrapper vspace-between">'
            '<div class="contentSecondary valign-wrapper bodyBase">Sort</div>'
            f'<div id="SortByToggler152" class="rip100ParentWrapper" role="button"><div class="contentSecondary valign-wrapper bodyBase">{column}</div>'
            '<span class="rip100StaticStyle"></span></div></div></div>'
            f'<tbody class="flex flex-column">{"".join(row(*r) for r in rows)}</tbody></div>')
    return head(TITLE_FUNDS) + chrome(body, 'Mutual Funds', 'Dashboard', sheet_shown)


def explore_page():
    body = '<div class="exp12Page"><div class="exp12Heading">Most bought on Groww</div><div class="exp12Card">ZZ Testco</div></div>'
    return head(TITLE_EXPLORE) + chrome(body, 'Stocks', 'Explore')


def landing_page():
    return (head(TITLE_LANDING) + '<body><div id="__next"><header><div class="hdr12Logo">Groww</div>'
            '<div id="navNotLoggedInContent"><button type="button" class="mint-btn-default absolute-center"><span class="truncate">Log in/Sign up</span></button></div>'
            '</header><main><h1>All things finance, right here.</h1></main></div></body></html>')


def login_page(step):
    if step == 'email':
        form = ('<div class="lils382Box"><div>Welcome to Groww</div><iframe title="Sign in with Google Button"></iframe>'
                '<div class="login121OtherEmail cur-po"><button type="button" class="mint-btn-default"><span class="truncate">Use other email ID</span></button></div></div>')
    elif step == 'email-typed':
        form = ('<div class="lils382Box"><label for="login_email1">Your Email Address</label>'
                '<input id="login_email1" type="text" maxlength="250"><button type="button" class="mint-btn-default"><span class="truncate">NEXT</span></button></div>')
    else:
        form = ('<div class="lils382Box"><input id="login_email2" type="text" disabled>'
                '<label for="login_password1">Enter Password</label><input id="login_password1" type="password">'
                '<button type="button" class="mint-btn-default"><span class="truncate">SUBMIT</span></button></div>')
    return head(TITLE_LOGIN) + f'<body><div id="__next">{form}</div></body></html>'


def numpad():
    """Groww's own keypad, as captured: three columns of keys, a backspace and a done key (a tick)."""
    def key(k, face):
        return f'<div id="numpad98Id{k}" class="rip100ParentWrapper numpad98Button headingLarge">{face}</div>'
    cols = [['1', '4', '7', 'backspace'], ['2', '5', '8', '0'], ['3', '6', '9', 'done']]
    face = {'backspace': '<svg viewBox="0 0 24 24"></svg>', 'done': '<svg viewBox="0 0 24 24"></svg>'}
    inner = ''.join('<div class="col s4">' + ''.join(key(k, face.get(k, k)) for k in col) + '</div>' for col in cols)
    return f'<div class="otpInput88Numpad"><div class="row"><div class="col s12 backgroundPrimary borderPrimary">{inner}</div></div></div>'


def boxes(n):
    return '<div id="otpinput88parent">' + ''.join('<div class="otpinput88iteminvisible"><div class="otpInput88Circle"></div></div>' for _ in range(n)) + '</div>'


def code_page(kind):
    if kind == 'otp':
        inner = ('<div class="bodyLargeHeavy">Verify Identity</div><div>Enter OTP sent to +00 *****00000</div>'
                 f'<div class="dro346OtpComponent"><div>{boxes(6)}{numpad()}</div></div>'
                 '<div class="dro346InputGap center-align"><div class="contentAccent bodyLarge">Resend OTP</div></div><div class="contentAccent dro346Logout">Logout</div>')
        title = 'Enter Device Register OTP - Groww'
    else:
        inner = ('<div class="bodyLargeHeavy">Enter your Groww PIN</div>'
                 f'<div class="tfaep54OtpComponent"><div>{boxes(4)}{numpad()}</div></div><div>Forgot PIN?</div><div class="tfaep54Logout contentAccent">Logout</div>')
        title = 'Enter PIN - Groww'
    return head(title) + f'<body><div id="__next">{inner}</div></body></html>'


def security_page():
    return (head(TITLE_LOGIN) + '<body><div id="__next"><h1>Account blocked</h1>'
            '<p>We noticed unusual activity. Your account is locked. Please reset your PIN.</p></div></body></html>')


def unknown_page():
    return head('Page not found - Groww') + '<body><div id="__next"><h1>Page not found</h1></div></body></html>'


def profile_page():
    body = '<div class="pr11UserDetailsBox"><div>Account details</div></div><div class="pr11Item">Reports</div>'
    return (head('User Profile') + '<body><div id="__next"><div id="ph12Back" class="rip100ParentWrapper" role="button" aria-label="Back">'
            f'</div>{body}</div></body></html>')


SHEET = [('ZZ Testco', '10', '1,234.50', '1,000.00')]
REIT_ROWS = STOCK_ROWS[:1] + [('ZZ Sample REIT', '20', '6,000.00', '5,000.00')]
HYBRID_ROWS = FUND_ROWS[:1] + [('ZZ Sample Balanced Advantage Fund Direct Growth', '10,000', '9,000', '')]
OFF_TOTAL = '31,000'

PAGES = [
    # (file, url, view, title, page, holdings for 'holdings')
    ('mobile/landing.html', f'{G}/', 'login', TITLE_LANDING, landing_page(), None),
    ('mobile/login.html', f'{G}/login', 'login', TITLE_LOGIN, login_page('email'), None),
    ('mobile/login-email.html', f'{G}/login', 'login', TITLE_LOGIN, login_page('email-typed'), None),
    ('mobile/login-password.html', f'{G}/login', 'login', TITLE_LOGIN, login_page('password'), None),
    ('mobile/otp.html', f'{G}/login/device-register', 'login', 'Enter Device Register OTP - Groww', code_page('otp'), None),
    ('mobile/pin.html', f'{G}/login/enter', 'login', 'Enter PIN - Groww', code_page('pin'), None),
    ('mobile/explore.html', EXPLORE, 'home', TITLE_EXPLORE, explore_page(), UNREADABLE),
    ('mobile/stocks.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(), stock_holdings()),
    ('mobile/stocks-market-price.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(column='Market price (1D %)'), UNREADABLE),
    ('mobile/stocks-loading.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(tbody=''), UNREADABLE),
    ('mobile/stocks-count-off.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(count='(6)'), UNREADABLE),
    ('mobile/stocks-total-off.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(total=OFF_TOTAL), UNREADABLE),
    ('mobile/stocks-reit.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(rows=REIT_ROWS, total='7,235'), UNREADABLE),
    ('mobile/stocks-pill.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(row_extra='<div class="pill">T1</div>'), UNREADABLE),
    ('mobile/stocks-same-name.html', STOCKS, 'accounts', TITLE_EXPLORE, stocks_page(rows=SHEET * 2, total='2,469'), UNREADABLE),
    ('mobile/funds.html', FUNDS, 'accounts', TITLE_FUNDS, funds_page(), fund_holdings()),
    ('mobile/funds-day-change.html', FUNDS, 'accounts', TITLE_FUNDS, funds_page(column='Day Change (%)'), UNREADABLE),
    ('mobile/funds-hybrid.html', FUNDS, 'accounts', TITLE_FUNDS, funds_page(rows=HYBRID_ROWS, total='60,210'), UNREADABLE),
    ('mobile/funds-stale.html', FUNDS, 'accounts', TITLE_FUNDS, funds_page(stale=True), UNREADABLE),
    ('mobile/funds-sheet.html', FUNDS, 'accounts', TITLE_FUNDS, funds_page(sheet_shown=True), UNREADABLE),
    ('mobile/funds-total-off.html', FUNDS, 'accounts', TITLE_FUNDS, funds_page(total='1,99,000'), UNREADABLE),
    ('mobile/funds-pill.html', FUNDS, 'accounts', TITLE_FUNDS,
     funds_page(rows=[FUND_ROWS[0][:3] + ('Paused',)] + FUND_ROWS[1:]), UNREADABLE),
    ('mobile/profile.html', f'{G}/dashboard', 'unknown', 'User Profile', profile_page(), None),
    ('mobile/security.html', f'{G}/login', 'security_prompt', TITLE_LOGIN, security_page(), None),
    ('mobile/unknown.html', EXPLORE, 'unknown', 'Page not found - Groww', unknown_page(), None),
]


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    fixtures = []
    for file, url, view, title, html, holdings in PAGES:
        path = os.path.join(here, file)
        os.makedirs(os.path.dirname(path), exist_ok=True)
        with open(path, 'w', encoding='utf-8') as f:
            f.write(html + '\n')
        entry = {'file': file, 'url': url, 'view': view, 'layout': 'mobile', 'title': title}
        if holdings is not None:
            entry['holdings'] = {'holdings': holdings}
        fixtures.append(entry)
    with open(os.path.join(here, 'expected.json'), 'w', encoding='utf-8') as f:
        json.dump({'provider': 'groww', 'fixtures': fixtures}, f, indent=2, ensure_ascii=True)
        f.write('\n')


if __name__ == '__main__':
    main()
