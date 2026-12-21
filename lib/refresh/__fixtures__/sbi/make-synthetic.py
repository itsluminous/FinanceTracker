#!/usr/bin/env python3
"""
Writes the SBI fixture pages: hand-written HTML in the shape of YONO SBI's pages (the tags, ids,
classes, attributes, table layout and button labels the reader in adapters/sbi.ts depends on), with
a made-up owner, accounts, ownerships, amounts, counts and dates. No real page and no value from one
is in this folder: real pages never go into git. They are checked only on kupraki's machine, by
sbi-capture.local.test.ts.

It reads no file. It writes two folders beside itself:

  synthetic/  the pages of one visit, in the state SBI's own pages were first captured in: every
              amount and count reads 0 (so a read of them is refused), one row per open section.
  desktop/    the one-view page with made-up rows in its open section, and the pages for the cases
              a visit does not show: a session dialog, a password prompt, a spinner, the phone menu
              open, and a page that is not SBI's app at all.

Run from this folder: python3 make-synthetic.py
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
RUPEE = '\u20b9'


def write(folder, name, html):
    os.makedirs(os.path.join(HERE, folder), exist_ok=True)
    with open(os.path.join(HERE, folder, name), 'w', encoding='utf-8') as f:
        f.write(html)


HEAD = '''<!DOCTYPE html>
<html lang="en"><head>
<meta charset="utf-8">
<title>YONO SBI</title>
<meta name="viewport" content="width=device-width, initial-scale=1">
</head>
<body>
'''
FOOT = '''<div class="cdk-live-announcer-element cdk-visually-hidden" aria-atomic="true" aria-live="polite"></div>
</body></html>
'''


def mat_button(label, kind='secondary', extra=''):
    """A YONO button: dff-button wraps three divs around Angular Material's button."""
    return (f'<div><div><div><button mat-flat-button="" class="mdc-button mat-mdc-button-base mdc-button--unelevated mat-mdc-unelevated-button {kind} medium mat-unthemed"{extra} style="border-radius: 24px;">'
            f'<span class="mat-mdc-button-persistent-ripple mdc-button__ripple"></span><span class="mdc-button__label"> {label} </span>'
            '<span class="mat-focus-indicator"></span><span class="mat-mdc-button-touch-target"></span></button></div></div></div>')


# ---- the login page -------------------------------------------------------------------------

def field(label, input_attrs):
    """One Angular Material text field. Angular numbers the input ids; the reader uses aria-label."""
    return f'''<dff-inputfield><span><mat-form-field class="mat-mdc-form-field mat-mdc-form-field-type-mat-input mat-form-field-appearance-fill mat-primary ng-untouched ng-pristine ng-invalid">
<div class="mat-mdc-text-field-wrapper mdc-text-field mdc-text-field--filled"><div class="mat-mdc-form-field-flex"><div class="mat-mdc-form-field-infix">
<label matformfieldfloatinglabel="" class="mdc-floating-label mat-mdc-floating-label"><mat-label>{label}</mat-label></label>
<input matinput="" value="" class="mat-mdc-input-element mat-mdc-form-field-input-control mdc-text-field__input ng-untouched ng-pristine ng-invalid" aria-invalid="false" aria-required="true" {input_attrs}>
</div></div></div>
</mat-form-field></span></dff-inputfield>'''


def hidden_dialogue(dom_id, heading, body, buttons):
    """A registration popup that is not showing: a closed <dialog> SBI keeps in the page."""
    actions = ''.join(f'<dff-button>{mat_button(b, "primary")}</dff-button>' for b in buttons)
    return f'''<app-registration-popup><dff-dialogue id="{dom_id}"><div id="overlay"></div>
<dialog aria-modal="true" aria-labelledby="dialogue_heading" aria-describedby="dialogue_desc" class="dialogue-container" style="display: none;">
<div class="content-container"><div class="content">
<div class="header py-3"><button tabindex="0" class="close" aria-label="Close" style="display: none;"><img src="assets/close.svg" class="col-1 close" alt="Close"></button></div>
<div tabindex="0" id="dialogue_desc" class="description"><div class="dialog-header"> {heading} </div><div class="dialogue-content bp-form"> {body} </div></div>
<div class="btn-container">{actions}</div>
</div></div>
</dialog></dff-dialogue></app-registration-popup>
'''


OTP_BOX = '<input maxlength="1" autocomplete="off" id="{id}" otp-index="{i}" type="text" inputmode="numeric" class="input-value input-value-otp{more} ng-untouched ng-pristine ng-valid" style="background: none;">'

# The OTP step is a dialog drawn over the same login page: six one-digit boxes.
OTP_DIALOG = '''<dff-mpin-dialog><div id="overlay"></div>
<div role="dialog" aria-modal="true" aria-labelledby="dialogue_heading" class="dialogue-container" style="display: block;">
<div role="document" class="content-container otp-mpin-modal-container"><div class="otp-mpin-form">
<div class="otp-header"><div class="header"><h5 tabindex="0" class="col-12 mpinHeader"> Hi TEST USER </h5>
<p tabindex="0" id="dialogue_heading" class="subheading mpinSubHeader"><span> An OTP has been sent to your registered mobile number +00 ***** ***00 </span><span class="subhead_mail"></span></p></div>
<div class="close-btn"><button class="close" aria-label="Close"><img src="assets/close.svg" alt="Close"></button></div></div>
<div bodycontent="" class="mpin-section"><dff-mpin><div class="black_pin container">
<div class="row mpinType"><label for="otp0" class="visually-hidden">OTP</label>
<div class="col col-10 p-0">
''' + '\n'.join(OTP_BOX.format(id=f'otp{i}', i=i, more='' if i == 0 else ' not-first-child') for i in range(6)) + '''
</div>
<div class="col center-align"><mat-icon role="img" aria-hidden="false" tabindex="0" class="mat-icon notranslate eye-open cp material-icons mat-ligature-font mat-icon-no-color" aria-label="Show icon" data-mat-icon-type="font">visibility</mat-icon></div></div>
<div class="row"><div class="col p-0"><div tabindex="0" class="d-inline disabled"> Resend OTP </div><div class="d-inline p-1 resend-timer"> 00s </div></div></div>
</div></dff-mpin></div>
<div class="submitOtp"><dff-button tabindex="0" class="disabledBtn">''' + mat_button('Proceed', 'disabled otp-submit-btn large', ' disabled="true"') + '''</dff-button></div>
</div></div>
</div>
</dff-mpin-dialog>
'''


def login(otp=False):
    """/registration/welcome: Username, Password, CAPTCHA and Login; with `otp`, the OTP dialog over it."""
    return HEAD + '''<app-root ng-version="0.0.0"><router-outlet></router-outlet>
<app-registration>
<app-registration-header>
<div role="application" class="header-container p-0">
<nav aria-label="Top" class="top-row d-xl-block d-sm-block d-md-block navbar-expand-md d-none"><div class="container-xxl"><div class="row">
<div class="d-flex col-sm-4 p-0 personal-bank"><button type="button" role="tab" tabindex="0" class="top-row-left activebutton" aria-label="Personal Banking"> Personal Banking </button></div>
<div class="col-xl-6 col-sm-7 p-0 rightSideSection justify-content-around align-items-center desk"><a href="#mainContent" class="top-row-text cursor-pointer main-content-link" tabindex="0" aria-label="Skip to main content"> Skip to main content </a></div>
</div></div></nav>
</div>
<div class="hamburger-menu d-xl-none p-2">
<div class="d-flex justify-content-between"><div class="hamburger-icon ms-2"><img src="assets/menu.svg" alt="menu" type="button" data-bs-toggle="offcanvas" data-bs-target="#offcanvasWithBackdrop" aria-controls="offcanvasWithBackdrop" tabindex="0"></div>
<div class="hamburger-SBIlogo ms-4"><img loading="lazy" alt="logo" class="mx-auto ImageIcon" src="assets/logo.svg"></div></div>
<div tabindex="-1" id="offcanvasWithBackdrop" aria-labelledby="offcanvasLabel" class="offcanvas offcanvas-start">
<div class="offcanvas-header d-flex justify-content-between"><img src="assets/close.svg" alt="close" data-bs-dismiss="offcanvas" aria-label="Close" class="text-reset" tabindex="0"></div>
<div class="main-body-content"><div class="menu-item"> Personal Banking </div><div class="menu-item"> Get Help </div></div>
</div>
</div>
</app-registration-header>
<main id="mainContent" tabindex="-1"><div class="savings-container"><div class="pre-login-routes"><router-outlet></router-outlet>
<app-welcome-login><div class="bgImageLogin"><div class="bgImageLoginBottom"><div class="bgImageLoginWave">
<div class="custom-container container-xxl pt-4"><div class="container-fluid"><div class="row">
<div class="col-md-6"><div class="border_hello"><p class="header-1"> Welcome to YONO SBI </p></div></div>
<div class="col-12 col-md-5 p-0 login-registration-container">
<button type="button" id="usernameTabBtn" class="tablink activetab" tabindex="0" aria-label="Username / Password"><span class="tabText"> Username / Password </span></button>
<div id="usernameTab" class="tabcontent" style="display: block;">
<form novalidate="" class="ng-untouched ng-pristine ng-invalid">
<div class="mx-1 row"><div class="col-12">
''' + field('Username', 'type="text" autocomplete="off" aria-label="UserName" id="mat-input-0"') + '''
<div class="mt-2"><a tabindex="0" class="mx-2 mb-4 link-purple" aria-label="Forgot Username"> Forgot Username? </a></div>
</div></div>
<div class="mx-1 px-1 mt-4 mb-2 row"><div class="col-12">
<app-virtual-keyboard class="position-relative"><div class="form-group"><div class="input-group">
''' + field('Password', 'type="password" id="mat-input-1"') + '''
<div class="input-group-append"><button type="button" class="btn btn-outline-secondary" aria-label="Virtual Keyboard"><span class="material-icons"></span></button></div>
</div></div></app-virtual-keyboard>
<div class="mt-2"><a tabindex="0" class="mx-1 mb-4 link-purple" aria-label="Forgot Password"> Forgot Password? </a></div>
</div></div>
<div class="mx-1 px-0 mt-4 mb-2 row"><div class="col-12">
<app-captcha-input><div class="main-container"><div class="row">
<div class="col-md-7 col-7 self-end"><div class="input-container">
''' + field('Enter Captcha', 'type="text" autocomplete="off" aria-label="enterCaptchaLabel" id="mat-input-2"') + '''
</div></div>
<div class="col-md-5 col-5"><div class="captcha-container"><div class="captcha-box"><span><img alt="captcha" class="w-100 font-16" src="data:image/png;base64,SYNTHETIC"></span></div>
<div class="audio-refresh-buttons"><button type="button" class="iconbtn"><img src="assets/audio.svg" alt="Audio captcha" class="check-mark"></button><button type="button" class="iconbtn"><img src="assets/refresh.svg" alt="refresh" class="check-mark"></button></div></div></div>
</div></div></app-captcha-input>
</div></div>
<div class="mx-1 px-1 mt-4 mb-2 row"><div class="col-12 mt-3"><button type="button" disabled="" class="login-button-invalid"> Login </button></div>
<div class="col-12"><span class="d-flex justify-content-end mt-2"><a tabindex="0" class="link-purple"> Lock/Unlock User </a></span></div></div>
</form>
''' + (OTP_DIALOG if otp else '') + '''<div id="secureCodeTab" class="tabcontent" style="display: none;"><app-yono-secure-code><div>
<form novalidate="" class="mt-5 ng-untouched ng-pristine ng-invalid"><div class="container">
<div class="row"><div class="col-12"><app-intl-mobile-input><div class="mob-num-input"><label for="mobileField" id="mobileLabel" class="mobile-label"> Mobile Number </label>
<input type="text" name="Mobile Number" id="mobileField" class="form-control ng-untouched ng-pristine ng-invalid" maxlength="10"></div></app-intl-mobile-input></div></div>
<div class="row pt-4 mt-4"><div class="col-12 px-0"><button type="submit" class="purple-lg-btn" disabled=""> Proceed </button></div></div>
</div></form>
</div></app-yono-secure-code></div>
</div>
</div>
</div></div></div>
</div></div>
''' + hidden_dialogue('errorPopup', 'Sorry!', 'Message', ['EXIT']) + '''<dialog tabindex="-1" aria-labelledby="passwordModalTitle" aria-hidden="true" class="modal fade bd-example-modal-lg">
<div class="modal-dialog modal-lg"><div class="modal-content">
<div class="modal-body"><h5 id="passwordModalTitle" class="mo-title mb-3"></h5><h6 class="mo-desctext-center"></h6></div>
<div class="modal-footer border-0"><button type="button" class="btn secondary mr-3"> Do it later </button><button type="button" class="btn primary"> Change Password </button></div>
</div></div>
</dialog>
</div></app-welcome-login>
</div></div></main>
''' + hidden_dialogue('exitPopup', 'Are you sure you want to exit?', 'If you exit, you will have to start the registration process again.', ['YES', 'NO']) + '''</app-registration>
</app-root>
''' + FOOT


# ---- the logged-in shell: header, phone menu, footer ----------------------------------------

MENU_ITEMS = ['Overview', 'Accounts', 'Payments', 'Deposits', 'Loans']


def header(menu_open=False, confirm=False):
    """
    app-latest-header: the wide-screen Logout button, the phone menu's icon and the menu itself
    (a Bootstrap offcanvas; open, it has the class "show" and is a dialog), and, with `confirm`,
    the "Are you sure you want to logout?" dialog.
    """
    shown = ' show" role="dialog" aria-modal="true' if menu_open else ''
    links = ''.join(f'<ul class="navbar-nav"><div class="linkitem"><li class="nav-item dropdown"><a data-bs-toggle="dropdown" aria-expanded="false" class="nav-link menu-header-text" tabindex="0" aria-label="{m}"> {m} </a></li></div></ul>' for m in MENU_ITEMS)
    items = ''.join(f'<div class="accordion-item" data-bs-dismiss=""><h2 class="accordion-header" tabindex="0"> {m} </h2></div>' for m in MENU_ITEMS)
    popup = '''<app-logout-popup2><dff-modal><div id="overlay"></div>
<div role="dialog" aria-modal="true" tabindex="0" aria-labelledby="dialogue_heading" class="dialogue-container" style="display: flex;">
<div role="document" class="content-container">
<div class="container logout-section"><div><label for="" class="logout row mx-1 custom-mt-40"> Logout </label></div>
<div class="custom-mt-40"><div class="col-12 col-sm-6 col-lg-6"><p class="subtext"> Are you sure you want to logout? </p></div></div></div>
<div id="divider"></div>
<div class="container p-2"><div class="d-flex flex-wrap-reverse footer-btns">
<dff-button tabindex="0" aria-label="allow" class="p-2">''' + mat_button('Yes, go ahead') + '''</dff-button>
<dff-button tabindex="0" aria-label="deny" class="p-2 mx-1">''' + mat_button('No, Cancel', 'primary') + '''</dff-button>
</div></div>
<button type="button" class="close" aria-label="Close"><img src="assets/close.svg" alt="Close"></button>
</div>
</div>
</dff-modal></app-logout-popup2>
''' if confirm else ''
    return f'''<app-latest-header>
<div class="top-navbar-container navbar-expand-md d-none d-md-block"><nav aria-label="Top" class="navbar custom-navbar navbar-expand-md d-md-block container-xxl">
<div id="topNavbar" class="customClassHeader collapse navbar-collapse justify-content-between px-1">
<div class="d-flex gap-1 justify-content-center align-items-end"><button type="button" class="customNavbar-nav navbar-nav d-none d-xl-block activeBackTop" tabindex="0" aria-label="Banking"><div class="d-flex top-navbar-icons-animation"><a class="custom-nav-item nav-item nav-link activeLinkColor"> Banking </a></div></button></div>
<div class="otherOptions"><a class="support" aria-label="Get Help" tabindex="0"> Get Help </a>
<button type="button" class="logout"> Logout </button></div>
</div>
</nav></div>
<nav aria-label="Main" class="navbar navbar-expand-lg d-none d-xl-block"><div class="container-xxl">
<div class="bottom-col-left col-auto p-0 col-lg-2 logo-container"><img loading="lazy" class="header-logo" src="assets/logo.svg" alt="Logo"></div>
<div id="mainNavbar" class="custom-navbar2 collapse navbar-collapse col-lg-8"><div class="linksbottom" style="display: flex; height: 48px;">{links}</div></div>
</div></nav>
<div class="hamburger-menu d-xl-none">
<div class="hamburger-icon"><img loading="lazy" alt="menu" type="button" data-bs-toggle="offcanvas" data-bs-target="#offcanvasWithBackdrop" aria-controls="offcanvasWithBackdrop" src="assets/menu.svg"></div>
<div class="hamburger-SBIlogo"><img loading="lazy" alt="logo" src="assets/logo.svg"></div>
<div class="notification-search"><button type="button" class="notification header-icon-btn"><img loading="lazy" alt="notification" src="assets/bell.svg" tabindex="0"></button>
<div class="position-relative md-1 tablet-initials" tabindex="0"><span class="profileWithout" aria-hidden="true"> TU </span></div></div>
<div tabindex="-1" id="offcanvasWithBackdrop" class="offcanvas offcanvas-start{shown}">
<div class="offcanvas-header d-flex justify-content-between"><img loading="lazy" alt="close" data-bs-dismiss="offcanvas" aria-label="Close" class="text-reset" src="assets/close.svg" tabindex="0"></div>
<div><div class="main-body-content">
<div data-bs-dismiss="offcanvas" class="user-profile d-flex justify-content-between align-items-center p-3 d-md-none d-lg-none" tabindex="0"><div class="profile-image-name"><div class="name-lastLogin d-flex flex-column"> TEST USER </div></div></div>
<div id="menuAccordion" class="accordion accordion-flush">{items}</div>
<div data-bs-dismiss="offcanvas" class="d-flex justify-content-between me-3" tabindex="0">
<div class="logoutMobile" style="padding: 12px 16px 12px 16px; margin: 0;"> Logout </div>
<img loading="lazy" alt="Logout" class="logoutMobile" src="assets/logout.svg">
</div>
<div class="support-language-font"><div data-bs-dismiss="offcanvas" class="support-mpbile" tabindex="0"> Get Help </div></div>
</div></div>
</div>
</div>
<div class="modal" tabindex="-1"><div class="none"></div></div>
<app-rinb-popup><app-authentication-failed></app-authentication-failed></app-rinb-popup>
<app-yono-lite-dialog><app-authentication-failed></app-authentication-failed></app-yono-lite-dialog>
{popup}</app-latest-header>
'''


# The popup that ends the session: its Skip is the last click of a logout.
FEEDBACK = '''<div class="end-state-popup-selector"><dff-modal><div id="overlay"></div>
<div role="dialog" aria-modal="true" tabindex="0" aria-labelledby="dialogue_heading" class="dialogue-container" style="display: flex;">
<div role="document" class="content-container">
<div id="rewardModal" class="d-flex endstate-popup justify-content-start gap-md-3 gap-lg-5 flex-wrap">
<div class="text-btn-section"><div class="text-section"><h3> Your Feedback Matters </h3><p> Would you like to share your feedback? </p></div>
<div class="btn-section"><div class="button-wrapper">
<button type="button" class="skip-button btn btn-outline-primary" aria-label="Skip"> Skip </button>
<button type="button" class="proceed-button btn btn-outline-primary" aria-label="Proceed"> Proceed </button>
</div></div></div>
</div>
<button type="button" class="close" aria-label="Close"><img src="assets/close.svg" alt="Close"></button>
</div>
</div>
</dff-modal></div>'''


def logged_in(main, menu_open=False, confirm=False, feedback=False, over_page=''):
    """A logged-in page: `main` under the header. `over_page` is markup drawn before the header."""
    return (HEAD + '<app-root ng-version="0.0.0"><router-outlet></router-outlet>\n<app-home><div><router-outlet></router-outlet>\n'
            + '<app-landing-page><div id="landing-page-container" class="landing-page-container">\n'
            + over_page + header(menu_open, confirm)
            + '<div><div id="post-login-main-content" tabindex="-1" style="margin-bottom: 4rem;"><router-outlet></router-outlet>\n' + main + '</div></div>\n'
            + '<app-footer-landing-page><footer><a href="#" target="_blank" rel="noopener"> About SBI </a><a href="#" target="_blank" rel="noopener"> Privacy Policy </a></footer></app-footer-landing-page>\n'
            + '<app-feedback-popup-end-state>' + (FEEDBACK if feedback else '') + '</app-feedback-popup-end-state>\n'
            + '</div></app-landing-page>\n<dff-session-timeout-alert></dff-session-timeout-alert>\n</div></app-home>\n</app-root>\n' + FOOT)


def home(phone=False):
    """/home/landingPage/homePage: the "View All Accounts" button. A phone gets the same markup; its story row differs."""
    if phone:
        stories = ''.join(f'<div class="circle-container"><div class="circle blue-border" tabindex="0"><img loading="lazy" src="assets/story.svg" alt="{s}"></div><p class="storyname"> {s} </p></div>'
                          for s in ['Download Statement', 'Check Your Credit Score'])
    else:
        stories = '<button type="button" class="right" tabindex="0"><mat-icon role="img" aria-hidden="false" aria-label="Next" class="mat-icon notranslate icon material-icons mat-ligature-font mat-icon-no-color" data-mat-icon-type="font">chevron_right</mat-icon></button>'
    return f'''<app-home-page><main><div class="container-xxl custom-conatiner"><div class="row custom-row">
<div class="col-lg-8 col-md-12">
<div class="salutation-box row pt-2 pb-4"><h2> Hello, TEST USER </h2></div>
<div aria-label="Relationship Overview Section" class="row"><div class="overview-card"><span> Total Balance </span><span> {RUPEE}XXXX.xx </span></div></div>
<div class="row"><div class="oneViewButtonLabel"><div class="oneViewButton">
<button type="button" class="m-2 btn proceed-btn-sections-small-remove" tabindex="0"><span> View All Accounts <img alt="One View Button" aria-hidden="true" class="one_view_icon" src="assets/one_view_arrow.svg"></span></button>
</div></div></div>
<div class="carousel-container mt-2">{stories}</div>
</div>
<div class="col-lg-4"><div class="row rightSide" style="position: relative;"></div></div>
</div></div></main></app-home-page>
'''


# ---- the one-view page ------------------------------------------------------------------------

CELL = 'mat-mdc-cell mdc-data-table__cell cdk-cell data-cell'
HEAD_CELL = 'mat-mdc-header-cell mdc-data-table__header-cell cdk-header-cell wrap-header'
# The ownership column's header carries a tooltip that spells the ownership words out.
OWNERSHIP_TIP = ('<div class="custom-position-txn" style="position: relative; display: inline-block;"><img src="assets/info.svg" alt="info" class="pe-1 info-icon">'
                 '<dff-tooltip><span class="tooltiptext bottom"><span role="tooltip"><span class="header isHeader"> Ownership description </span>'
                 '<span class="content isHeader"> OWN: You are the Primary Account Holder OWN &amp; JOIN: You are the Primary Account Holder of a joint account JOIN: You are a joint holder </span></span></span></dff-tooltip></div>')

# Each section's columns: (the name in SBI's mat-column-<name> class, the heading).
TXN_COLS = [('accountNumber', 'Account Number'), ('productCategory', 'Account Type'), ('branchName', 'Branch'), ('roi', 'ROI (%p.a.)'),
            ('modeOfOperation', 'Mode of Operation (Ownership) ' + OWNERSHIP_TIP), ('availableBalance', 'Balance'), ('action', '')]
DEPOSIT_COLS = [('accountNumber', 'Account Number'), ('accountType', 'Account Type'), ('branch', 'Branch'), ('modeOfOperation', 'Mode of Operation (Ownership) ' + OWNERSHIP_TIP),
                ('maturityDate', 'Maturity Date'), ('tenor', 'Tenor'), ('roi', 'ROI (%p.a.)'), ('currentValue', 'Principal Amount'), ('maturityValue', 'Maturity Amount'), ('action', '')]
LOAN_COLS = [('accountNumber', 'Account Number'), ('loantype', 'Loan Type'), ('brnchCd', 'Branch'), ('ownershipTyp', 'Ownership ' + OWNERSHIP_TIP),
             ('remainingTenure', 'Tenor (Remaining)'), ('roi', 'ROI (%p.a.)'), ('sanctionedamount', 'Sanctioned Amount/Limit'), ('osAmount', 'O/S Amount'), ('action', '')]


def mode(owner):
    """The ownership cell: how the account is operated, then SBI's ownership word."""
    how = 'Single' if owner in ('OWN', 'NOMINEE') else 'Joint'
    return f'<div class="d-flex flex-column"><div> {how} </div><div class="cifRel"> {owner} </div></div>'


def txn_row(number, kind, owner, amount):
    return {'accountNumber': number, 'productCategory': kind, 'branchName': 'EXAMPLE BRANCH', 'roi': '0.00', 'modeOfOperation': mode(owner), 'availableBalance': amount}


def fd_row(number, kind, owner, maturity, amount):
    return {'accountNumber': number, 'accountType': kind, 'branch': '00000', 'modeOfOperation': mode(owner), 'maturityDate': maturity, 'tenor': '000 Days', 'roi': '0.00',
            'currentValue': amount, 'maturityValue': amount}


def table(cols, rows):
    """Angular Material's table as YONO draws it: one tr.table-row per account."""
    head = ''.join(f'<th role="columnheader" mat-header-cell="" class="{HEAD_CELL} cdk-column-{c} mat-column-{c} header-cell"> {label} </th>\n' for c, label in cols)
    body = ''
    for row in rows:
        tds = ''
        for c, _ in cols:
            if c == 'accountNumber':
                inner = f'<span class="masked-row"><div class="acc-no-cls"><a> {row[c]} </a></div><img class="pointer" src="assets/visibility_on.svg" alt="visibility_on"></span>'
            elif c == 'action':
                inner = '<span><img alt="right_arrow" aria-label="right_arrow_icon" title="right_arrow_icon" class="action-icon" src="assets/right_arrow.svg"></span>'
            else:
                inner = f' {row[c]} '
            more = ' action-cell' if c == 'action' else ''
            tds += f'<td mat-cell="" class="{CELL} cdk-column-{c} mat-column-{c}{more}" role="cell" style="display: table-cell;">{inner}</td>\n'
        body += f'<tr role="row" mat-row="" class="mat-mdc-row mdc-data-table__row cdk-row table-row">\n{tds}</tr>\n'
    return f'''<app-card-data-table><table mat-table="" class="mat-mdc-table mdc-data-table__table cdk-table custom-table" role="table">
<thead role="rowgroup"><tr role="row" mat-header-row="" class="mat-mdc-header-row mdc-data-table__header-row cdk-header-row">
{head}</tr></thead>
<tbody role="rowgroup" class="mdc-data-table__content">
{body}</tbody>
<tfoot role="rowgroup" class="mat-mdc-table-sticky" style="display: none; bottom: 0px; z-index: 10;"></tfoot>
</table></app-card-data-table>
'''


def section(kind, label, cols, rows, count, total, is_open, action='', summary=''):
    """
    One accordion section of the one-view page. Its header shows the label, the row count as "(03)"
    and the total. Its body (the table) is in the page only while the section is open.
    """
    body = ''
    if is_open:
        # Deposits and Loans end in a button SBI labels aria-label="allow", like the logout dialog's.
        more = f'<div class="loan-footer"><span><dff-button aria-label="allow" class="{action[0]}">{mat_button(action[1])}</dff-button></span></div>\n' if action else ''
        body = (f'<div class="body">\n{table(cols, rows)}{more}<div class="dottedLine"></div>\n'
                f'<div class="bottom-div"><span class="bottom-div-text" tabindex="0"> {summary} </span><img class="bottom-div-icon" src="assets/download.svg" alt="Download"></div>\n</div>\n')
    state = 'header header-open' if is_open else 'header'
    return f'''<div class="section section-border-{kind}">
<div class="{state}" tabindex="0">
<div><div class="header-text-section"><span> {label} </span><span> ({count:02d})</span></div><p class="amount">{total}</p></div>
<div class="icon"><img class="inline-button" src="assets/chevron.svg" alt="Toggle"></div>
</div>
{body}</div>
'''


ZERO = RUPEE + '0.00'
# The rows of a page whose numbers all read 0: one account per section, header count (00).
ZERO_TXN = ([txn_row('XXXXXXX0000', 'Savings Account', 'OWN', ZERO)], 0, ZERO)
ZERO_FD = ([fd_row('XXXXXXX0000', 'Regular FD', 'OWN', '00-00-0000', ZERO)], 0, ZERO)
ZERO_LOAN = ([{'accountNumber': 'XXXXXXX0000', 'loantype': 'Personal Loan', 'brnchCd': '00000', 'ownershipTyp': 'OWN', 'remainingTenure': '00 Months', 'roi': '0.00',
               'sanctionedamount': RUPEE + '0', 'osAmount': RUPEE + '0'}], 0, ZERO)


def one_view(is_open=None, txn=ZERO_TXN, deposits=ZERO_FD, over_view=''):
    """
    /home/landingPage/oneViewStatement/one-view-statements: Transaction Accounts, Deposits, Loans.
    `is_open` names the one open section ('txn', 'deposit', 'loan') or none. `txn` and `deposits`
    are (rows, header count, header total). `over_view` is markup drawn just before the view.
    """
    return over_view + f'''<app-one-view><div><div class="container"><div>
<div class="breadcrum-items"><span tabindex="0" role="tab"><img src="assets/home.svg" alt="home-page" class="setPointer breadcrumbhome"></span><span class="overview_back_button" aria-label="One View"> View All Accounts </span></div>
<div class="subheading"> View All Accounts </div>
<div class="card">
{section('txn', 'Transaction Accounts', TXN_COLS, *txn, is_open == 'txn', summary='Transaction Account Summary')}{section('deposit', 'Deposits', DEPOSIT_COLS, *deposits, is_open == 'deposit', action=('create-deposit', 'Create Deposit +'), summary='Deposits Summary')}{section('loan', 'Loans', LOAN_COLS, *ZERO_LOAN, is_open == 'loan', action=('avail-loan', 'Avail Loan +'), summary='Loans Summary')}</div>
</div></div></div>
<app-one-view-footer class="footer"><div class="footer-container"><button type="button" class="viewclosed-btn"> View Closed Accounts </button><button type="button" class="download-btn"> Download Summary </button></div></app-one-view-footer>
</app-one-view>
'''


# ---- synthetic/: one visit, every amount and count 0 -------------------------------------------

write('synthetic', 'login.html', login())
write('synthetic', 'login-otp.html', login(otp=True))
# After logout SBI shows its login page again.
write('synthetic', 'logged-out.html', login())
write('synthetic', 'landing.html', logged_in(home()))
write('synthetic', 'mobile-landing.html', logged_in(home(phone=True)))
write('synthetic', 'one-view.html', logged_in(one_view()))
write('synthetic', 'one-view-txn.html', logged_in(one_view('txn')))
write('synthetic', 'one-view-deposits.html', logged_in(one_view('deposit')))
# A phone gets the same one-view markup as a desktop.
write('synthetic', 'mobile-one-view-deposits.html', logged_in(one_view('deposit')))
write('synthetic', 'one-view-loans.html', logged_in(one_view('loan')))
# The logout dialogs, over the one-view page with Loans open.
write('synthetic', 'logout-confirm.html', logged_in(one_view('loan'), confirm=True))
write('synthetic', 'logout-feedback.html', logged_in(one_view('loan'), feedback=True))


# ---- desktop/: the open sections with made-up rows, and the cases a visit does not show --------

TXN_ROWS = [
    txn_row('XXXXXXX4321', 'Savings Account', 'OWN', RUPEE + '2,10,500.25'),
    txn_row('XXXXXXX8765', 'Current Account', 'OWN &amp; JOIN', RUPEE + '1,500.00'),
    txn_row('XXXXXXX5555', 'Savings Account', 'JOIN', RUPEE + '50,000.00'),
]
TXN_TOTAL = RUPEE + '2,62,000.25'


def txn_page(rows=TXN_ROWS, count=3, total=TXN_TOTAL, over_view=''):
    return logged_in(one_view('txn', txn=(rows, count, total), over_view=over_view))


def second(row):
    """TXN_ROWS with its second row replaced."""
    return [TXN_ROWS[0], row, TXN_ROWS[2]]


write('desktop', 'one-view-txn.html', txn_page())
write('desktop', 'one-view-txn-mismatch.html', txn_page(total=RUPEE + '2,62,001.25'))
write('desktop', 'one-view-txn-count.html', txn_page(count=4))
write('desktop', 'one-view-txn-unknown-type.html', txn_page(second(txn_row('XXXXXXX8765', 'Overdraft Account', 'OWN', RUPEE + '1,500.00'))))
write('desktop', 'one-view-txn-unknown-owner.html', txn_page(second(txn_row('XXXXXXX8765', 'Current Account', 'NOMINEE', RUPEE + '1,500.00'))))
write('desktop', 'one-view-txn-duplicate.html', txn_page(second(txn_row('XXXXXXX4321', 'Savings Account', 'OWN', RUPEE + '1,500.00'))))
write('desktop', 'one-view-txn-overdrawn.html', txn_page(second(txn_row('XXXXXXX8765', 'Current Account', 'OWN', '-' + RUPEE + '1,500.00')), total=RUPEE + '2,59,000.25'))
write('desktop', 'one-view-txn-loading.html', txn_page(over_view='<div class="spinner-border text-primary" role="status"></div>'))
write('desktop', 'one-view-txn-dialog.html', txn_page(
    over_view='<div role="dialog" aria-modal="true" class="dialogue-container"><p>Your session is about to end.</p><button type="button">Continue</button></div>'))
write('desktop', 'security-prompt.html', logged_in(
    home(), over_page='<div role="dialog" aria-modal="true" class="dialogue-container"><p>Your password has expired.</p><button type="button">Change Password</button></div>'))

FD_ROWS = [
    fd_row('XXXXXXX1111', 'Regular FD', 'OWN', '31-03-2027', RUPEE + '1,00,000.00'),
    fd_row('XXXXXXX2222', 'Tax Saving FD', 'JOIN', '15-08-2028', RUPEE + '50,000.00'),
]
FD_TOTAL = RUPEE + '1,50,000.00'


def deposits_page(rows=FD_ROWS, count=2, total=FD_TOTAL, menu_open=False):
    return logged_in(one_view('deposit', deposits=(rows, count, total)), menu_open=menu_open)


write('desktop', 'one-view-deposits.html', deposits_page())
write('desktop', 'one-view-deposits-bad-date.html', deposits_page([fd_row('XXXXXXX1111', 'Regular FD', 'OWN', '31-02-2027', RUPEE + '1,00,000.00'), FD_ROWS[1]]))
write('desktop', 'one-view-deposits-recurring.html', deposits_page([fd_row('XXXXXXX1111', 'Recurring Deposit', 'OWN', '31-03-2027', RUPEE + '1,00,000.00'), FD_ROWS[1]]))
write('desktop', 'one-view-deposits-empty.html', deposits_page([], 0, ZERO))
# The phone menu opened (as Bootstrap shows it) over the deposits page, for the logout path.
write('desktop', 'menu-open.html', deposits_page(menu_open=True))

write('desktop', 'unknown.html', '<!DOCTYPE html>\n<html lang="en"><head><meta charset="utf-8"><title>YONO SBI</title></head><body><main><h1>We are making YONO better</h1>'
      '<p>The site is down for upkeep. Please try again later.</p></main></body></html>\n')
