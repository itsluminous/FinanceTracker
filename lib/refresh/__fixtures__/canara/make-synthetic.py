#!/usr/bin/env python3
"""
Writes the Canara fixture pages: hand-written HTML in the shape of Canara's retail net banking at
phone width (the tags, ids, classes, attributes, tab and card layout and the menu and button labels
the reader in adapters/canara.ts depends on), with a made-up owner, accounts, deposits, amounts,
counts and dates. No real page and no value from one is in this folder: real pages never go into
git. They are checked only on kupraki's machine, by canara-capture.local.test.ts.

It reads no file. It writes two folders beside itself:

  synthetic/  the pages of one visit, in the state Canara's own pages were first captured in: every
              amount and count on them reads 0, so a read of them is refused. Both the phone pages
              the reader knows and the wide ones it does not.
  mobile/     the same phone pages with MADE-UP rows, and one page per rule the reader enforces
              (a total that does not add up, a count that is not the number of rows, an account
              type it does not know, and so on), plus the notices a visit does not show.

Canara is one Oracle JET app whose address never changes, so a tap on a tab or a notice gives
another page here, not another address; canara-scenario.ts gives each one its own made-up fx= query.

Run from this folder: python3 make-synthetic.py
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
R = '\u20b9'
TITLE = 'Canara Bank - Netbanking Login'
OWNER = 'TEST USER'


def write(folder, name, html):
    os.makedirs(os.path.join(HERE, folder), exist_ok=True)
    with open(os.path.join(HERE, folder, name), 'w', encoding='utf-8') as f:
        f.write(html)


def doc(body_class, body):
    return (f'<!DOCTYPE html>\n<html lang="en" dir="ltr"><head><meta charset="utf-8">\n<title>{TITLE}</title>\n'
            '<meta name="viewport" content="width=device-width, initial-scale=1">\n</head>\n'
            f'<body class="{body_class}">\n{body}</body></html>\n')


# ---- the notices Canara keeps in every logged-in page ---------------------------------------
# A notice is a .modal-window with a role=dialog inside, which Canara's style sheet hides until the
# app gives the window an inline display: flex. The reader counts one only once it is shown, so a
# page carries dozens that mean nothing. Several carry an Ok with the same id, and one a password
# box, which is why the reader scopes both to the shown window.

def notice(dom_id, heading, body, shown=False, ok=True, extra=''):
    style = ' style="display:flex;"' if shown else ''
    ok_html = ('<div class="oj-flex-item" style="text-align:center">'
               '<oj-button id="pwdExpiryButton" class="action-button-primary oj-button oj-component oj-enabled oj-default oj-button-full-chrome oj-button-text-only oj-complete">'
               '<button data-oj-internal="" class="oj-button-button oj-component-initnode"><div class="oj-button-label">'
               '<span class="oj-button-text">Ok</span></div></button></oj-button></div>') if ok else ''
    return (f'<obdx-component class="modal-window-container"><div class="modal-window normal" id="{dom_id}"{style}><div></div>'
            '<div class="modal-window-viewport" style="height:100vh;width:100%;position:relative;overflow:auto">'
            '<div tabindex="-1" role="dialog" aria-modal="true" class="modal-window__container modal-container normal" '
            f'aria-label="{heading}"><div class="modal-container__header modal-header" style="position:sticky;top:0">'
            f'<span class="modal-header__text">{heading}</span>'
            '<a class="modal-header__close" href="#" role="button" aria-label="Close Window" alt="Close Window" title="Click to Close Window">'
            '<span class="icons icon-cancel"></span></a></div>'
            '<div class="modal-container__body modal-body"><div class="modal-body-content normal">'
            '<div class="oj-flex oj-flex-items-pad"><div class="oj-flex-item" style="text-align:center">'
            f'<span style="font-size:1rem;font-weight:700;color:#663399">{body}</span>{extra}</div>'
            f'{ok_html}</div></div></div></div></div></div></obdx-component>\n')


APP_HEAD = 'Scan to Download Canara ai1 App'
APP_BODY = 'Dear Customer, download the Canara ai1 App using the code below.'
# Canara's own app notice: the one dialog the reader taps, by the Ok of its shown window.
APP_SHOWN = notice('corpAppDownloadQRRetail', APP_HEAD, APP_BODY, shown=True)
# The password notice, in the words a forced password change uses (the reader stops the run on it).
PASSWORD_SHOWN = notice('pwdExpiry', 'Change your password', 'Your password has expired. Please change your password.', shown=True)
# A notice the reader does not know: it stops the read, and nothing on it is tapped.
OFFER_SHOWN = notice('offerNotice', 'A new offer for you', 'Dear Customer, a new offer is waiting for you.', shown=True)
# A password box inside a notice that is NOT shown: hidden by Canara's style sheet, not by markup.
HIDDEN_PASSWORD = '<input type="password" aria-label="Old Password" placeholder="Old Password" class="oj-inputpassword-input">'


def hidden_notices(n):
    """`n` notices none of which is shown, the app notice among them; one carries a password box."""
    out = [notice('corpAppDownloadQRRetail', APP_HEAD, APP_BODY)]
    for i in range(1, n):
        out.append(notice(f'notice{i}', f'Canara Bank Notice {i}', f'Canara Bank notice {i}.',
                          extra=HIDDEN_PASSWORD if i == 3 else ''))
    return ''.join(out)


# The pages the engine runs serve on every step carry a few; the two a test counts them on carry the
# three dozen Canara really keeps, so "none of them is a dialog" still means something there.
FEW = hidden_notices(6)
MANY = hidden_notices(32)


# ---- the logged-in shell -----------------------------------------------------------------------

HEADER = ('<div class="oj-web-applayout-header-container"><header role="banner" class="oj-web-applayout-header">'
          '<div class="oj-flex-bar"><div class="oj-flex-bar-start"><span class="header-logo"></span></div>'
          '<div class="oj-flex-bar-end"><ul class="header-menu"><li>'
          '<a href="#" alt="Logout" aria-label="Logout"><span class="icons icon-logoutIn"></span></a>'
          '</li></ul></div></div></header></div>\n')
# The phone layout's floating Menu button. The wide layout has none, which is why the reader stops there.
MENU_BUTTON = ('<button type="button" class="floating-button right" aria-label="Menu" title="Menu">'
               '<img class="icon-menu mobile-menu" src="/framework/common/Icons/Menu-mobile.svg" alt=""></button>\n')
NETWORTH = '<div class="oj-flex"><h3 class="networth__heading">My Net Worth</h3></div>\n'


def nav_leaf(label):
    return ('<li class="oj-navigationlist-item-element oj-navigationlist-depth-1 oj-navigationlist-item oj-default">'
            f'<a href="#" alt="{label}" role="tab" class="oj-navigationlist-focused-element oj-navigationlist-item-content oj-navigationlist-item-no-icon" aria-selected="false">'
            f'<span class="oj-navigationlist-item-label">{label}</span></a></li>')


def nav_group(label, items, expanded=True):
    style = '' if expanded else ' style="display: none;"'
    return (f'<li class="oj-navigationlist-item-element {"oj-expanded" if expanded else "oj-collapsed"}">'
            '<div class="oj-navigationlist-group-item oj-navigationlist-item oj-default" role="presentation">'
            '<a href="#" role="tab" class="oj-component-icon oj-clickable-icon-nocontext oj-navigationlist-expand-icon"></a>'
            f'<a href="#" alt="{label}" role="tab" class="oj-navigationlist-focused-element oj-navigationlist-item-content" aria-expanded="{str(expanded).lower()}">'
            '<span class="oj-navigationlist-item-icon icons icon-accounts"></span>'
            f'<span class="oj-navigationlist-item-label">{label}</span></a></div>'
            f'<ul class="oj-navigationlist-group oj-navigationlist-collapsible-transition" role="group"{style}>{"".join(items)}</ul></li>')


ACCOUNTS_GROUP = nav_group('Accounts &amp; Services',
                           [nav_leaf('Account Summary'), nav_leaf('Saving &amp; Current Account Details'), nav_leaf('Merchant QR Services')])
OTHER_GROUPS = ''.join(nav_group(g, [nav_leaf(i) for i in items], expanded=False) for g, items in
                       [('Payments', ['Fund Transfer', 'Manage Payees']), ('Deposits', ['Open Term Deposit']), ('Loans', ['Loan Summary'])])


def menu(lean=False):
    """The side menu the floating Menu button opens. Lean: its Accounts & Services group alone."""
    return ('<nav class="main-menu oj-offcanvas-start oj-offcanvas-open" id="innerDrawer"><div><div class="menu-container">'
            '<div class="oj-flex oj-flex-items-pad welcome-box"><div class="oj-flex-item oj-sm-12 welcome-box-item">'
            f'<div><span class="welcome-box-item__name">Welcome {OWNER}</span></div></div></div>'
            '<oj-navigation-list class="mobileMenu oj-navigationlist oj-navigationlist-collapsible oj-navigationlist-vertical oj-component-initnode oj-complete" role="tree">'
            '<div class="oj-navigationlist-listview-container" role="presentation"><div class="oj-navigationlist-listview oj-component" role="presentation">'
            '<ul class="oj-navigationlist-element oj-navigationlist-has-icons" role="presentation">'
            f'{ACCOUNTS_GROUP}{"" if lean else OTHER_GROUPS}</ul></div></div></oj-navigation-list>'
            '</div></div></nav>\n')


# ---- the Account Summary at phone width ---------------------------------------------------------

TAB_BAR = [('CSA', 'colorCasa', 'Current &amp; Savings'), ('RD', 'colorRd', 'Recurring Deposits'),
           ('TRD', 'colorTd', 'Term Deposits'), ('LOAN', 'colorLoan', 'Loans')]


def tabs(selected):
    """One tab per account type; exactly the one named by `selected` is selected."""
    items = []
    for tab_id, colour, label in TAB_BAR:
        on = tab_id == selected
        items.append(
            f'<li role="presentation" class="account-financial-summary-listView__listItem account-financial-summary-listView-listItem {colour} tab oj-sm-3 oj-tabbar-item-element oj-tabbar-item {"oj-selected" if on else "oj-default"}" aria-label="{label}" id="{tab_id}">'
            '<a href="#" class="account-financial-summary-listView-listItem__content account-financial-summary-listView-listItem-content oj-tabbar-focused-element oj-tabbar-item-content oj-tabbar-item-no-icon" '
            f'role="tab" aria-selected="{str(on).lower()}"><span class="oj-tabbar-item-label">'
            '<div class="icons account-financial-summary-listView-listItem__icon icon-accounts"></div>'
            f'<div class="account-financial-summary-listView-listItem__text break-word">{label}</div></span></a></li>'
            '<li role="separator" class="oj-tabbar-divider"></li>')
    return ('<div class="oj-tabbar-listview oj-component" role="presentation">'
            '<ul class="account-financial-summary__listView account-financial-summary-listView oj-sm-12 oj-tabbar-element" role="presentation">'
            + ''.join(items) + '</ul></div>\n')


def card(colour, count, total, accounts=None):
    """The selected tab's card: how many accounts it says, and what they add up to."""
    return ('<obdx-component class="accounts-action-card-container">'
            '<a class="account-financial-summary-actionCard__link" href="#" title="">'
            f'<div class="accounts-action-card {colour}"><div class="oj-flex oj-flex-items-pad">'
            f'<div class="oj-flex-item oj-sm-6 accounts-action-card__header"><span>{count}</span> <span class="">Total Accounts</span></div>'
            '<div class="oj-flex-item oj-sm-6 accounts-action-card__content accounts-action-card-content">'
            '<div class="oj-filmstrip-container oj-filmstrip-page"><div class="oj-flex oj-filmstrip-item">'
            f'<div class="oj-flex-item oj-sm-12 accounts-action-card-content-filmstrip__amount center">{total}</div>'
            f'<div class="oj-flex-item oj-sm-12"><span>INR</span> <span>({count if accounts is None else accounts} Accounts)</span></div>'
            '</div></div></div></div></div></a></obdx-component>\n')


# A tab with no account of its own: Canara drops the card for a line of its own, and shows no row.
NO_TD = ('<obdx-component class="accounts-action-card-container">'
         '<div class="accounts-action-card__info">There is no active TD account. Open one today.</div></obdx-component>\n')


def listview(rows):
    return ('<div class="oj-flex"><div class="oj-flex-item no-pad-cols">'
            '<oj-list-view class="account-summary__list account-summary-list oj-listview oj-listview-container oj-component oj-complete" id="listview">'
            f'<ul class="oj-listview-element oj-component-initnode" role="grid">{"".join(rows)}</ul>'
            '</oj-list-view></div></div>\n')


def row(number, row_id, cells, title=None):
    """One account, with the two details links whose title the reader checks against the number."""
    shown = number if title is None else title
    links = (f'<a href="#" title="Click to see details of {shown}" alt="{shown} Details" role="link" class="oj-listview-focused-element"></a>'
             f'<div class="oj-flex-item oj-sm-1 right"><a href="#" title="Click to see details of {shown}" alt="{shown} Details"></a></div>')
    return (f'<li class="account-summary-list__items account-summary-list-items boxes oj-listview-item-element oj-listview-item" id="{row_id}" role="row">'
            f'{links}<div class="oj-flex oj-flex-items-pad">{cells}</div></li>')


def pair(label, value):
    return (f'<div class="oj-flex-item oj-sm-6"><span class="account-summary-list-items__bal-amt-text">{label}</span></div>'
            f'<div class="oj-flex-item oj-sm-6 right"><span class="account-summary-list-items__amount">{value}</span></div>')


def head_cells(description, number):
    return (f'<div class="oj-flex-item oj-sm-12 account-summary-list-items__description">{description}</div>'
            f'<div class="oj-flex-item oj-sm-12 account-summary-list-items__party-id">{number}</div>'
            f'<div class="oj-flex-item oj-sm-12 account-summary-list-items__acc-name">{OWNER}</div>')


def csa_row(number, amount, description='CANARA SB GENERAL', title=None, row_id=None):
    return row(number, row_id or f'csa-{number}', head_cells(description, number) + pair('Net Balance', amount), title)


def td_row(number, principal, maturity, date, rate='7.25'):
    cells = (head_cells('CANARA TD GENERAL', number)
             + f'<div class="oj-flex-item oj-sm-12 account-summary-list-items__ref-no-text">@ {rate}% | Maturing on {date}</div>'
             + pair('Principal Balance', principal) + pair('Maturity Amount', maturity))
    return row(number, f'trd-{number}', cells)


# ---- the pages before login ----------------------------------------------------------------------

def login_page():
    """User ID, Password and CAPTCHA, which the person fills in themselves: the app fills nothing."""
    return doc('ANON',
               '<div class="login-container"><div class="oj-flex"><div class="oj-flex-item oj-sm-12">'
               '<h1 class="login-heading">Canara Bank Net Banking</h1>'
               '<div data-oj-context=""><oj-input-text class="inputs oj-inputtext oj-form-control oj-component oj-required oj-complete" id="login_username" name="username" required>'
               '<input data-oj-internal="" aria-label="Username" name="username" type="text" placeholder="User ID" aria-required="true" '
               'class="oj-inputtext-input oj-component-initnode" id="login_username|input"></oj-input-text></div>'
               '<oj-input-password class="inputs oj-inputpassword oj-form-control oj-component oj-required oj-complete" id="login_password" name="password" type="password" required>'
               '<input data-oj-internal="" aria-label="Password" name="password" type="password" placeholder="Password" aria-required="true" '
               'class="oj-inputpassword-input oj-component-initnode" id="login_password|input"></oj-input-password>'
               '<div class="captcha-container row oj-flex-item oj-sm-12"><img class="customCaptcha oj-sm-12 oj-md-12" alt="Captcha Image" src="data:image/png;base64,SYNTHETIC">'
               '<oj-input-text class="inputs oj-inputtext oj-form-control oj-component oj-complete" id="captchaid" autocomplete="off">'
               '<input data-oj-internal="" aria-label="Captcha" tabindex="0" autocomplete="off" type="text" placeholder="Captcha" '
               'class="oj-inputtext-input oj-component-initnode" id="captchaid|input"></oj-input-text></div>'
               # Two oj-buttons share the id login-button (kupraki's capture): LOGIN first, then Reset Login Password.
               '<div class="oj-flex button-container"><div class="oj-flex-item oj-md-6">'
               '<oj-button id="login-button" class="button1 login-color-change oj-button oj-component oj-enabled oj-complete">'
               '<button data-oj-internal="" class="oj-button-button oj-component-initnode"><div class="oj-button-label">'
               '<span class="oj-button-text">LOGIN</span></div></button></oj-button></div>'
               '<div class="oj-flex-item oj-md-6"><oj-button id="login-button" class="button1 login-color-change oj-button oj-component oj-enabled oj-complete">'
               '<button data-oj-internal="" class="oj-button-button oj-component-initnode"><div class="oj-button-label">'
               '<span class="oj-button-text">Reset Login Password</span></div></button></oj-button></div></div>'
               '</div></div></div>\n')


def otp_page():
    """One OTP box, which the person fills in themselves."""
    return doc('ANON',
               '<div role="presentation" id="__oj_zorder_container"></div>\n'
               '<div class="login-container"><div class="oj-flex"><div class="oj-flex-item oj-sm-12">'
               '<h1 class="login-heading">Verify OTP</h1>'
               '<p class="otp-hint">An OTP has been sent to your registered mobile number.</p>'
               '<oj-input-password class="oj-inputpassword oj-form-control oj-component oj-required oj-complete" id="otp" type="password" required>'
               '<input data-oj-internal="" tabindex="0" type="password" placeholder="" aria-required="true" '
               'class="oj-inputpassword-input oj-component-initnode" id="otp|input"></oj-input-password>'
               # Submit and Cancel share the id button (kupraki's capture); Submit is the primary one.
               '<div class="oj-flex button-container"><oj-button id="button" class="action-button-primary oj-button oj-component oj-enabled oj-complete">'
               '<button data-oj-internal="" class="oj-button-button oj-component-initnode"><div class="oj-button-label">'
               '<span class="oj-button-text">Submit</span></div></button></oj-button>'
               '<oj-button id="button" class="action-button-secondary oj-button oj-component oj-enabled oj-complete">'
               '<button data-oj-internal="" class="oj-button-button oj-component-initnode"><div class="oj-button-label">'
               '<span class="oj-button-text">Cancel</span></div></button></oj-button></div>'
               '</div></div></div>\n')


# ---- the logged-in pages ---------------------------------------------------------------------------

def landing(shown='', notices=FEW, phone=True):
    """My Net Worth, the page after login. `shown` is the notice drawn over it, if any."""
    return doc('RETAIL', HEADER + (MENU_BUTTON if phone else '') + NETWORTH
               + '<div class="oj-flex"><div class="oj-flex-item oj-sm-12 networth__card"></div></div>\n' + shown + notices)


def menu_page(lean=False, networth=True, notices=FEW):
    """The landing page with the side menu open; without My Net Worth it is a page the reader stops on."""
    body = HEADER + MENU_BUTTON
    body += NETWORTH if networth else '<div class="oj-flex"><h3 class="page-heading">Saving &amp; Current Account Details</h3></div>\n'
    return doc('RETAIL', body + menu(lean) + notices)


def summary(selected, colour, count, total, rows, accounts=None, no_card=False, notices=FEW):
    """The Account Summary: its tab bar, the selected tab's card and the rows under it."""
    return doc('RETAIL', HEADER + MENU_BUTTON + tabs(selected)
               + (NO_TD if no_card else card(colour, count, total, accounts)) + listview(rows) + notices)


def logged_out():
    """After Logout: Canara keeps the logged-in page and asks for a rating, which is left alone."""
    stars = ''.join(f'<button type="button" class="feedback-rating-button">{i}</button>' for i in range(1, 6))
    return doc('RETAIL', HEADER + MENU_BUTTON
               + '<div class="oj-flex"><div class="oj-flex-item oj-sm-12 center"><h3 class="feedback-heading">You have logged out</h3></div></div>\n'
               '<div class="oj-flex oj-flex-items-pad rating-align__ratingGauge feedback-rating-buttons" aria-label="Please rate your overall experience">'
               f'{stars}</div>\n'
               '<div class="oj-flex"><div class="oj-flex-item oj-sm-12 content-padding center">'
               '<oj-button class="action-button-primary oj-button oj-component oj-button-full-chrome oj-disabled oj-complete" id="next-button" type="submit">'
               '<button data-oj-internal="" class="oj-button-button oj-component-initnode" disabled=""><div class="oj-button-label">'
               '<span class="oj-button-text">Submit</span></div></button></oj-button></div></div>\n' + FEW)


def wide_summary():
    """The Account Summary at desktop width: a table, not the phone tab bar. The reader stops on it."""
    rows = ''.join('<tr class="account-summary-table__row"><td>CANARA SB GENERAL</td><td>000000000000</td>'
                   f'<td>{OWNER}</td><td class="right">{R} 0.00</td></tr>' for _ in range(1))
    return doc('RETAIL', HEADER
               + '<div class="oj-flex"><h3 class="page-heading">Account Summary</h3></div>\n'
               '<table class="account-summary-table"><thead><tr><th>Account Type</th><th>Account Number</th>'
               f'<th>Account Name</th><th>Net Balance</th></tr></thead><tbody>{rows}</tbody></table>\n' + FEW)


# ---- synthetic/: the visit as Canara's own pages were captured, every amount and count 0 -------------
# Nothing here reads: the card says 0 accounts while a row is drawn, so each list is refused whole.

ZERO_CSA = [csa_row('000000000000', f'{R} 0.00')]
ZERO_TD = [td_row('000000000000-0', f'{R} 0.00', f'{R} 0.00', '00 Jan 0000', rate='0.00')]

write('synthetic', 'login.html', login_page())
# The login page again, reached by going Back from a logged-in page.
write('synthetic', 'after-back.html', login_page())
write('synthetic', 'login-otp.html', otp_page())
write('synthetic', 'mobile-landing.html', landing(notices=MANY))
# The wide landing page, with Canara's app notice over it: no phone Menu button, so the read stops.
write('synthetic', 'landing-app-qr.html', landing(shown=APP_SHOWN, phone=False))
write('synthetic', 'mobile-phone-menu-open-landing.html', menu_page())
write('synthetic', 'mobile-phone-menu-open.html', menu_page(networth=False))
write('synthetic', 'mobile-account-summary.html', summary('CSA', 'colorCasa', 0, f'{R} 0.00', ZERO_CSA, notices=MANY))
write('synthetic', 'mobile-account-summary-term-deposits.html', summary('TRD', 'colorTd', 0, f'{R} 0.00', ZERO_TD))
write('synthetic', 'account-summary.html', wide_summary())
write('synthetic', 'mobile-logged-out.html', logged_out())


# ---- mobile/: the same pages with made-up rows ---------------------------------------------------
# Account numbers start 0 and are 12 digits, deposits carry Canara's "-N" serial. The refs the reader
# keeps are the last 4 digits, so a page that breaks a rule reuses them and is refused all the same.

SB = [csa_row('000012344321', f'{R} 2,10,500.25'), csa_row('000056788765', f'{R} 1,500.00')]
SB_TOTAL = f'{R} 2,12,000.25'


def balances(name, items=None, count=2, total=SB_TOTAL, accounts=None):
    write('mobile', name, summary('CSA', 'colorCasa', count, total, SB if items is None else items, accounts))


balances('accounts.html')
# Each of these breaks one rule, so the whole list is refused.
balances('accounts-mismatch.html', total=f'{R} 2,12,000.24')
balances('accounts-count.html', count=3, accounts=3)
balances('accounts-counts-differ.html', accounts=3)
balances('accounts-unknown-type.html', items=[csa_row('000012344321', f'{R} 2,10,500.25', 'CANARA OD GENERAL'), SB[1]])
balances('accounts-title-differs.html', items=[csa_row('000012344321', f'{R} 2,10,500.25', title='000012349999'), SB[1]])
balances('accounts-bad-number.html', items=[csa_row('00001234-4321', f'{R} 2,10,500.25'), SB[1]])
balances('accounts-bad-amount.html', items=[csa_row('000012344321', f'{R} 2,10,500.2.5'), SB[1]])
# Two accounts whose last 4 digits are the same: one would stand for the other.
balances('accounts-duplicate.html', items=[SB[0], csa_row('000099994321', f'{R} 1,500.00')])
balances('accounts-empty.html', items=[], count=0, total=f'{R} 0.00')
# A bank account may be overdrawn, so a balance below 0 is read, not refused.
balances('accounts-overdrawn.html', items=[SB[0], csa_row('000056788765', f'-{R} 1,500.00')], total=f'{R} 2,09,000.25')
# The Term Deposits card on top of the savings rows: the list has not caught up with the tab yet.
write('mobile', 'accounts-stale.html', summary('TRD', 'colorTd', 2, SB_TOTAL, SB))

TD = [td_row('000012341111-1', f'{R} 1,00,000.00', f'{R} 1,07,500.00', '31 Mar 2027'),
      td_row('000056782222-2', f'{R} 50,000.00', f'{R} 56,000.00', '15 Jun 2028')]
TD_TOTAL = f'{R} 1,50,000.00'


def deposits(name, items=None, count=2, total=TD_TOTAL):
    write('mobile', name, summary('TRD', 'colorTd', count, total, TD if items is None else items))


deposits('deposits.html')
deposits('deposits-mismatch.html', total=f'{R} 1,50,000.01')
deposits('deposits-count.html', count=3)
deposits('deposits-bad-date.html', items=[td_row('000012341111-1', f'{R} 1,00,000.00', f'{R} 1,07,500.00', '31 Feb 2027'), TD[1]])
deposits('deposits-no-suffix.html', items=[td_row('000012341111', f'{R} 1,00,000.00', f'{R} 1,07,500.00', '31 Mar 2027'), TD[1]])
deposits('deposits-negative.html', items=[td_row('000012341111-1', f'-{R} 1,00,000.00', f'{R} 1,07,500.00', '31 Mar 2027'), TD[1]],
         total=f'-{R} 50,000.00')
deposits('deposits-duplicate.html', items=[TD[0], td_row('000099991111-3', f'{R} 50,000.00', f'{R} 56,000.00', '15 Jun 2028')])
# The savings rows under the Term Deposits card: not deposits.
write('mobile', 'deposits-stale.html', summary('TRD', 'colorTd', 2, SB_TOTAL, SB))
# No term deposit: the card gives way to Canara's own "There is no active ..." line, and no row.
write('mobile', 'deposits-none.html', summary('TRD', 'colorTd', 0, f'{R} 0.00', [], no_card=True))

# The landing page with each notice a visit may draw over it.
write('mobile', 'landing-app-qr.html', landing(shown=APP_SHOWN))
write('mobile', 'landing-password.html', landing(shown=PASSWORD_SHOWN))
write('mobile', 'landing-other-notice.html', landing(shown=OFFER_SHOWN))
# Two notices shown at once: not the one the reader knows, so it taps neither.
write('mobile', 'landing-two-notices.html', landing(shown=APP_SHOWN + OFFER_SHOWN))

# The pages every engine run serves, lean: the login page, My Net Worth with no notice over it, the
# open menu with its Accounts & Services group alone, and the page after Logout.
write('mobile', 'login.html', login_page())
write('mobile', 'home.html', landing())
write('mobile', 'menu.html', menu_page(lean=True))
write('mobile', 'logged-out.html', logged_out())

for folder in ('synthetic', 'mobile'):
    names = sorted(f for f in os.listdir(os.path.join(HERE, folder)) if f.endswith('.html'))
    size = sum(os.path.getsize(os.path.join(HERE, folder, f)) for f in names)
    print(f'wrote {len(names)} pages to {folder}/ ({size // 1024} KB)')
