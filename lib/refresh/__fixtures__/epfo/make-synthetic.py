#!/usr/bin/env python3
"""
Writes the EPFO fixture pages: hand-written HTML in the shape of EPFO's Member Passbook pages (the
tags, ids, classes, name attributes and label text the reader in lib/refresh/adapters/epfo.ts uses),
with made-up member IDs, names, dates and amounts. No real page and no value from one is in this
folder: real pages never go into git. They are checked only on kupraki's machine by
lib/refresh/__tests__/epfo-capture.local.test.ts.

It reads no file. Run it from this folder: python3 make-synthetic.py

It writes two folders:
- synthetic/: the pages a session goes through (login, the OTP modal, home, passbook, service
  history, the login page after Logout). Every amount and count on them reads 0, as it did on the
  pages these stand in for, so a read of this home is refused.
- desktop/: the home with made-up balances, and that home with one thing changed per file.
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))

OWNER = 'TEST USER'
TOKEN = 'X'
# A member ID is 5 letters and 17 digits (office, establishment, extension, member serial).
OFFICE = 'ZZTST'


def member_id(serial):
    """A made-up member ID that ends in `serial` (up to 7 digits)."""
    return OFFICE + serial.rjust(17, '0')


# synthetic/: six member IDs, each one repeated digit after a leading 0, and balances of 0. The
# leading 0 keeps every digit run from starting 1-9 (scripts/staged-check.sh, longDigitRun).
SESSION_IDS = [OFFICE + '0' + str(d) * 16 for d in range(6)]
# desktop/: the reader names a holding by the last 4 digits of its member ID.
HOME_IDS = [member_id(s) for s in ('1234', '5678', '9012', '3456', '7890', '2345')]
# Two member IDs that end in the same 4 digits: the reader then uses the last 7 of every ID.
DUPLICATE_IDS = [member_id(s) for s in ('0001234', '0011234', '0009012', '0003456', '0007890', '0002345')]
HOME_BALANCES = ['4,52,310', '1,05,000', '0', '0', '0', '0']
HOME_TOTAL = '5,57,310'
ZEROS = ['0'] * 6


def head(title):
    return f'''<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>{title}</title>
</head>
'''


def site_header(home_href):
    return f'''<div class="py-1"><div class="container"><header><div class="row"><div class="col-md-6"><div class="logo">
<a href="{home_href}" title="Home"><img class="epfo_logo" src="/MemberPassBook/static/images/epfo_logo.png" alt="epfo"></a>
<p class="th2">Employees' Provident Fund Organisation</p>
<p class="th3">(Ministry of Labour &amp; Employment, Govt. of India)</p>
</div></div></div></header></div></div>
'''


FOOTER = '''<div class="footer"><div class="footer-div"><span class="footer-epfo">&copy; Employees' Provident Fund Organisation</span></div></div>
'''

NAV_ITEMS = [('home', 'fa-home', 'Home'), ('profile', 'fa-user', 'Profile'), ('passbook', 'fa-newspaper-o', 'Passbook'),
             ('service-history', 'fa-history', 'Service History')]


def nav(selected):
    """The header of every logged-in page: the nav links (href="#", EPFO's script loads the page) and Logout."""
    items = ''.join(
        f'<li class="nav-item{" nav-selected" if name == selected else ""}">'
        f'<a class="nav-link page-url" data-name="{name}" data-token="{TOKEN}" href="#"><i class="fa {icon} mx-1"></i>{label}</a></li>\n'
        for name, icon, label in NAV_ITEMS)
    return f'''<nav id="navbar_top" class="navbar navbar-expand-lg navbar-dark bg-primary navbar-new">
<div class="container">
<button class="navbar-toggler" type="button" data-bs-toggle="collapse" data-bs-target="#main_nav" aria-expanded="false" aria-label="Toggle navigation"><span class="navbar-toggler-icon"></span></button>
<div class="collapse sidebar navbar-collapse main-nav" id="main_nav">
<ul class="navbar-nav navbar-nav-nav">
{items}</ul>
<ul class="navbar-nav ms-auto">
<span class="navbar-text navbar-text-nav custom-user-label">{OWNER}</span>
<li class="nav-item"><a id="logout" class="nav-link" href="#"><i class="fa fa-sign-out mx-1"></i>Logout</a></li>
</ul>
</div>
</div>
</nav>
'''


def logged_in(title, selected, content, after=''):
    return (head(title) + '<body>\n' + site_header(f'/MemberPassBook/home?token={TOKEN}') + nav(selected)
            + f'<div class="container content common-bg"><section>\n{content}</section></div>\n' + FOOTER + after + '</body>\n</html>\n')


# ---- The login page, and the "Verify OTP" modal over it ----

LOGIN_FORM = '''<div class="row"><div class="col-sm-4" id="login-main-box"><div class="card mb-12 card-login">
<div class="row login-from-title"><div id="login-sub-title"><i class="fa fa-lock"></i> Member Passbook</div></div>
<div class="card-body cbody10 card-body-login">
<form class="form-inline">
<input type="hidden" name="login-token">
<div class="form-group row"><label for="username" class="col-md-4 form-control-login bold">UAN</label>
<div class="col-md-8"><input class="form-control form-control-login" id="username" maxlength="12" autocomplete="off" placeholder="UAN Number"></div></div>
<div class="form-group row"><label for="password" class="col-md-4 form-control-login bold">Password</label>
<div class="col-md-8"><input type="password" class="form-control form-control-login" id="password" maxlength="50" autocomplete="off" placeholder="Password">
<input type="hidden" class="form-control password1" id="password1" name="password1" autocomplete="off"></div></div>
<div class="form-group row"><label for="captcha" class="col-md-4 form-control-login bold"></label>
<div class="col-md-8"><div class="col-sm-12" id="captcha-img"><img id="captcha_id" name="imgCaptcha" src="data:image/png;base64,SYNTHETIC">
<a id="new_cap" href="#"><i class="fa fa-fw fa-refresh refresh"></i></a></div></div></div>
<div class="form-group row"><label for="captcha" class="col-md-4 form-control-login bold"></label>
<div class="col-md-8" id="captcha-input"><input id="captcha" class="form-control captcha" name="captcha" maxlength="6" type="text" placeholder="Enter Captcha"></div></div>
<div class="form-group row"><button id="login" class="btn btn-primary btn-block fa-md login-button" type="button">Sign In <i class="fa fa-sign-in" aria-hidden="true"></i></button></div>
</form>
</div></div></div></div>
'''

OTP_FORM = '''<form id="loginotpform"><div class="card-body p-5 text-center">
<p id="otp-sent-msg">OTP is sent to your Mobile Number : XXXXXX0000</p>
<div class="otp-field mb-4">
<input autocomplete="off" maxlength="1" type="number">
<input autocomplete="off" maxlength="1" type="number" disabled="">
<input autocomplete="off" maxlength="1" type="number" disabled="">
<input autocomplete="off" maxlength="1" type="number" disabled="">
<input autocomplete="off" maxlength="1" type="number" disabled="">
<input autocomplete="off" maxlength="1" type="number" disabled="">
</div>
<button name="login-otp-verification" data-token="X" class="btn btn-success btn-sm mb-1 btn-verify" disabled="disabled">Verify</button>
<button name="login-otp-reset" class="btn btn-success btn-sm mb-1 ml-5">Clear</button>
<div class="countdown fw-700">0:00</div>
<p class="resend text-muted mb-0">Didn't receive OTP? <a href="#" class="login-otp-resend">Request again</a></p>
</div></form>'''


def otp_modal(showing):
    """EPFO's Bootstrap modal: aria-hidden until it shows, then "modal show" with aria-modal."""
    state = 'class="modal show" aria-modal="true" style="display: block;"' if showing else 'class="modal" aria-hidden="true"'
    return f'''<div class="modal-div"><div class="row">
<div {state} id="loginotpmodal" tabindex="-1" role="dialog" data-bs-backdrop="static" data-bs-keyboard="false" aria-labelledby="loginotpmodal">
<div class="modal-dialog modal-lg" role="document"><div class="modal-content">
<div class="modal-header"><h5 class="modal-title" id="loginotpmodaltitle">{'Verify OTP' if showing else ''}</h5>
<button type="button" class="close" data-dismiss="modal" name="login-otp-close" aria-label="Close"><span aria-hidden="true">&times;</span></button></div>
<div class="modal-body"><div id="loginotpmodalbody">{OTP_FORM if showing else ''}</div></div>
</div></div>
</div>
</div></div>
'''


def login(otp=False):
    body = '<body class="modal-open" style="overflow: hidden; padding-right: 0px;">\n' if otp else '<body>\n'
    return (head('EPFO | Member Passbook') + body + site_header('/MemberPassBook/login')
            + f'<div class="container content"><section>\n{LOGIN_FORM}</section></div>\n' + FOOTER + otp_modal(otp)
            + ('<div class="modal-backdrop show"></div>\n' if otp else '') + '</body>\n</html>\n')


# ---- Home: the "Member Wise Balance" card the reader reads ----

def member_row(n, mid, balance, mobile):
    # EPFO's phone page lists the same classes in another order.
    badge = 'badge bg-success border-text' if mobile else 'badge border-text'
    tail = '' if mobile else ' bg-success'
    return f'''<div name="mid-list" class="col-md-12 border-text border-text-member-balance">
<span class="font-weight-bold-size">{n}</span>
<span name="mid-mid" class="{badge} bhashini-skip-translation{tail}" title="Member Id">{mid}</span>
<span class=""><button type="submit" name="reload" class="btn btn-default btn-sm"><i name="refresh" class="fa fa-refresh"></i></button></span>
<span name="mid-info" class=""></span>
<span name="mid-bal" class="{badge} float-right{tail}" style="margin-top: 5px;">&#8377; <span id="bal-{n}">{balance}</span></span>
</div>
'''


def home(ids=HOME_IDS, balances=HOME_BALANCES, total=HOME_TOTAL, after='', mobile=False):
    rows = ''.join(member_row(i + 1, mid, bal, mobile) for i, (mid, bal) in enumerate(zip(ids, balances)))
    content = f'''<div class="py-5"><div class="row margin-top-minus-ten">
<div class="col-lg-6">
<div class="col-sm-12"><div class="card mb-4 box-shadow common-border custom-basic-details">
<div class="card-header cheader"><div class="profile-sub-heading">Contribution Summary</div><div class="profile-sub-underline"></div></div>
<div class="card-body cbody10"><div class="row"><div class="col-md-12"><div class="row border-text border-text-member-balance">
<div class="col-sm-9"><p class="mb-0">Total Available Balance</p></div>
<div class="col-sm-3"><p class="mb-0 float-end"><span class="border-text custom-total-balance">&#8377; <span id="bal-total1">{total}</span></span></p></div>
</div></div></div></div>
</div></div>
<div class="col-sm-12"><div class="card mb-4 box-shadow common-border custom-basic-details margin-top-minus-ten">
<div class="card-header cheader"><div class="profile-sub-heading">Current Establishment Details</div><div class="profile-sub-underline"></div></div>
<div name="current-est-div" class="card-body cbody10"><div class="row">
<div class="col-sm-3"><p class="mb-0 bold texth">Establishment Name</p></div>
<div class="col-sm-9"><p class="text-muted mb-0">EXAMPLE ESTABLISHMENT ONE</p></div>
</div></div>
</div></div>
</div>
<div class="col-lg-6 padding_zero member-wise-balance">
<div class="col-sm-12"><div class="card mb-4 box-shadow common-border custom-basic-details">
<div class="card-header cheader"><div class="profile-sub-heading">Member Wise Balance</div><div class="profile-sub-underline"></div></div>
<div class="card-body cbody10"><div class="col-md-12">
{rows}<div class="col-md-12 border-text-member-balance home-balance-custom-style">
<span class="border-text custom-total-balance" title="Member Id">Total Balance</span>
<span class="float-right" title="Balance"><span class="badge bg-secondary border-text animation-balance">&#8377; <span id="bal-total2">{total}</span></span></span>
</div>
</div></div>
</div></div>
</div>
</div></div>
'''
    return logged_in('EPFO | Member Passbook | Home', 'home', content, after)


def dialog(title, message):
    """A Bootstrap modal that is showing over a logged-in page. EPFO showed none; these are made up."""
    return f'''<div class="modal show" id="noticeModal" tabindex="-1" role="dialog" aria-modal="true" style="display: block;">
<div class="modal-dialog"><div class="modal-content">
<div class="modal-header"><h5 class="modal-title">{title}</h5></div>
<div class="modal-body">{message}</div>
<div class="modal-footer"><button type="button" class="btn btn-primary" data-bs-dismiss="modal">OK</button></div>
</div></div>
</div>
'''


# ---- The passbook page (one member ID, one year) and the service history page ----

def share_cells(values):
    return ''.join(f'<td class="text-end tdp5"><span class="border-text">&#8377; {v}</span></td>' for v in values)


def passbook_view():
    mid = SESSION_IDS[0]
    options = ''.join(f'<option data-menu="passbook"{" selected" if i == 0 else ""}>{m}</option>' for i, m in enumerate(SESSION_IDS))
    months = ''.join(
        f'<tr class="va-middle1 color-black"><td class="tdp5 text-end">{month}</td><td class="tdp5">{date}</td>'
        f'<td class="tdp5 text-end"><span class="badge bg-success opacity-09">+</span></td><td class="tdp5">Cont. For Due-Month {due}</td>'
        + '<td class="text-end tdp5">0</td>' * 5 + '</tr>\n'
        for month, date, due in [('Apr-2025', '15-05-2025', '052025'), ('May-2025', '15-06-2025', '062025')])
    zero3 = share_cells(['0', '0', '0'])
    content = f'''<div class="py-5 passbook-main">
<div id="mid-select-div"><div class="row"><div class="col-lg-12"><div class="card mb-4 mt-m20"><div class="card-body pt-10 pb-10">
<label for="selectmid" class="form-label texth sm-select">Select Member Id</label>
<select id="selectmid" class="form-select selectmid" aria-label="member id">{options}</select>
</div></div></div></div></div>
<div class="row margin-top-minus-ten"><div class="col-lg-12"><div class="card">
<div class="col-md-12 row">
<div class="col-md-8"><div class="card-header cheader"><div class="profile-sub-heading">Year Wise Passbook</div><div class="profile-sub-underline"></div></div></div>
<div class="col-md-4 text-end"><button id="btn-arch-data" class="btn btn-secondary btn-sm ml-20 download-btn" type="button">Get Arch/Old Data</button></div>
</div>
<div class="card-body">
<div id="pending-card" class="card pad-10 margin-top-ten" style="display: none;"><div id="pending-container"></div></div>
<div class="card pad-10 margin-top-ten"><div class="row row-pb-1">
<div class="col-sm-6"><label for="selectfy" class="form-label texth sm-select col-md-4">Select Financial Year</label>
<select id="selectfy" class="form-select selectfy" aria-label="acc year"><option>2025-2026</option><option>2024-2025</option></select></div>
<div class="col-sm-6">
<button id="btn-prev-data" class="btn btn-primary btn-sm ml-20 bg-color" type="button"><i class="fa fa-fast-backward" aria-hidden="true"></i></button>
<button id="btn-next-data" class="btn btn-primary btn-sm ml-20 bg-color" type="button"><i class="fa fa-fast-forward" aria-hidden="true"></i></button>
</div>
</div></div>
<div class="card pad-10 margin-top-ten"><div class="row row-pb-1"><div id="pb-container" class="col-md-12"><div class="pad-10">
<div class="row">
<div class="col-md-6">Passbook for Member Id : [<b class="color-primary">{mid}</b>] [<b class="color-primary">2025 - 2026</b>]</div>
<div class="col-md-6 text-end"><button name="pb-download" class="btn btn-primary btn-sm ml-20 bg-color download-btn" type="button">Download as PDF [ 2025 ]</button></div>
</div>
<div class="table table-responsive"><table id="table-pb" class="table table-pb">
<thead></thead>
<tbody>
<tr class="theader va-middle1 tdp5-1"><td class="tdp5" colspan="6">Particulars</td><td class="tdp5 text-end">Employee Share</td><td class="tdp5 text-end">Employer Share</td><td class="tdp5 text-end">Pension Share</td></tr>
<tr class="bold"><td class="tdp5" colspan="6"><span class="badge bg-success pad-5">Opening Balance as on 01/04/2025</span></td>{zero3}</tr>
<tr class="theader va-middle1 tdp5-1"><td class="tdp5 text-end">Wage Month</td><td class="tdp5">Transaction<br>Date</td><td class="tdp5 text-end">Transaction<br>Type</td><td class="tdp5">Particulars</td>
<td class="tdp5 text-end">EPF Wages</td><td class="tdp5 text-end">EPS Wages</td><td class="tdp5 text-end">Employee Share</td><td class="tdp5 text-end">Employer Share</td><td class="tdp5 text-end">Pension Share</td></tr>
{months}<tr class="cont bold va-middle1"><td class="tdp5 text-end" colspan="6">Total Contributions for the year [ 2025 ]</td>{zero3}</tr>
<tr class="cont bold wth va-middle1"><td class="tdp5 text-end" colspan="6"><span class="badge bg-danger font-size-14">Total Withdrawals for the year [ 2025 ]</span></td>{zero3}</tr>
<tr class="bold"><td class="tdp5" colspan="6"><span class="badge bg-info font-size-14">Closing Balance as on 31/03/2026</span></td>{zero3}</tr>
</tbody>
<tfoot><tr><td colspan="9" class="tdp5 text-center"><span class="border-text font-size-14 pad-10">Disclaimer - The information shown here is based on the data available.</span></td></tr></tfoot>
</table></div>
</div></div></div></div>
</div>
</div></div></div>
</div>
<div class="modal modal1" id="pbModal" data-bs-backdrop="static" data-bs-keyboard="false" tabindex="-1" aria-labelledby="pbModal" aria-hidden="true">
<div class="modal-dialog modal-lg modal-dialog-centered"><div class="modal-content"><div class="modal-body modal-custom-body"><div id="div_pb_msg"></div></div></div></div>
</div>
<div class="modal modal2" id="pbTaxModal" data-bs-backdrop="static" data-bs-keyboard="false" tabindex="-1" aria-labelledby="pbTaxModal" aria-hidden="true">
<div class="modal-dialog modal-lg modal-dialog-centered modal-dialog-scrollable"><div class="modal-content"><div class="modal-body modal-custom-body"><div id="div_pb_tax"></div></div></div></div>
</div>
'''
    return logged_in('EPFO | Member Passbook | Passbook', 'passbook', content)


def service_history():
    def item(n, period, name, mid, joined, left):
        def field(label, value):
            return f'<div class="row"><div class="col-md-4"><p class="mb-0">{label}</p></div><div class="col-md-8"><p class="mb-0 text-md-start">{value}</p></div></div>\n'
        return (f'<li class="timeline-item mb-3"><div class="service-history-heading">{n}</div><p class="tlp">{period}</p>\n'
                f'<p class="text-muted mb-2 bold">{name}</p>\n<div class="row"><div class="col-md-6">\n'
                + field('Member Id', mid) + field('NCP Days', '0 Days') + '</div><div class="col-md-6">\n'
                + field('Joining Date', joined) + field('Exit Date', left)
                + field('Total Service', '<span class="border-text">0 Years 0 Months 0 Days</span>') + '</div></div></li>\n')
    content = f'''<div class="py-5"><div class="row service-history-main">
<div class="col-lg-4"><div class="card custom-card box-shadow common-border">
<div class="card-header cheader"><div class="profile-sub-heading">Service Overview</div><div class="profile-sub-underline"></div></div>
<div class="card-body">
<div class="row"><div class="col-sm-5"><p class="mb-0 bold texth">Total Experience</p></div><div class="col-sm-7"><p class="text-muted mb-0"><span class="border-text">0 Years 0 Months 0 Days</span></p></div></div>
<div class="row margin-top-ten"><div class="col-sm-5"><p class="mb-0 bold texth">Total NCP Days</p></div><div class="col-sm-7"><p class="text-muted mb-0"><span class="border-text">0 Days</span></p></div></div>
</div>
</div></div>
<div class="col-lg-8 padding_zero service-history-timeline"><div class="card custom-card box-shadow common-border">
<div class="card-header cheader"><div class="profile-sub-heading">Service History</div><div class="profile-sub-underline"></div></div>
<div class="card-body"><ul class="timeline">
{item(2, 'Jan 2024 - Present', 'EXAMPLE ESTABLISHMENT ONE', SESSION_IDS[0], '01-Jan-2024', '')}<hr class="hr service-history-hr">
{item(1, 'Jan 2020 - Dec 2023', 'EXAMPLE ESTABLISHMENT TWO', SESSION_IDS[1], '01-Jan-2020', '31-Dec-2023')}</ul></div>
</div></div>
</div></div>
'''
    return logged_in('EPFO | Member Passbook | Service History', 'service-history', content)


UNKNOWN = head('EPFO | Member Passbook') + '''<body>
<div class="container"><h3>Service Unavailable</h3><p>The service is temporarily unavailable. Please try again later.</p></div>
</body>
</html>
'''

PAGES = {
    # The pages a session goes through. EPFO sends a phone the same pages; the login page after
    # Logout, and after a session it ended, is the login page again.
    'synthetic/passbook-login.html': login(),
    'synthetic/passbook-login-otp.html': login(otp=True),
    'synthetic/passbook-home.html': home(SESSION_IDS, ZEROS, '0'),
    'synthetic/mobile-passbook-home.html': home(SESSION_IDS, ZEROS, '0', mobile=True),
    'synthetic/passbook-view-member1.html': passbook_view(),
    'synthetic/mobile-passbook-view-member1.html': passbook_view(),
    'synthetic/passbook-service-history.html': service_history(),
    'synthetic/passbook-logged-out.html': login(),
    'synthetic/passbook-back-after-logout.html': login(),
    # The home with balances, read whole.
    'desktop/home.html': home(),
    'desktop/home-duplicate-last4.html': home(ids=DUPLICATE_IDS),
    # Refused whole: each changes one thing on the home above.
    'desktop/home-mismatch.html': home(total='5,57,311'),
    'desktop/home-zero.html': home(balances=ZEROS, total='0'),
    'desktop/home-bad-amount.html': home(balances=['4,52,310.0X'] + HOME_BALANCES[1:]),
    'desktop/home-loading.html': home(balances=ZEROS, total=''),
    'desktop/home-dialog.html': home(after=dialog('Notice', 'The passbook will be updated after the next contribution.')),
    'desktop/security-prompt.html': home(after=dialog('Password', 'Your password has expired. Please change your password to continue.')),
    'desktop/unknown.html': UNKNOWN,
}

for name, html in PAGES.items():
    path = os.path.join(HERE, name)
    os.makedirs(os.path.dirname(path), exist_ok=True)
    with open(path, 'w', encoding='utf-8') as f:
        f.write(html)
print(f'wrote {len(PAGES)} pages to synthetic/ and desktop/')
