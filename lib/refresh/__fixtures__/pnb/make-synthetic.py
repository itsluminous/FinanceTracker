#!/usr/bin/env python3
"""
Writes the pages in pnb/synthetic: HAND-WRITTEN HTML in the shape of PNB's own pages (the tags,
ids, classes, table layout and button names kupraki's capture showed on 2026-12-06 and
2026-12-07), with made-up owner, account numbers and dates. No saved PNB page and no value from
one is in this folder: PNB's pages never go into git (kupraki, 2026-12-17). They are checked only
on kupraki's machine, by pnb-capture.local.test.ts.

These are the pages the reader meets AFTER the User ID page, plus the landing and User ID pages
two committed tests read: the blocker check in dom-rendered.test.ts, and the control case of
pnb-maintenance-redirect.test.ts. The step-by-step login and read flow has its own pages in
pnb/desktop and pnb/mobile (hand-written from automation/recordings/PNB.py); these ones carry
PNB's fuller markup instead: the mega menu whose panels open on CSS :hover only, the one
page-wide <form>, and the Account Summary table with its per-row pull-down.

Amounts, dates and account numbers here are made up, as the ones on PNB's saved pages are: the
capture's scrub left their shape and replaced what they said. A read of these pages yields
holdings; a test that wants other values rewrites the page in memory first (PnbScenario.editLoggedInPage).

Run it from this folder (or anywhere; paths are taken from this file):
  python3 lib/refresh/__fixtures__/pnb/make-synthetic.py
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'synthetic')

NOTE = '<!-- SYNTHETIC: hand-written in the shape of a PNB page; not a saved PNB page -->'
OWNER = 'TEST USER'
# Made-up account numbers in PNB's shapes: 16 digits for an operative account, and the "DP" form
# the summary and the details page show for a Term Deposit. Every run of digits starts with 0.
SAVINGS = [('0000000000001111', '2,50,000.00'), ('0000000000002222', '75,000.50')]
DEPOSITS = [('000000DP00003333', '1,00,000.00'), ('000000DP00004444', '3,00,000.00')]
# The Term Deposit details page: one page serves both rows, so it names the first one's deposit.
FD_NUMBER, FD_AMOUNT, FD_MATURITY, FD_RATE = DEPOSITS[0][0], '1,00,000.00', '31/12/27', '7.10'

# PNB's menu panels are drawn only while the pointer is over their top item; the engine has no
# hover, so the Account Summary item is in the page but never drawn (the reader follows its link).
MENU_CSS = """<style>
.mega-menu .sub-container { display: none; position: absolute; }
.mega-menu li:hover .sub-container { display: block; }
.mega-menu .sub-menu { list-style: none; }
</style>"""


def head(title, css=''):
    return (f'{NOTE}\n<!doctype html>\n<html><head><meta charset="utf-8"><title>{title}</title>\n'
            f'<link rel="stylesheet" type="text/css" href="L001/consumer/theme/new_style.css">\n{css}</head>\n')


def menu(token=None):
    """
    PNB's mega menu. `token` is the bwayparam every menu link carries on a logged-in page; without
    one each link gets a name of its own, as the menu fragment's links do.
    """
    def href(link_id):
        return f'Finacle?bwayparam={token}' if token else f'Finacle?bwayparam=TOKEN-{link_id}'

    def item(n, suffix, label):
        link_id = f'Account-Details_{suffix}'
        return f'<li id="IL_Account-Details_{n}"><a href="{href(link_id)}" id="{link_id}">{label}</a></li>'

    def top(top_id, label, panel='', link=False):
        target = href(top_id) if link else 'javascript:void(0);'
        return (f'<li id="parent_{top_id}"><a class="dc-mega" href="{target}" id="{top_id}" '
                f'name="HREF_{label}">{label}</a><div class="sub-container mega" id="div_{top_id}">{panel}</div></li>')

    accounts = ('<div id="wrapper_Manage_Accounts" class="sub" style="width:600px;"><div class="mega-menu-list-wrapper">'
                '<ul id="UL_Manage_Accounts">'
                '<li id="IL_Manage_Accounts_1" class="mega-unit mega-hdr">'
                '<a class="mega-hdr-a" href="javascript:void(0);" id="Account-Details">Account Details</a>'
                '<ul class="sub-menu">'
                + item(1, 'Account-Summary', 'Account Summary')
                + item(2, 'Deposit-Accounts', 'Deposit Accounts')
                + item(3, 'Operative-Accounts', 'Operative Accounts')
                + '</ul></li></ul></div></div>')
    # PNB repeats id="header" on the page banner and on the menu; kept as the page has it.
    return ('<div id="menuNav" role="navigation"><div id="header"><div class="header-nav">\n'
            '<div id="mega_menu" class="mega-menu" style="height:40px;">\n<ul class="menu" id="menuList">\n'
            + top('Dashboard', 'Dashboard', link=True) + '\n'
            + top('Manage_Accounts', 'Manage Accounts', accounts) + '\n'
            + top('Transactions', 'Transactions') + '\n'
            + top('Personal_Settings', 'Personal Settings') + '\n'
            + '</ul></div></div></div>\n')


def banner(logout=True):
    """The page banner. Its Logout link is the only one the reader ever follows."""
    out = ('<div id="header" role="banner"><div id="header-main" class="header-main">\n'
           '<div id="logo-PNB" class="logo_1Pnb" role="banner">Punjab National Bank</div>\n')
    if logout:
        out += ('<div class="headerSubsecRight"><p class="headerRow">'
                '<span class="headerRowsetLeft"><span class="null" id="span_HREF_Logout" title="Logout">'
                '<a href="Finacle?bwayparam=TOKEN" title="Logout" id="HREF_Logout" name="HREF_HREF_Logout" '
                'class="formbtn_headerside4">Logout</a></span></span></p></div>\n')
    return out + '</div></div>\n'


def logged_in(title, body, logout=True):
    """A logged-in page: one page-wide <form> around the banner, the menu and the content."""
    return (head(title, MENU_CSS) + '<body id="pnbBody" style="font-size: 0.95em;">\n'
            '<form name="AccountSummaryFG" action="Finacle?bwayparam=TOKEN" method="post" autocomplete="off">\n'
            + banner(logout) + menu('TOKEN') + '<div id="main" role="main">\n' + body
            + '</div>\n</form>\n</body></html>\n')


def pulldown(number):
    """An operative row's account number with the per-row menu PNB hangs under it."""
    return ('<div class="menuPullDownHead">' + number + '<span class="menuArrowImageDown"></span>'
            '<div class="menuChoices"><ul>'
            '<li><a href="Finacle?bwayparam=TOKEN">Detailed Statement</a></li>'
            '<li><a href="Finacle?bwayparam=TOKEN">View nominee details</a></li>'
            '</ul></div></div>')


def summary_row(i, number, amount, kind, name, operative):
    """One Account Summary row. `operative` picks the pull-down head over the plain deposit number."""
    stripe = 'listwhiterow' if i % 2 == 0 else 'listgreyrow'
    first = pulldown(number) if operative else f'<span class="searchsimpletext" id="HREF_AccountSummaryFG.ACCOUNT_DISPLAY_NAME_ARRAY[{i}]">{number}</span>'
    return (f'<tr id="{i}" class="{stripe}">\n'
            f'<td><input type="radio" name="AccountSummaryFG.SELECTED_INDEX" id="AccountSummaryFG.SELECTED_INDEX" value="{i}" class="absmiddle"></td>\n'
            f'<td class="listgreyrowtxtleftline">{first}</td>\n'
            f'<td class="listgreyrowtxtleftline"><a href="Finacle?bwayparam=TOKEN" title="View account details" '
            f'id="HREF_AccountSummaryFG.ACCOUNT_NAME_ARRAY[{i}]" name="HREF_AccountSummaryFG.ACCOUNT_NAME_ARRAY[{i}]" class="bluelink">{name}</a></td>\n'
            f'<td class="listgreyrowtxtleftline"><span class="searchsimpletext" id="AccountSummaryFG.ACCOUNT_TYPE_ARRAY[{i}]">{kind}</span></td>\n'
            f'<td class="listgreyrowtxtleftline"><span class="searchsimpletext" id="AccountSummaryFG.CURRENCY_ARRAY[{i}]">INR</span></td>\n'
            f'<td class="amountrightalign"><span class="searchsimpletext" id="HREF_AccountSummaryFG.BALANCE_ARRAY[{i}]">{amount} Cr.</span></td>\n'
            '</tr>\n')


def account_summary():
    head_cells = ''.join(f'<th width="" class="listboldtxtwithline"><span><span class="tableheader_nosort" title="{h}">{h}</span></span></th>'
                         for h in ['Account Number', 'Name', 'Account Type', 'Currency', 'Balance'])
    rows = ''.join(summary_row(i, n, a, 'Savings', OWNER, True) for i, (n, a) in enumerate(SAVINGS))
    rows += ''.join(summary_row(i + len(SAVINGS), n, a, 'Term Deposit', OWNER, False) for i, (n, a) in enumerate(DEPOSITS))
    return logged_in('PNB', (
        '<h2 class="pageheading">Account Summary</h2>\n'
        '<div class="tableoverflowwrapper">\n'
        '<table width="" summary="Account Summary" id="SummaryList">\n<tbody>\n'
        f'<tr class="gradientbgonelinewithouttxt"><th class="slno"><span><span class="tableheader_nosort" title="Select">Select</span></span></th>{head_cells}</tr>\n'
        '<tr><td colspan="6" class="linesbg" role="presentation"></td></tr>\n'
        f'{rows}'
        '</tbody>\n</table>\n</div>\n'))


def term_deposit_details():
    """A Term Deposit's details, opened from its summary row. Its Back returns to the summary."""
    def field(label, output_id, value):
        return (f'<p class="loginrow"><span class="querytextleft">{label}</span>'
                f'<span class="querytextright"><span class="searchsimpletext" id="{output_id}">{value}</span></span></p>\n')

    return logged_in('PNB', (
        '<h2 id="TermDepositDetails.Header" class="pageheading">Term Deposit Details - '
        f'<span class="searchsimpletext" id="HREF_actIDOutput">{FD_NUMBER}</span></h2>\n'
        + field('Deposit Amount', 'HREF_depositAmountOutput', f'INR {FD_AMOUNT}')
        + field('Maturity Date', 'HREF_maturityDateOutput', FD_MATURITY)
        + field('Rate of Interest', 'HREF_rateOutput', FD_RATE)
        + '<p><span class="HW_formbtn"><input type="Submit" name="Action.BACK" class="formbtn" id="BACK" value="Back"></span></p>\n'))


def logged_out():
    """
    The page after Logout: no menu and no Logout link of its own, and a table of the session's
    activity whose rows carry PNB's stripe classes but none of its account-summary ids.
    """
    rows = ''.join(f'<tr id="{i}" class="{"listwhiterow" if i % 2 == 0 else "listgreyrow"}">'
                   f'<td class="listgreyrowtxtleftline"><span class="searchsimpletext" id="HREF_ActivityList.ACTIVITY_ARRAY[{i}]">{what}</span></td>'
                   f'<td class="listgreyrowtxtleftline"><span class="searchsimpletext" id="HREF_ActivityList.TIME_ARRAY[{i}]">2027-01-01 1{i}:00</span></td></tr>\n'
                   for i, what in enumerate(['Account Details - Account Summary', 'Logout']))
    return (head('PNB') + '<body id="pnbBody" style="font-size: 0.95em;">\n'
            '<form name="AuthenticationFG" action="AuthenticationController" method="post" autocomplete="off">\n'
            + banner(logout=False)
            + '<div class="section_fourlinbrd_activity">\n<h3 class="notopborder listingcol">List of activities</h3>\n'
            '<div class="tableoverflowwrapper"><table width="" summary="Activity"><tbody>\n'
            '<tr class="gradientbgonelinewithouttxt"><th class="listboldtxtwithlineyellow"><span>Activity</span></th>'
            '<th class="listboldtxtwithlineyellowwithleftline"><span>Time</span></th></tr>\n'
            f'{rows}'
            '</tbody></table></div>\n'
            '<p class="simpletext">You have logged out. Thank you for banking with us.</p>\n'
            '</div>\n</form>\n</body></html>\n')


def menu_fragment():
    """
    PNB's menu bar on its own, as kupraki copied it from the logged-in dashboard: each link names
    itself in place of the session token, so the Account Summary link has an address a test can
    answer. The panels are drawn on :hover only, so the engine follows that link, never clicks it.
    """
    return (head('PNB E-Banking', MENU_CSS) + '<body>\n' + menu() + '</body></html>\n')


def login_userid():
    """
    The User ID page: PNB asks for the User ID on its own, and its Continue stays disabled until
    the page's own script sees something in the field.
    """
    return (head('PNB E-Banking:Existing users login') + '<body id="pnbBody" style="font-size: 0.95em;">\n'
            '<form name="AuthenticationFG" action="AuthenticationController" method="post" autocomplete="off">\n'
            + banner(logout=False)
            + '<input type="hidden" name="AuthenticationFG.DEVICE_PRINT" id="AuthenticationFG.DEVICE_PRINT">\n'
            '<div class="login_user_container"><div class="centered_1"><div class="inner">\n'
            '<div class="topboxcontainer" id="Section1">\n'
            '<div class="loginheadertextsize">Existing users login</div>\n'
            '<div class="width50percent_left_login1">\n'
            '<p class="loginrow"><span>'
            '<label for="AuthenticationFG.USER_PRINCIPAL" id="UserId_Text" class="simpletextlog_login1">User ID :<span class="redstar">*</span></label>'
            '</span><span><span class="labelColumn">'
            '<input type="text" name="AuthenticationFG.USER_PRINCIPAL" title="User Id" maxlength="30" '
            'class="querytextboxmediumpnb_login_username type_UserPrincipal" id="AuthenticationFG.USER_PRINCIPAL">'
            '</span></span></p>\n'
            '<p class="loginrow"><span class="simpletext"><a href="AuthenticationController" title="Know Your User ID" '
            'id="Caption_KnowYourUserId" name="HREF_Caption_KnowYourUserId" class="strjava2">Know Your User ID</a></span></p>\n'
            '</div>\n<div class="width50percent_right">\n'
            '<p class="loginrow"><img src="L001/consumer/images/Login_pic.png" alt="Login Image" title="Login Image" class="loginpic1_1" border="0"></p>\n'
            '</div>\n'
            '<p class="loginrow"><span><input type="Submit" name="Action.STU_VALIDATE_CREDENTIALS" '
            'class="loginpage_btn_login1" id="STU_VALIDATE_CREDENTIALS" value="Continue" title="Continue" disabled=""></span></p>\n'
            '</div>\n</div></div></div>\n</form>\n</body></html>\n')


def landing():
    """
    The landing page (ibanking.pnb.bank.in). It has no login of its own: two of its links open the
    Retail login, and the phone layout draws only one of them.
    """
    login_url = ('https://iretail.pnb.bank.in/corp/AuthenticationController?FORMSGROUP_ID__=AuthenticationFG'
                 '&amp;__START_TRAN_FLAG__=Y&amp;__FG_BUTTONS__=LOAD&amp;ACTION.LOAD=Y'
                 '&amp;AuthenticationFG.LOGIN_FLAG=1&amp;BANK_ID=024')
    return (head('Punjab National Bank- Internet Banking Login')
            + '<body>\n<div class="headercontainer"><div class="midcontainer"><div class="logo">Punjab National Bank</div></div></div>\n'
            '<div class="midcontainer">\n'
            f'<h3 class="net-banking"><a href="{login_url}" title="Internet Banking" target="_blank" rel="noopener">Retail Internet Banking</a></h3>\n'
            '<h3 class="net-banking"><a href="https://ibanking.pnb.bank.in/corp/CorporateAuthenticationController" '
            'title="Corporate Internet Banking" target="_blank" rel="noopener">Corporate Internet Banking</a></h3>\n'
            f'<div class="greenPin"><a class="greenPinLink" href="{login_url}" title="Internet Banking">Manage Debit Card</a></div>\n'
            '</div>\n</body></html>\n')


PAGES = {
    'landing.html': landing(),
    'login-userid.html': login_userid(),
    'home-menu.html': menu_fragment(),
    'logged-in-landing.html': logged_in('PNB', '<h2 class="pageheading">Welcome</h2>\n<p class="loginrow">Last login time: 01/01/27 10:00 AM IST</p>\n'),
    'logged-in-account-summary.html': account_summary(),
    'logged-in-term-deposit-details.html': term_deposit_details(),
    'logged-in-logged-out.html': logged_out(),
}

os.makedirs(OUT, exist_ok=True)
for name, html in PAGES.items():
    with open(os.path.join(OUT, name), 'w') as f:
        f.write(html)
print(f'wrote {len(PAGES)} pages to {os.path.relpath(OUT, os.getcwd())}')
