#!/usr/bin/env python3
"""
Writes the ICICI fixture pages: hand-written HTML in the shape of ICICI retail net banking's pages
(the tags, ids, classes, attributes, table layout and menu labels the reader in adapters/icici.ts
depends on), with a made-up owner, accounts, amounts, counts and dates. No real page and no value
from one is in this folder: real pages never go into git. They are checked only on kupraki's
machine, by icici-capture.local.test.ts.

It reads no file. It writes two folders beside itself:

  synthetic/  the pages of one visit, in the state ICICI's own pages were first captured in: every
              amount and count reads 0 (so a read of them is refused), one account on the overview
              and three deposits against a count of 0.
  desktop/    the overview and the Fixed Deposits list with made-up rows, and the pages one visit
              does not show: an offer dialog, a password prompt, the phone menu with its Deposits
              section open, each list the reader must refuse, and the sign-in page's states in
              Fully automatic (ICICI checking the login, Google's picture puzzle shown and closed).

ICICI sends one Angular app to a phone and a desktop, so there is one layout: the pages whose names
start with "mobile-" differ only in which state of the app was saved.

Run from this folder: python3 make-synthetic.py
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
RUPEE = '\u20b9'
# The six dots ICICI draws instead of an amount until the eye is tapped.
HIDDEN = '\u2022' * 6
OWNER = 'TEST USER'
NET_TITLE = 'ICICI Bank- Net Banking'


def write(folder, name, html):
    os.makedirs(os.path.join(HERE, folder), exist_ok=True)
    with open(os.path.join(HERE, folder, name), 'w', encoding='utf-8') as f:
        f.write(html)


def head(title):
    return ('<!DOCTYPE html>\n<html lang="en"><head>\n<meta charset="utf-8">\n'
            f'<title>{title}</title>\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n</head>\n<body>\n')


FOOT = '</body></html>\n'

# The hamburger a phone-width window shows: the one way into the side menu.
HEADER = '''<app-header><div class="headerPrimary"></div>
<div class="headerSecondary">
<div id="menu-logo-tablet" class="menu-logo-tablet pointer"><img alt="hamburger" class="menu-logo-svg" src="assets/new_rib/login-page/hamburger.svg"></div>
<div class="logo-container"><img alt="logo" class="header-logo" src="assets/new_rib/header/logo.svg"></div>
</div></app-header>
'''

# The idle-session modal ICICI keeps on every logged-in page. It has no "show", so it is not showing:
# the reader must not take it for a dialog (bootstrap marks a showing modal "show").
IDLE_MODAL = '''<div bsmodal="" tabindex="-1" role="dialog" aria-labelledby="dialog-child-name" aria-hidden="false" class="modal">
<div class="modal-dialog modal-dialog-centered"><div class="modal-content">
<app-session-expired-with-timer><div class="modal-body"></div></app-session-expired-with-timer>
</div></div>
</div>
'''


# ---- the side menu ---------------------------------------------------------------------------

# One section's items: (the classes ICICI gives the <li>, the label). The reader finds Fixed Deposits
# by "Deposits Fixed"; it never offers Flexible RD (iWish), which would end the session.
ACCOUNT_ITEMS = [('Accounts Bank', 'Bank Accounts'), ('Accounts Statement', 'Account Statement')]
DEPOSIT_ITEMS = [
    ('Deposits Fixed', 'Fixed Deposits'),
    ('Deposits Recurring', 'Recurring Deposits'),
    ('(iWish) Flexible RD', 'Flexible RD (iWish)'),
    ('Citizen Savings Scheme Senior', 'Senior Citizen Savings Scheme'),
]
INVESTMENT_ITEMS = [('Investments Mutual Funds', 'Mutual Funds'), ('Investments Demat', 'Demat')]

# (the label, the slug in the icon's src, the items). The reader finds the Deposits section by its
# own icon, so only this one's src holds "/new-icons/named/deposits".
SECTIONS = [
    ('Overview', 'overview', []),
    ('Accounts', 'accounts', ACCOUNT_ITEMS),
    ('Payment & Transfer', 'payments', []),
    ('Deposits', 'deposits', DEPOSIT_ITEMS),
    ('Investments', 'investments', INVESTMENT_ITEMS),
]


def sub_item(classes, label):
    return (f'<li class="{classes} sub-menu-list-item ng-star-inserted"><a class="sub-menu-list-item-link">'
            f'<img appfallbackimage="" src="assets/new_rib/sidenav/sub-icons/{label.split()[0].lower()}.svg">'
            f'<div class="submenu-text"><p class="ms-3 mb-0"> {label} </p></div></a></li>')


def icon_box(label, slug, items):
    """
    One row of the menu. Its sub-menu holds items only while that section is the open one: ICICI
    fills the list when the section is tapped and leaves the others empty.
    """
    lis = ''.join(sub_item(c, t) for c, t in items)
    return f'''<div tabindex="0" routerlinkactive="" class="sidenav-icon-box d-flex align-items-center atag">
<img appfallbackimage="" class="sidenav-icon-box-img" src="assets/new_rib/sidenav/new-icons/named/{slug}.svg">
<div class="sidenav-text"><a class="font-10 mb-0" style="padding: 10px 0;"> {label} </a></div>
<div class="side-nav-arrow-icon"></div>
<div class="sub-container"><ul class="sub-menu">
<div class="sub-back-container"><img class="sub-back-img" src="assets/new_rib/sidenav/submenu-back.svg"><p class="ms-3 mb-0 sub-back-btn"> Back </p></div>
{lis}</ul></div>
</div>
'''


# The menu's foot: Call Us, Profile and Log out. The reader finds Log out by its red label.
PROFILE = f'''<div class="profileContainer">
<div class="line"></div>
<a href="tel:0000000000" class="profile"><img src="assets/new_rib/header/call_mobile.svg" alt=""><p class="text"> Call Us <span> 0000 0000 </span></p></a>
<div class="profile"><img alt="" src="assets/new_rib/header/profile.svg"><p class="text"> Profile </p></div>
<div class="details"> {OWNER} </div>
<div class="profile"><img alt="" src="assets/new_rib/header/logout.svg"><p class="textRed"> Log out </p></div>
</div>
'''


def sidenav(open_section=None, menu_open=False):
    """
    The side menu. A phone keeps it closed until the hamburger is tapped; open, ICICI adds
    "active-sidenav", which is how the reader knows one tap has landed. `open_section` names the
    section whose items are listed (the last one tapped).
    """
    state = 'sideNav-hover active-sidenav' if menu_open else 'close-sidenav'
    boxes = ''.join(icon_box(label, slug, items if label == open_section else []) for label, slug, items in SECTIONS)
    return f'''<div id="sidenav" class="sidenav text-uppercase {state}">
<div id="scroll-container" class="scroll-container"><div class="side-main-container">
{boxes}{PROFILE}</div></div>
</div>
'''


def logged_in(main, open_section=None, menu_open=False, extra=''):
    """A logged-in page: the header, the side menu, `main`, and the idle modal ICICI keeps hidden."""
    return (head(NET_TITLE)
            + '<app-root ng-version="0.0.0">\n'
            + HEADER
            + f'<div class="side-bar d-block"><app-side-nav>{sidenav(open_section, menu_open)}</app-side-nav></div>\n'
            + f'<main id="main-content" class="main-content">\n{main}</main>\n'
            + IDLE_MODAL + extra
            + '</app-root>\n' + FOOT)


# ---- the login page --------------------------------------------------------------------------

def login():
    """/login-page: User ID, Password and Login. No side menu, so no page here is logged in."""
    return head('ICICI Bank - Login to Net Banking') + '''<app-root ng-version="0.0.0">
''' + HEADER + '''<main id="main-content" class="main-content"><app-login><div class="login-card">
<form novalidate="" aria-label="Login to Net Banking" class="login-card-form ng-untouched ng-pristine ng-valid">
<div class="tab-container">
<button tabindex="0" type="button" class="tab-btn active" data-tts="User ID"><img alt="User Active Icon" class="tab-btn-icon" src="assets/new_rib/login-page/user-active.svg"> User ID </button>
<button tabindex="0" type="button" class="tab-btn" data-tts="Mobile No"><img alt="Mobile Inactive Icon" class="tab-btn-icon" src="assets/new_rib/login-page/mobile-inactive.svg"> Mobile No </button>
</div>
<div class="tab-content">
<div class="input-group"><div class="form-group">
<input type="text" placeholder="" appnoemoji="" formcontrolname="username" id="user-id" required="" name="username-l" autocomplete="off" tabindex="0" class="ue-unmask ng-untouched ng-pristine ng-valid" data-tts="Enter user ID">
<label for="user-id"> User ID </label>
</div></div>
<div class="input-group"><div class="form-group">
<input appblockcopypaste="" id="password" placeholder="" formcontrolname="password" name="password-l" autocomplete="off" type="password" class="ng-untouched ng-pristine ng-invalid" data-tts="Enter Password">
<label for="password"> Password </label>
</div></div>
<div class="action-btns"><button type="submit" class="login-btn" data-tts="Login"> Login </button></div>
</div>
</form>
</div></app-login></main>
</app-root>
''' + FOOT


# ---- the overview ----------------------------------------------------------------------------

def account_row(digits, kind, last4, amount):
    """
    One account under the overview's card. Its title ends in the number and the type, on its own
    line; the row itself shows only the last 4, which must be the last 4 of that number.
    """
    title = f'{OWNER}&#10;{digits}-{kind}'
    return f'''<div class="detailsSub" title="{title}">
<div>
<div data-dtrum-mask="" class="d-flex ue-mask"><p class="name" title="{title}"> {OWNER} </p><p class="name">-{last4}</p></div>
<p data-dtrum-mask="" class="amount ue-mask">{amount}</p>
</div>
</div>
'''


def overview(rows, total, active=True):
    """
    /overview: the money bar with the eye, the accounts card and one row per account. The card is
    the active one of the three unless `active` says otherwise; only then does the reader read it.
    """
    card_class = 'accountDetails details backgroundActive' if active else 'accountDetails details'
    body = ''.join(account_row(*r) for r in rows)
    return f'''<app-overview-module><div class="haveActiveWapper">
<div class="moneyArea">
<div class="moneyValue ue-mask"><p data-dtrum-mask="" class="value ue-mask"><span class="d-flex justify-content-center"><span class="ruppes me-1">{RUPEE}</span>{total.replace(RUPEE, '')}</span></p></div>
<div class="eyeArea"><svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" class="eyeAreaSvg1"></svg></div>
<div class="datetime font-11 font-bold font-color">(As of <span> Jan 01, 2000 00:00 IST </span>)</div>
</div>
<div class="accountAreaMain zeroStateContMain"><ng-conatiner>
<div class="accountArea">
<div id="one" class="{card_class}">
<app-circular-chart><canvas class="chart" width="80" height="80"></canvas></app-circular-chart>
<div class="amountArea"><p class="accountType ue-mask"> Bank accounts </p><p data-dtrum-mask="" class="moneyValue ue-mask text-body">{total}</p></div>
</div>
<div id="two" class="depositDetails details zeroStateAlign">
<img alt="" class="imgSvg pieChartIcon" src="assets/new_rib/overview/zero-state/deposit.svg">
<div class="amountArea"><p class="accountType ue-mask moneyValue"> Deposits </p></div>
</div>
<div id="three" class="investmentDetails details zeroStateAlign">
<img alt="" class="imgSvg pieChartIcon" src="assets/new_rib/overview/zero-state/investment.svg">
<div class="amountArea"><p class="zeroState"> Start investing </p></div>
</div>
</div>
<div class="accountSubAreaOneState zeroStateCont">
{body}</div>
</ng-conatiner></div>
</div></app-overview-module>
'''


# ---- the Fixed Deposits list -------------------------------------------------------------------

# The tabs ICICI draws over the list. Only FIXED DEPOSIT is ever read; the reader taps none of them.
TABS = ['FIXED DEPOSIT', 'RECURRING DEPOSIT', 'FLEXIBLE RD (IWISH)']


def tabbar(active='FIXED DEPOSIT', count='3', with_count=True):
    """The tab bar. The active tab carries the number of deposits it lists, beside its own name."""
    out = '<li class="activeTab firstTabnonNri"></li>\n'
    for name in TABS:
        extra = ' iwishtxtalignmob' if 'IWISH' in name else ''
        if name == active:
            badge = f'<span class="count highlight ng-star-inserted"> {count} </span>' if with_count else ''
            out += f'<li class="tabItem justify-content-center active ng-star-inserted"><span class="tabText{extra}">{name}</span>{badge}</li>\n'
        else:
            out += f'<li class="tabItem justify-content-center ng-star-inserted"><span class="tabText{extra}">{name}</span></li>\n'
    return f'<div class="DepositErrorBox ng-star-inserted"><ul class="tabbar">\n{out}</ul></div>\n'


# The column headings of the wide table, in ICICI's own order.
DEPOSIT_HEAD = '''<div class="head font-head line-height head-w">
<div class="dep-name tabhead deskstyle">Fixed<br>Deposit Name</div>
<div class="mat-date tabhead deskstyle">Maturity<br>Date</div>
<div class="mat-amt tabhead deskstyle desktop-screen">Current<br>Balance</div>
<div class="mat-bal tablet-screen tabhead deskstyle">Current<br>Balance</div>
<div class="expand tabhead deskstyle"></div>
</div>
'''


def deposit_rows(rows):
    """
    The wide table: each deposit is a row of its name, maturity date and amount, and a second row
    under it with the account number. The number ends the pair, so the reader reads them together.
    """
    out = ''
    for digits, date, amount in rows:
        out += f'''<div class="row-info1 r-gap content-w ng-star-inserted">
<button class="nickname-button"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg"></svg></button>
<div class="dep-name font-head ng-star-inserted"><span class="tabdatas deskstyle pa-per"> Example FD </span> @0.0% p.a. </div>
<div class="mat-date font-head deskstyle">{date} </div>
<div data-dtrum-mask="" class="mat-amt data-bold font-bold ue-mask desktop-screen"> {amount} </div>
<div class="mat-bal tablet-screen" style="position: relative; left: -10px;"> {amount} </div>
<div class="expand"><svg width="16" height="16" viewBox="0 0 16 16" fill="none" xmlns="http://www.w3.org/2000/svg" class="figma-down-btn togdown"></svg></div>
</div>
<div class="row-info2 font-head current-bal-vw ng-star-inserted">
<div data-dtrum-mask="" class="deskstyle ue-mask">{digits} <b>*</b> Example FD</div>
</div>
'''
    return out


def phone_rows(rows):
    """
    The narrow table ICICI draws for a phone. It lists the same deposits in the same order, so the
    reader checks its numbers and amounts against the wide table's before it saves anything.
    """
    out = ''
    for digits, amount in rows:
        out += f'''<tr class="ng-star-inserted">
<td colspan="2"><span class="sum-head ng-star-inserted"> Example FD </span><br><span class="sum-head">{digits}</span></td>
<td class="sum-amount"> {amount} </td>
<td></td>
</tr>
'''
    return out


def deposits_page(rows, count, total, phone=None, active='FIXED DEPOSIT', with_count=True):
    """
    /deposit: the tab bar, Total Deposits, the wide table and the phone table. `rows` are
    (number, maturity date, amount); `phone` is the phone table's (number, amount), the same by
    default. `count` is the number the active tab shows.
    """
    phone = phone if phone is not None else [(d, a) for d, _, a in rows]
    return f'''<app-deposit>
{tabbar(active, count, with_count)}<div class="deposit-togg ng-star-inserted">
<div class="fd-balance ng-star-inserted"><div class="total_deposit_destop jus-con ng-star-inserted">
<div class="col4total1"><div class="d-flex mb-3 onlymob"><span class="total-curr totalcurrfd">{RUPEE}</span><p data-dtrum-mask="" class="total totalfontfd ue-mask">{total.replace(RUPEE, '').strip()}</p>
<div class="eyeIcon deskmob"><img alt="Eye Icon" class="eyeImg" src="assets/new_rib/deposit/eye.png"></div></div></div>
<div class="col4total2"><p class="sub-total"> Total Deposits </p><p data-dtrum-mask="" class="sub-totalfdfont ue-mask fcr" style="font-size: 20px;">{total}</p></div>
</div></div>
<div class="all-deposits ng-star-inserted"><div class="deposit-tab ng-star-inserted">
{DEPOSIT_HEAD}{deposit_rows(rows)}</div></div>
<div class="deposit-mobile ng-star-inserted"><table>
<thead><tr><th class="font-size-10" colspan="2">Fixed<br>Deposit Name</th><th class="font-size-10">Current<br>Balance</th><th class="font-size-10"></th></tr></thead>
<tbody>
{phone_rows(phone)}</tbody>
</table></div>
</div>
</app-deposit>
'''


# ---- the other pages of a visit ------------------------------------------------------------

def account_summary(number, amount):
    """/bank-account: the account list. Balances are never read here, only on the overview."""
    return f'''<app-bank-account><div class="account-summary">
<div class="account-head"><p class="heading"> Bank Accounts </p></div>
<div class="account-card"><div class="account-card-row">
<p class="acc-type"> Savings Account </p>
<p data-dtrum-mask="" class="acc-number ue-mask">{number}</p>
<p data-dtrum-mask="" class="acc-balance ue-mask">{amount}</p>
</div></div>
</div></app-bank-account>
'''


def feedback():
    """
    The page the logout passes through, on ICICI's old Infinity site. Its Skip ends the logout, so
    the reader must find Skip and Continue here and read nothing.
    """
    return head('ICICI Bank Feedback') + '''<div class="FeedbackPage">
<div class="HeaderArea"><img src="assets/logo.gif" alt="ICICI Bank"></div>
<div class="ContentArea">
<p class="FeedbackText"> Would you like to tell us about your experience? </p>
<div class="ButtonArea">
<a href="https://services.icici.bank.in/feedback" class="OrangeButton o-f-size Fedback" id="CONTINUE" title="Continue">CONTINUE</a>
<a href="https://infinity.icici.bank.in/corp/Logout" class="OrangeButton o-f-size Fedback" id="SKIP" title="Skip">SKIP</a>
</div>
</div>
</div>
''' + FOOT


def logged_out():
    """Where the logout ends, on ICICI's public site: no menu and no login form, so: unknown."""
    return head('Logout - Thank You for Using ICICI Net Banking') + '''<div class="page">
<header class="site-header"><img src="assets/logo.svg" alt="ICICI Bank"></header>
<main class="logout-main">
<h1> Thank you for banking with us </h1>
<p> You have been logged out. For your safety, please close this window. </p>
<a href="https://www.icici.bank.in/personal-banking" class="cta"> Go to home page </a>
</main>
</div>
''' + FOOT


# ---- synthetic/: one visit, every amount and count 0 ------------------------------------------

ZERO_AMOUNT = RUPEE + '0,000.00'
# The one account the capture's overview listed, with every digit and amount scrubbed to 0.
ZERO_ROWS = [('000000000000', 'Savings', '0000', ZERO_AMOUNT)]
# The three deposits the capture's list held, against a tab count that also reads 0.
ZERO_FDS = [('000000000000', 'Jan 01, 2000', RUPEE + ' 0'), ('000000000000', 'Jan 01, 2000', RUPEE + ' 0'), ('000000000000', 'Jan 01, 2000', RUPEE + ' 0')]
ZERO_TOTAL = RUPEE + ' 0,00,000'

write('synthetic', 'login.html', login())
# After the logout ICICI shows its public page, not the login page.
write('synthetic', 'logged-out.html', logged_out())
write('synthetic', 'landing.html', logged_in(overview([(d, k, l, HIDDEN) for d, k, l, _ in ZERO_ROWS], HIDDEN)))
write('synthetic', 'mobile-landing.html', logged_in(overview([(d, k, l, HIDDEN) for d, k, l, _ in ZERO_ROWS], HIDDEN)))
write('synthetic', 'landing-balances-shown.html', logged_in(overview(ZERO_ROWS, ZERO_AMOUNT)))
write('synthetic', 'account-summary.html', logged_in(account_summary('000000000000', ZERO_AMOUNT)))
write('synthetic', 'deposits-fixed.html', logged_in(deposits_page(ZERO_FDS, '0', ZERO_TOTAL)))
write('synthetic', 'mobile-deposits-fixed.html', logged_in(deposits_page(ZERO_FDS, '0', ZERO_TOTAL)))
write('synthetic', 'deposits-recurring.html', logged_in(deposits_page(ZERO_FDS, '0', ZERO_TOTAL, active='RECURRING DEPOSIT')))
# The menu open over the overview, still holding the items of the section tapped last (Investments).
write('synthetic', 'mobile-phone-menu-open.html', logged_in(overview(ZERO_ROWS, ZERO_AMOUNT), open_section='Investments', menu_open=True))
write('synthetic', 'mobile-phone-menu-accounts.html', logged_in(overview(ZERO_ROWS, ZERO_AMOUNT), open_section='Accounts', menu_open=True))
# The menu open over the deposits list, which is where the logout starts.
write('synthetic', 'mobile-phone-menu-open-deposits.html', logged_in(deposits_page(ZERO_FDS, '0', ZERO_TOTAL), open_section='Deposits', menu_open=True))
write('synthetic', 'mobile-logout-feedback.html', feedback())


# ---- desktop/: the made-up rows, and the pages one visit does not show -------------------------

ROWS = [
    ('001234564321', 'Savings', '4321', RUPEE + '2,10,500.25'),
    ('009876548765', 'Current', '8765', RUPEE + '1,500.00'),
]
TOTAL = RUPEE + '2,12,000.25'
DIALOG = '<div class="modal show" role="dialog"><p>A new offer for you</p><button type="button">Close</button></div>\n'
PASSWORD_DIALOG = '<div class="modal show" role="dialog"><p>Your password has expired. Please change your password.</p><button type="button">Change now</button></div>\n'

write('desktop', 'overview.html', logged_in(overview(ROWS, TOTAL)))
write('desktop', 'overview-mismatch.html', logged_in(overview(ROWS, RUPEE + '2,12,000.24')))
write('desktop', 'overview-unknown-type.html', logged_in(overview([('001234564321', 'Salary', '4321', ROWS[0][3]), ROWS[1]], TOTAL)))
write('desktop', 'overview-last4.html', logged_in(overview([('001234564321', 'Savings', '1234', ROWS[0][3]), ROWS[1]], TOTAL)))
write('desktop', 'overview-duplicate.html', logged_in(overview([ROWS[0], ('005555554321', 'Savings', '4321', RUPEE + '1,500.00')], TOTAL)))
write('desktop', 'overview-overdrawn.html', logged_in(overview([ROWS[0], ('009876548765', 'Current', '8765', '-' + RUPEE + '1,500.00')], RUPEE + '2,09,000.25')))
write('desktop', 'overview-dialog.html', logged_in(overview(ROWS, TOTAL), extra=DIALOG))
write('desktop', 'overview-security.html', logged_in(overview(ROWS, TOTAL), extra=PASSWORD_DIALOG))
# The accounts card not the active one of the three: the reader refuses the whole card.
write('desktop', 'overview-card-inactive.html', logged_in(overview(ZERO_ROWS, ZERO_AMOUNT, active=False)))
# The phone menu with its Deposits section open, where the capture's menu had Accounts open.
write('desktop', 'menu-deposits.html', logged_in(overview(ROWS, TOTAL), open_section='Deposits', menu_open=True))

FDS = [
    ('000123451111', 'Mar 31, 2027', RUPEE + ' 1,00,000'),
    ('000123452222', 'Jun 15, 2028', RUPEE + ' 50,000'),
    ('000123453333', 'Jan 05, 2029', RUPEE + ' 25,000'),
]
FD_TOTAL = RUPEE + ' 1,75,000'


def fds(name, rows=None, count='3', total=FD_TOTAL, phone=None, with_count=True):
    write('desktop', name, logged_in(deposits_page(rows if rows is not None else FDS, count, total, phone=phone, with_count=with_count)))


fds('deposits.html')
fds('deposits-count.html', count='4')
fds('deposits-mismatch.html', total=RUPEE + ' 1,75,001')
fds('deposits-phone-differs.html', phone=[(FDS[0][0], FDS[0][2]), (FDS[1][0], FDS[1][2]), (FDS[2][0], RUPEE + ' 25,001')])
fds('deposits-bad-date.html', rows=[FDS[0], (FDS[1][0], 'Feb 30, 2028', FDS[1][2]), FDS[2]])
fds('deposits-duplicate.html', rows=[FDS[0], ('000999991111', FDS[1][1], FDS[1][2]), FDS[2]])
fds('deposits-no-count.html', with_count=False)


# ---- desktop/: the sign-in in Fully automatic ---------------------------------------------------
# Seen live on 2026-12-27 (structure only, kupraki signing in): after Login, ICICI disables both
# fields, draws a loader and a modal with no text for 2 to 4 seconds, then routes to the overview.
# The picture puzzle is Google reCAPTCHA Enterprise's own challenge, the same on every site: a
# frame (recaptcha/enterprise/bframe) in a wrapper Google appends to the body, shown with
# visibility: visible and hidden with visibility: hidden. ICICI showed none that day; the key is made up.


def challenge(visible):
    style = ('visibility: visible; position: absolute; width: 400px; left: 6px; top: 40px; z-index: 2000000000; '
             'transition: visibility 0s linear 0s, opacity 0.3s linear 0s; opacity: 1;') if visible else (
             'visibility: hidden; position: absolute; width: 100%; top: -10000px; left: 0px; right: 0px; '
             'transition: visibility 0s linear 0.3s, opacity 0.3s linear 0s; opacity: 0;')
    return (f'<div style="{style}">'
            '<div style="width: 100%; height: 100%; position: fixed; top: 0px; left: 0px; z-index: 2000000000; background-color: rgb(255, 255, 255); opacity: 0.05;"></div>'
            '<div style="border: 11px solid transparent; width: 0px; height: 0px; position: absolute; pointer-events: none; margin-top: -11px; z-index: 2000000000;"></div>'
            '<div style="z-index: 2000000000; position: relative;">'
            '<iframe title="recaptcha challenge expires in two minutes" name="c-madeup0000" frameborder="0" scrolling="no" '
            'src="https://www.google.com/recaptcha/enterprise/bframe?hl=en&amp;v=MADEUP&amp;k=MADE-UP-SITE-KEY" style="width: 400px; height: 580px;"></iframe>'
            '</div></div>\n')


# The invisible reCAPTCHA's badge, on ICICI's sign-in page all along (2026-12-15 capture): an anchor
# frame, never the puzzle.
BADGE = ('<div><div class="grecaptcha-badge" data-style="bottomright" style="width: 256px; height: 60px; display: block; '
         'transition: right 0.3s; position: fixed; bottom: 14px; right: -186px; box-shadow: gray 0px 0px 5px; border-radius: 2px; overflow: hidden;">'
         '<div class="grecaptcha-logo"><iframe title="reCAPTCHA" width="256" height="60" role="presentation" name="a-madeup0000" frameborder="0" scrolling="no" '
         'src="https://www.google.com/recaptcha/enterprise/anchor?ar=1&amp;k=MADE-UP-SITE-KEY&amp;size=invisible"></iframe></div></div></div>\n')


def login_with(extra='', busy=False):
    html = login()
    extra = BADGE + extra
    if busy:
        html = html.replace('name="username-l"', 'name="username-l" disabled="true"').replace('name="password-l"', 'name="password-l" disabled="true"')
        html = html.replace('</app-root>', '<app-new-loader><div class="loader"></div></app-new-loader>\n</app-root>')
        extra = '<ngb-modal-window role="dialog" aria-modal="true" class="d-block modal fade show"><div class="modal-dialog modal-dialog-centered" role="document"><div class="modal-content"></div></div></ngb-modal-window>\n' + extra
    return html.replace(FOOT, extra + FOOT)


write('desktop', 'login-busy.html', login_with(busy=True))
write('desktop', 'login-puzzle.html', login_with(challenge(True), busy=True))
write('desktop', 'login-puzzle-closed.html', login_with(challenge(False)))
# ICICI still checking the login after the puzzle closed: Google's hidden wrapper stays in the page.
write('desktop', 'login-busy-after-puzzle.html', login_with(challenge(False), busy=True))
# The sign-in form back with its fields enabled after Login, as a refused login would leave it (the
# notice ICICI shows with it has not been seen, so none is drawn).
write('desktop', 'login-again.html', login_with())
