#!/usr/bin/env python3
"""
Writes the KFintech NPS fixture pages: hand-written HTML in the shape of KFintech's subscriber site
(the tags, ids, classes, table layout and labels the reader's selectors read, from the session
kupraki signed in to on 2026-12-27), with a made-up name, schemes, units, NAVs and amounts. No real
page and no value from one is in this folder: real pages never go into git (kupraki, 2026-12-17).
They are checked only on kupraki's machine by kfintech-capture.local.test.ts.

The alert wordings for a refused password, a wrong CAPTCHA, a locked login and a wrong OTP were
never seen: they are made up, and the reader stops on any wording it does not know.

Run from the repository root: python3 lib/refresh/__fixtures__/kfintech/make-synthetic.py
"""
import json
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'mobile')
ORIGIN = 'https://nps.kfintech.in'


def indian(n, decimals):
    """1234567.5 -> '12,34,567.50' (Indian grouping)."""
    whole, _, frac = f'{n:.{decimals}f}'.partition('.')
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ','.join(groups + [tail])
    return f'{whole}.{frac}' if decimals else whole


# Made-up schemes: (fund words, class, units, NAV). The value is units x NAV to the paisa.
SBI = 'SBI PENSION FUNDS PRIVATE LIMITED'
LIC = 'LIC PENSION FUND LIMITED'
TIER1 = [(SBI, 'E', 1200.0, 52.3456), (SBI, 'C', 800.0, 41.1111), (SBI, 'G', 1500.0, 33.2222)]
TIER2 = [(LIC, 'E', 100.0, 25.5)]
KEYS = {SBI: 'sbi', LIC: 'lic'}


def name(fund, cls, tier):
    return f'NPS TRUST- A/C {fund} SCHEME {cls} - TIER {"I" if tier == 1 else "II"} POP'


def value(units, nav):
    return round(units * nav + 1e-9, 2)


SWEET = '''<div class="sweet-overlay" tabindex="-1" style="{overlay}"></div><div class="sweet-alert {state}" tabindex="-1" data-has-cancel-button="false" data-has-confirm-button="true" data-allow-outside-click="false" style="{style}"><div class="sa-icon sa-error" style="display: none;"></div><button class="remodal-close"></button><h2></h2>
    <p class="lead text-muted " style="display: block;">{text}</p>
    <div class="form-group"><input type="text" class="form-control" tabindex="3" placeholder=""></div><div class="sa-button-container">
      <button class="cancel btn btn-lg btn-default" tabindex="2" style="display: none;">Cancel</button>
      <div class="sa-confirm-button-container">
        <button class="confirm btn btn-lg btn-primary" tabindex="1" style="display: inline-block;">OK</button>
      </div>
    </div></div>'''


def sweet(text, shown):
    """sweetalert 1.x: shown as 'showSweetAlert visible' with display block, hidden as 'hideSweetAlert' with display none."""
    if shown:
        return SWEET.format(overlay='opacity: 1.1; display: block;', state='showSweetAlert visible', style='display: block; margin-top: -109px;', text=text)
    return SWEET.format(overlay='opacity: -0.05; display: none;', state='hideSweetAlert', style='display: none; margin-top: -109px; opacity: -0.05;', text=text)


def login_page(alert=None, pan=False):
    user = ('<input class="username txtUserName txtSpecial form-control" id="txtPAN" name="PAN" placeholder="Enter PAN" maxlength="10" type="text" value="">'
            if pan else
            '<input aria-describedby="panValidationError" autocomplete="PRAN" class="username txtUserName txtSpecial form-control" data-val="true" data-val-required="Enter User Name" id="txtUserName" maxlength="12" name="UserName" placeholder="ENTER PRAN" type="text" value="">')
    secret = ('<input class="password txtPassword form-control" id="txtDOB" name="DOB" placeholder="DD/MM/YYYY" type="text">'
              if pan else
              '<input autocomplete="off" class="password txtPassword txtNoSpace form-control" data-val="true" data-val-required="Enter Password" id="txtPassword" name="Password" type="password" placeholder="ENTER PASSWORD">')
    pran_checked, pan_checked = ('', ' checked="checked"') if pan else (' checked="checked"', '')
    return f'''<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>NPS KFintech | National Pension System - Subscriber Login</title></head>
<body>
<div class="login_wrapper">
<form action="/login/login/" class="login-form" method="post" novalidate="novalidate"><input name="__RequestVerificationToken" type="hidden" value="MADE-UP-TOKEN">
  <h1>Subscriber Login</h1>
  <p>
    <input aria-describedby="LoginTypeError"{pran_checked} id="rdoPRAN" name="LoginType" type="radio" value="PRAN"> <label for="rdoPRAN">PRAN</label>
    <input aria-describedby="LoginTypeError"{pan_checked} id="rdoPAN" name="LoginType" type="radio" value="PAN"> <label for="rdoPAN">PAN</label>
  </p>
  <input id="hdnFlag" name="RandomKey" type="hidden" value="MADEUPKEY0000">
  <input id="hdnLoginType" name="hdnLoginType" type="hidden" value="">
  <p>{user}<span id="panValidationError" class="hide"></span></p>
  <p>{secret}<span id="dobValidationError" class="hide"></span></p>
  <div class="imgcaptcha">
    <img id="CaptchaImage" src="/defaultcaptcha/generate/?t=00000000000000000000000000000000" alt="CAPTCHA image showing verification code" role="img" style="width: 60%;"><input id="CaptchaDeText" name="CaptchaDeText" type="hidden" value="00000000000000000000000000000000">
    <a href="#CaptchaImage">Refresh</a>
    <input id="CaptchaInputText" name="CaptchaInputText" type="text" value="" style="display: none;">
    <button type="button" id="playCaptchaAudio" style="display: none;">Play</button>
  </div>
  <p style="color: #283d7c">Enter Captcha <i>*</i>
    <input aria-label="Enter characters shown in CAPTCHA image" autocomplete="off" class="Captcha txtCaptcha txtSpecial form-control" id="Captcha" maxlength="35" name="Captcha" placeholder="Enter Captcha" type="text" value="">
  </p>
  <div class="centered-button-group subscribe_dflex">
    <button type="button" id="SubmitGenerateOTP" class="waves-effect btnSubmit waves-light btn submitBtn btnlogin">Login</button>
    <button type="button" id="btnReset" class="btn">Reset</button>
  </div>
  <a class="forgot_password" href="/Security/ForgotPassword">Forgot Password?</a>
</form>
</div>
{sweet(alert, True) if alert else ''}
</body>
</html>
'''


SENT = 'OTP has been sent to your registered Mobile Number'


def otp_page(alert=None, shown=True):
    return f'''<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>NPS KFintech | OTP Verification</title></head>
<body>
<div class="loader" style="display: none;"></div>
<form action="/loginotpverify/loginotpverify/" autocomplete="off" class="form-inline preLogin_Form" method="post" novalidate="novalidate"><input name="__RequestVerificationToken" type="hidden" value="MADE-UP-TOKEN">
  <h2>OTP Verification</h2>
  <p>Enter the OTP sent to your mobile number ending <span id="lblm">0000</span></p>
  <input class="form-control txtMobileOTP" data-val="true" data-val-required="OTP Required" id="MobileOTP" maxlength="6" name="MobileOTP" onkeypress="return AllowOnlyNumbers(event,6)" type="text" value="">
  <button type="button" class="waves-effect waves-light btn nextbuttn btnProceed" style="width: 100%" id="btnMobileOTP">Verify OTP</button>
  <p>Did not get it? <a id="btnGenerateOtp1" href="#">Resend OTP</a></p>
  <div id="Errormsg" style="display: none;"><button type="button" id="btnContinueWithoutOTP" class="btn">Continue</button></div>
</form>
<div id="incompleteTransaction" class="modal" tabindex="0"><div class="modal-content"><p>Incomplete transaction</p></div></div>
{sweet(alert or SENT, shown)}
</body>
</html>
'''


def header(menu_open=False):
    show = ' show' if menu_open else ''
    return f'''<header class="dashboard_header">
  <a class="dropdown-trigger" href="#" data-target="header-dropdown-desktop">TEST USER</a><ul id="header-dropdown-desktop" class="dropdown-content" tabindex="0">
    <li><a href="/accountdetails/personaldetails/">Profile</a></li>
    <li><a href="/login/logout">Logout</a></li>
  </ul>
</header>
<div class="dashboard_left">
  <div class="header_top_dropdown mobile_mode">
    <button class="profile-button" id="profileBtn"><img src="/Content/img/profile.svg" alt="icon"><span id="Name" class="" title="TEST USER">Welcome TEST USER</span></button>
    <div class="dropdown-menu{show}" id="dropdownMenu">
      <a href="/accountdetails/personaldetails/">Profile</a>
      <a href="/security/changepasswordafterlogin/"><img src="/Content/img/change-password.svg" alt="icon">Change Password</a>
      <a href="/security/mpin/" class="creatempincls" style="display:none;">Create MPIN</a>
      <a class="weblogout" href="/login/logout"><img src="/Content/img/logout.svg" alt="icon">Logout</a>
      <a class="moblogout" style="display:none;"><img src="/Content/img/logout.svg" alt="icon">Logout</a>
    </div>
  </div>
  <ul class="dashboard_menu">
    <li><a href="/dashboard/dashboard/" class="active" id="idDshd">Dashboard</a></li>
    <li><a href="/transactionstatement/holdingstatement/" class="" id="idstat">Statement</a></li>
    <li><a href="/view/schemenavdetails/" class="">Views</a></li>
  </ul>
</div>'''


CLOSED_POPUPS = '''<div id="modalFatca" class="modal info-details-modal" tabindex="0"><div class="modal-content"><div class="info-details-modal-content"><p>Please update your FATCA details.</p><button type="button" class="btn remodalFacta">Proceed</button></div></div></div>
<div id="modalPassWordExpiry" class="modal info-details-modal" tabindex="0"><div class="modal-content"><p>Your password will expire in 5 days. Please change your password.</p><button type="button" id="PassWordExpiryPOPUpButton" class="custom-btn btn btn-lg btn-primary">Change Password</button></div></div>
<div class="remodal-wrapper remodal-is-closed" style="display: none;"><div class="remodal remodal-is-initialized remodal-is-closed" data-remodal-id="modalCAS" tabindex="-1"><button id="btnEcasProceed">Proceed</button><button id="btnMaybeLater">Maybe later</button></div></div>
<div id="ecasOverlay" class="ecas-modal-overlay" style="display: none;"><div class="ecas-modal"><div class="ecas-modal-content"><p>e-CAS</p></div></div></div>
<div id="zsiqwidget"><div class="zsiq_floatmain"><em id="zsiq_agtpic" class="zsiq_user siqicon siqico-chat"></em><p id="zsiq_byline" class="zsiq_ellips" title="How may I help you today?">How may I help you today?</p></div><iframe id="siqiframe" title="SalesIQ Chatwindow" seamless="seamless" height="460" width="100%" scrolling="no"></iframe></div>'''


def scheme_rows(tier, rows, cells=None):
    out = []
    for i, (fund, cls, units, nav) in enumerate(rows):
        c = cells(i, fund, cls, units, nav) if cells else (name(fund, cls, tier), f'{nav:.4f}', f'{units:.4f}', indian(value(units, nav), 2))
        out.append(f'''                <tr>
                    <td>{c[0]}</td>
                    <td style="text-align: right;">{c[1]}</td>
                    <td style="text-align: right;">{c[2]}</td>
                    <td style="text-align: right; font-size: 11px; font-weight: bold" class="IndianRupee">{c[3]}</td>
                </tr>''')
    return '\n'.join(out)


def tier_table(tier, rows, total=None, heads=('Scheme', 'Current NAV', 'Balance Units', 'Current\n                    <br>Valuation'), cells=None):
    if total is None:
        total = sum(value(u, n) for (_f, _c, u, n) in rows)
    th = '\n'.join(f'                    <th>{h}</th>' for h in heads)
    return f'''            <table class="responsive-table custom-table">
              <thead>
                <tr>
{th}
                </tr>
              </thead>
              <tbody>
{scheme_rows(tier, rows, cells)}
                <tr>
                    <td style="font-weight: bold">Total</td>
                    <td></td>
                    <td></td>
                    <td style="text-align: right; font-size: 11px; font-weight: bold" class="IndianRupee">{indian(total, 2)}</td>
                </tr>
              </tbody>
            </table>'''


def mobile_cards(rows):
    out = []
    for (fund, cls, units, nav) in rows:
        out.append(f'''            <div class="custom-table-mobile-content"><p>{name(fund, cls, 1)}</p><div class="custom-table-mobile-content-info">
              <div class="custom-table-mobile-content-txt"><p class="custom-table-mobile-content-label">Currrent NAV</p><p>{nav:.4f}</p></div>
              <div class="custom-table-mobile-content-txt"><p class="custom-table-mobile-content-label">Balance Units</p><p>{units:.4f}</p></div>
              <div class="custom-table-mobile-content-txt"><p class="custom-table-mobile-content-label">Current Valuation</p><p>{indian(value(units, nav), 2)}</p></div>
            </div></div>''')
    return '\n'.join(out)


INACTIVE_TIER2 = '<p>If you wish to activate your Tier II account, please <a href="/TierTwoActivation/GetTierTwoActivationDetails/">click here.</a></p>'


def metrics(section, current):
    return f'''<div class="tier-section {section} common-box-shadow" style="background: rgb(248, 249, 250); opacity: 1;">
  <div class="tier-header" style="border-bottom: 1px solid #000000;"><h3>{'Tier I' if section == 'tier-i-section' else 'Tier II'}</h3></div>
  <table class="tier-metrics-table">
    <tr><td>Total Contributions</td><td>&#8377; {indian(100000, 0)}</td></tr>
    <tr><td>Total Withdrawals</td><td>&#8377; 0.00</td></tr>
    <tr><td>Current Valuation</td><td>&#8377; {indian(current, 2)}</td></tr>
    <tr><td>XIRR</td><td>9.99%</td></tr>
  </table>
</div>'''


def dashboard(tier1=TIER1, table1=None, tier2_body=INACTIVE_TIER2, current1=None, menu_open=False, popups=CLOSED_POPUPS, sections=None):
    t1_total = sum(value(u, n) for (_f, _c, u, n) in tier1)
    table1 = table1 if table1 is not None else tier_table(1, tier1)
    current1 = t1_total if current1 is None else current1
    if sections is None:
        sections = metrics('tier-i-section', current1) + '''
<div class="tier-section tier-ii-inactive common-box-shadow"><div class="tier-header"><h3>Tier II</h3></div><a href="/TierTwoActivation/GetTierTwoActivationDetails/">Activate Tier II</a></div>'''
    return f'''<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Dashboard</title></head>
<body>
{header(menu_open)}
<div class="dashboard_right">
<form action="/dashboard/dashboard/" class="dashboard" method="post">
  <div class="col s12 l7 p-0">
    <ul class="tabs">
      <li class="tab"><a class="active" href="#tier1-investments-tabs">TIER I INVESTMENTS</a></li>
      <li class="tab"><a href="#tier2-investments-tabs"><span>TIER II INVESTMENTS</span></a></li>
    </ul>
    <div id="tier1-investments-tabs" class="col s12 active">
{table1}
{mobile_cards(tier1)}
      <div class="custom-table-mobile-bottom"><p>Total</p><p>{indian(t1_total, 2)}</p></div>
    </div>
    <div id="tier2-investments-tabs" class="col s12" style="display: none;">
{tier2_body}
    </div>
  </div>
</form>
{sections}
</div>
{popups}
</body>
</html>
'''


def statement():
    rows = '\n'.join(f'<tr><td>{name(f, c, 1)}</td><td>{u:.4f}</td><td>{n:.4f}</td><td>{indian(value(u, n), 2)}</td></tr>' for (f, c, u, n) in TIER1)
    return f'''<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>Holding Statement</title></head>
<body>
{header()}
<form id="minorPostForm" action="/registration/minorpendingregistration/" method="post" style="display:none;"><button type="submit">Go</button></form>
<div class="dashboard_right">
  <table class="responsive-table custom-table"><thead><tr><th>Scheme</th><th>Percentage Allocation</th></tr></thead><tbody><tr><td>E</td><td>40%</td></tr></tbody></table>
  <table class="responsive-table custom-table"><thead><tr><th>Scheme</th><th>Total Units</th><th>Current NAV</th><th>Current Valuation</th></tr></thead><tbody>
{rows}
  </tbody></table>
</div>
{CLOSED_POPUPS}
</body>
</html>
'''


def plain(title, body):
    return f'''<!DOCTYPE html>
<html lang="en">
<head><meta charset="utf-8"><title>{title}</title></head>
<body>
{body}
</body>
</html>
'''


CHANGE_PASSWORD = plain('Change Password', '''<form action="/security/changepassword/" class="change-password" method="post">
  <h2>Your password has expired. Please change your password.</h2>
  <input id="OldPassword" name="OldPassword" type="password"><input id="NewPassword" name="NewPassword" type="password"><input id="ConfirmPassword" name="ConfirmPassword" type="password">
  <button type="submit" class="btn">Submit</button>
</form>''')
UNKNOWN = plain('Error', '<h1>Something went wrong</h1><p>Please try again after some time.</p><a href="/Login/Login">Home</a>')

# Popups shown open, as their scripts draw them.
FATCA_OPEN = CLOSED_POPUPS.replace('<div id="modalFatca" class="modal info-details-modal" tabindex="0">', '<div id="modalFatca" class="modal info-details-modal open" tabindex="0" style="z-index: 1003; display: block; opacity: 1;">')
EXPIRY_OPEN = CLOSED_POPUPS.replace('<div id="modalPassWordExpiry" class="modal info-details-modal" tabindex="0">', '<div id="modalPassWordExpiry" class="modal info-details-modal open" tabindex="0" style="z-index: 1003; display: block; opacity: 1;">')
CAS_OPEN = CLOSED_POPUPS.replace('<div class="remodal-wrapper remodal-is-closed" style="display: none;"><div class="remodal remodal-is-initialized remodal-is-closed"', '<div class="remodal-wrapper remodal-is-opened" style="display: block;"><div class="remodal remodal-is-initialized remodal-is-opened"')


def wrong_cell(index, field, text):
    def cells(i, fund, cls, units, nav):
        c = [name(fund, cls, 1), f'{nav:.4f}', f'{units:.4f}', indian(value(units, nav), 2)]
        if i == index:
            c[field] = text
        return c
    return cells


TIER2_ACTIVE = tier_table(2, TIER2)
TWO_TIER_SECTIONS = metrics('tier-i-section', sum(value(u, n) for (_f, _c, u, n) in TIER1)) + '\n' + metrics('tier-ii-section', sum(value(u, n) for (_f, _c, u, n) in TIER2))

PAGES = {
    # Sign-in and OTP.
    'login.html': login_page(),
    'login-refused.html': login_page('Invalid PRAN or Password.'),
    'login-wrong-captcha.html': login_page('Invalid Captcha. Please try again.'),
    'login-locked.html': login_page('Your User ID has been locked. Please contact your POP.'),
    'login-no-mobile.html': login_page('No Mobile Number is mapped with the PRAN. Please contact your Associated Nodal office / POP and submit S2 Form for Mobile Number update. So as to receive OTP for login authentication.'),
    'login-pan.html': login_page(pan=True),
    'otp-sent.html': otp_page(),
    'otp.html': otp_page(shown=False),
    'otp-wrong.html': otp_page('Invalid OTP. Please try again.'),
    'otp-other.html': otp_page('Unable to generate OTP. Please try again'),
    # Logged in.
    'dashboard.html': dashboard(),
    'dashboard-menu.html': dashboard(menu_open=True),
    'dashboard-two-tiers.html': dashboard(tier2_body=TIER2_ACTIVE, sections=TWO_TIER_SECTIONS),
    'statement.html': statement(),
    'dashboard-popup.html': dashboard(popups=FATCA_OPEN),
    'dashboard-cas-popup.html': dashboard(popups=CAS_OPEN),
    'dashboard-password-expiry.html': dashboard(popups=EXPIRY_OPEN),
    # Each of these is refused whole.
    'dashboard-value-off.html': dashboard(table1=tier_table(1, TIER1, cells=wrong_cell(0, 3, indian(value(1200.0, 52.3456) + 5, 2)), total=sum(value(u, n) for (_f, _c, u, n) in TIER1) + 5), current1=sum(value(u, n) for (_f, _c, u, n) in TIER1) + 5),
    'dashboard-sum-off.html': dashboard(table1=tier_table(1, TIER1, total=sum(value(u, n) for (_f, _c, u, n) in TIER1) + 0.01), current1=sum(value(u, n) for (_f, _c, u, n) in TIER1) + 0.01),
    'dashboard-metrics-off.html': dashboard(current1=sum(value(u, n) for (_f, _c, u, n) in TIER1) + 1),
    'dashboard-zero.html': dashboard(tier1=[(SBI, 'E', 0.0, 0.0)]),
    'dashboard-unknown-scheme.html': dashboard(table1=tier_table(1, TIER1, cells=wrong_cell(1, 0, 'NPS TRUST- A/C MADE UP PENSION FUND LIMITED SCHEME C - TIER I POP'))),
    'dashboard-repeat.html': dashboard(table1=tier_table(1, TIER1, cells=wrong_cell(1, 0, name(SBI, 'E', 1)))),
    'dashboard-name-tier.html': dashboard(table1=tier_table(1, TIER1, cells=wrong_cell(2, 0, name(SBI, 'G', 2)))),
    'dashboard-bad-number.html': dashboard(table1=tier_table(1, TIER1, cells=wrong_cell(0, 1, '52.34.56'))),
    'dashboard-columns.html': dashboard(table1=tier_table(1, TIER1, heads=('Scheme', 'Balance Units', 'Current NAV', 'Current\n                    <br>Valuation'))),
    'dashboard-tier2-unknown.html': dashboard(tier2_body='<p>Your Tier II account details are being updated.</p>'),
    'dashboard-no-metrics.html': dashboard(sections=''),
    'change-password.html': CHANGE_PASSWORD,
    'unknown.html': UNKNOWN,
}

LOGIN_URL = f'{ORIGIN}/Login/Login'
OTP_URL = f'{ORIGIN}/LoginOTPVerify/LoginOTPVerify'
DASH_URL = f'{ORIGIN}/dashboard/dashboard/'


def holding(tier, fund, cls, units, nav):
    return {
        'ref': f't{tier}-{KEYS[fund]}-{cls.lower()}',
        'kind': 'nps_scheme',
        'label': 'NPS scheme',
        'valuePaise': round(value(units, nav) * 100),
        'units': units,
        'priceMicros': round(nav * 1e6),
    }


READ1 = [holding(1, *r) for r in TIER1]
READ2 = READ1 + [holding(2, *r) for r in TIER2]
REFUSED = [{'ref': 't1-unreadable', 'kind': 'nps_scheme', 'label': 'NPS scheme', 'valuePaise': None, 'units': 0, 'priceMicros': 0}]


def entry(file, url, view, title, notice=None, holdings=None):
    e = {'file': f'mobile/{file}', 'url': url, 'view': view, 'layout': 'mobile', 'title': title}
    if notice:
        e['notice'] = notice
    if holdings is not None:
        e['holdings'] = {'holdings': holdings}
    return e


LOGIN_TITLE = 'NPS KFintech | National Pension System - Subscriber Login'
OTP_TITLE = 'NPS KFintech | OTP Verification'
EXPECTED = {
    'provider': 'kfintech',
    '_synthetic': 'mobile/ holds SYNTHETIC pages written by make-synthetic.py in the shape of KFintech\'s NPS subscriber pages (the session kupraki signed in to on 2026-12-27, Chrome on a phone): the same tags, ids, classes and table layout, with a made-up name, schemes, units, NAVs and amounts. The refusal, wrong-CAPTCHA, locked and wrong-OTP alert wordings were never seen and are made up. No real page is in the repository, not even a scrubbed one (kupraki, 2026-12-17). The real pages are checked on kupraki\'s machine only, by kfintech-capture.local.test.ts.',
    'fixtures': [
        entry('login.html', LOGIN_URL, 'login', LOGIN_TITLE),
        # Where Logout lands: the sign-in page again, at its lower-case address.
        entry('login.html', f'{ORIGIN}/login/login/', 'login', LOGIN_TITLE),
        entry('login-refused.html', LOGIN_URL, 'login', LOGIN_TITLE, notice='bad_credentials'),
        entry('login-wrong-captcha.html', LOGIN_URL, 'login', LOGIN_TITLE, notice='wrong_captcha'),
        entry('login-locked.html', LOGIN_URL, 'login', LOGIN_TITLE, notice='locked'),
        entry('login-no-mobile.html', LOGIN_URL, 'unknown', LOGIN_TITLE),
        entry('login-pan.html', LOGIN_URL, 'login', LOGIN_TITLE),
        entry('otp-sent.html', OTP_URL, 'otp', OTP_TITLE),
        entry('otp.html', OTP_URL, 'otp', OTP_TITLE),
        # Verify OTP posts the form to this lower-case address, which draws the OTP page again on a wrong code.
        entry('otp-wrong.html', f'{ORIGIN}/loginotpverify/loginotpverify/', 'otp', OTP_TITLE, notice='wrong_otp'),
        entry('otp-other.html', OTP_URL, 'otp', OTP_TITLE),
        entry('dashboard.html', DASH_URL, 'accounts', 'Dashboard', holdings=READ1),
        entry('dashboard-menu.html', DASH_URL, 'accounts', 'Dashboard', holdings=READ1),
        entry('dashboard-two-tiers.html', DASH_URL, 'accounts', 'Dashboard', holdings=READ2),
        entry('statement.html', f'{ORIGIN}/transactionstatement/holdingstatement/', 'home', 'Holding Statement'),
        entry('dashboard-popup.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-cas-popup.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-password-expiry.html', DASH_URL, 'security_prompt', 'Dashboard'),
        entry('dashboard-value-off.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-sum-off.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-metrics-off.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-zero.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-unknown-scheme.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-repeat.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-name-tier.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-bad-number.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-columns.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-tier2-unknown.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('dashboard-no-metrics.html', DASH_URL, 'accounts', 'Dashboard', holdings=REFUSED),
        entry('change-password.html', f'{ORIGIN}/Security/ChangePassword', 'security_prompt', 'Change Password'),
        entry('unknown.html', f'{ORIGIN}/Error/Index', 'unknown', 'Error'),
    ],
}


def main():
    os.makedirs(OUT, exist_ok=True)
    for file, html in PAGES.items():
        with open(os.path.join(OUT, file), 'w', encoding='utf-8') as f:
            f.write(html)
    with open(os.path.join(HERE, 'expected.json'), 'w', encoding='utf-8') as f:
        json.dump(EXPECTED, f, indent=2)
        f.write('\n')


if __name__ == '__main__':
    main()
