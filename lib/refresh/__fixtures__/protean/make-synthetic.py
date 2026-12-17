#!/usr/bin/env python3
"""
Writes the Protean fixture pages: hand-written HTML in the shape of Protean's real pages (the tags,
ids, classes and table layout kupraki's capture showed on 2026-12-17), with made-up names, PRAN,
dates, units, NAVs and amounts. No real page and no value from one is in this folder: real pages
never go into git (kupraki, 2026-12-17). They are checked only on kupraki's machine by
protean-capture.local.test.ts.

Run from the repository root: python3 lib/refresh/__fixtures__/protean/make-synthetic.py
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'desktop')


def indian(n, decimals):
    """1234567.5 -> '12,34,567.50' (Indian grouping)."""
    whole, frac = f'{n:.{decimals}f}'.split('.')
    if len(whole) > 3:
        head, tail = whole[:-3], whole[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        whole = ','.join(groups + [tail])
    return f'{whole}.{frac}'


# Made-up scheme rows: (fund words, class, units, NAV). Values are units x NAV, to the paisa.
TIER1 = [('UTI RETIREMENT SOLUTIONS LIMITED', 'E', 2500.0, 56.789),
         ('UTI RETIREMENT SOLUTIONS LIMITED', 'C', 3000.0, 38.1234),
         ('UTI RETIREMENT SOLUTIONS LIMITED', 'G', 10000.0, 27.4321)]
TIER2 = [('SBI PENSION FUNDS PRIVATE LIMITED', 'E', 1000.0, 30.0)]

HEAD = '''<html>
<head>
<meta http-equiv="X-UA-Compatible" content="IE=Edge">
<title>Welcome to Central Record Keeping Agency</title>
<link rel="stylesheet" type="text/css" href="/Static/css/CRA.css">
<link href="/Static/css/jqueryslidemenu.css" rel="stylesheet" type="text/css">
<script src="/Static/jsFiles/jquery.min.js"></script>
<style></style>
</head>
<body>
'''
FOOT = '''<div class="footer"><a href="https://npscra.proteantech.in" style="text-align:left;">Home</a></div>
</body>
</html>
'''

WELCOME = '''<table width="95%" cellspacing="0" cellpadding="0" border="0" align="center">
<tbody><tr height="20">
<td valign="middle" align="left" class="welcome-txt">Welcome Asha Example-000011112222 </td>
<td align="right" valign="middle" class="welcome-txt" style="padding-right: 15px;">05-Jan-2026</td>
<td valign="middle" align="right" class="welcome-txt"><a href="javascript:openPage('/LogonHome','Home Pwd')">Home</a> | <span class="shortlink-pad"> </span> <a href="javascript:openPage('/Log-Off','Log-Off')">Logout</a> </td>
</tr></tbody></table>
'''


def sub(items):
    return '<ul> <li> </li> ' + ' '.join(f'<li> <a href="javascript:openPage(\'/Page\',\'{t}\')">{t} </a> </li>' for t in items) + ' </ul>'


def menu(swap=False):
    statement = ['Transaction Statement', 'Holding Statement', 'Voluntary Statement', 'Billing Statement']
    if swap:
        statement = ['Holding Statement', 'Transaction Statement', 'Voluntary Statement', 'Billing Statement']
    return f'''<table width="100%" border="0" cellpadding="0" cellspacing="0" style="table-layout: fixed;"><tbody><tr>
<td align="left" valign="top"><div id="myslidemenu" class="jqueryslidemenu"><nav>
<ul class="nav" style="float: left">
<li> <a>Make Transaction </a> {sub(['Set your Scheme Allocation', 'Contribution Online', 'Change PFM-Asset Class'])} </li>
<li> <a>Manage My Account </a> {sub(['Subscriber Profile', 'Change Password'])} </li>
<li> <a>Account Statement </a> {sub(statement)} </li>
<li> <a>Track Transaction </a> {sub(['Track Scheme - NAV'])} </li>
</ul></nav></div></td></tr></tbody></table>
'''


def popups(location='none', shifting='none'):
    return f'''<div class="popupContainer" id="ajaxLoaderforloginissue" style="display: none;"><div class="popupWindow"><h5>Please wait..</h5></div></div>
<div class="popupContainer" id="shiftingPopUp2" style="display: {shifting};"><div class="popupWindow showAckGenMsg" style="position:absolute;top:100px;left:25%;width:50%;">
<fieldset><legend>Migrate to NPS Regular</legend><input type="button" id="shiftingproceed" value="Proceed" class="button"> <input type="button" id="shiftingclose" value="Close" class="button"></fieldset></div></div>
<div class="popupContainer" id="geolocationTagMsg" style="display: {location};">
<div class="popupWindow showAckGenMsg" style="padding-top:4px;position:absolute;top:100px;left:25%;width:50%;">
<fieldset><legend>Location Monitoring</legend>
<p style="margin-top: 22px;"> To enhance your experience, we need access to your location. </p>
<div id="delconfirm" style="color: #FF1D08"><b><p id="status" style="color: #FF1D08"></p></b></div>
<div style="width: 200px; margin: 20px auto;">
<input type="button" style="margin:0px 14px 0px 14px;" value="I Agree" class="button">
<input type="button" value="Cancel" class="button" style="float:left">
</div></fieldset></div>
<div class="popupOverlay"></div>
</div>
'''


def login():
    form = '''<form name="logonPwdForm" method="post" action="/CRA/LogonPwd.do" autocomplete="off">
<input type="radio" id="npsradio" name="plantype" checked> NPS <input type="radio" id="upsradio" name="plantype"> UPS
<input type="radio" id="loginOpt" name="loginOpt" checked> PRAN <input type="radio" id="loginOpt1" name="loginOpt"> PAN
<input type="hidden" id="saltpwd1" name="s"><input type="hidden" id="fourpwd1" name="f"><input type="hidden" id="keypwd1" name="k">
<label id="userlabel">PRAN NPS</label> <input type="text" name="userID" maxlength="12">
<label>Password</label> <input type="password" id="passwordId1" name="password" maxlength="25">
<table><tr><td id="captcha"><img class="captch_img" src="data:image/jpg;base64,SYNTHETIC"></td></tr></table>
<label>Enter Captcha</label> <input type="text" id="captchaVal" name="subCaptchaVal" maxlength="4">
<div class="shadow-element1"><ul><input type="checkbox" name="terms"> I understand that, <li>My User ID/PRAN &amp; Password is confidential &amp; not to be disclosed.</li></ul></div>
<input type="submit" class="submitbutton" value="Submit">
</form>
<form name="logonPwdForm" method="post" action="/CRA/LogonPwd.do" style="display: none;">
<input type="text" id="pan" maxlength="10"> <input type="password" id="URN" maxlength="6"> <input type="button" id="sendOTP" value="Send OTP">
<input type="text" name="userID" maxlength="12">
</form>
<form id="LogonDSC"><input type="password" id="passwordId" maxlength="25"></form>
<div class="popupContainer" id="showPopUp" style="display: none;"><div class="popupWindow"><h5>Please wait..</h5></div></div>
'''
    return HEAD + '<h3>Subscribers</h3>\n' + form + '<h3>Nodal Offices / Other Intermediaries</h3>\n' + FOOT


def landing(location='none', shifting='none', extra=''):
    return (HEAD + WELCOME + menu() + '<div class="swasthya-card"><h4 class="swasthya-title">Health cover</h4><button class="activate-btn">Activate</button></div>\n'
            + '<div id="errorDivId" hidden><h5>No records found for this report.</h5></div>\n' + extra + popups(location, shifting) + FOOT)


def scheme_rows(tier, rows, tweak=None):
    """The schemes of one tier as Protean's summary rows, plus the Total row."""
    roman = 'I' if tier == 1 else 'II'
    out, units, amount = [], 0.0, 0
    for i, (fund, cls, u, nav) in enumerate(rows):
        value = round(u * nav * 100)
        cells = [f'NPS TRUST- A/C {fund} SCHEME {cls} - TIER {roman} POP', indian(u, 4), '0.0000', indian(u, 4), f'{nav:.4f}',
                 indian(value / 100, 2), '0.00', indian(value / 100, 2)]
        if tweak:
            cells = tweak(i, cells)
        units += u
        amount += value
        tds = ''.join(f'<td align="{"left" if j == 0 else "right"}" class="tabledetails4"> {c} </td> ' for j, c in enumerate(cells))
        out.append(f'<tr> {tds}</tr>')
    totals = [indian(units, 4), indian(amount / 100, 2), indian(amount / 100, 2)]
    return out, totals


SUMMARY_HEAD = ''.join(f'<td align="center" class="tdColumnDetails-new1" valign="middle"> {h} </td> ' for h in [
    'Scheme Name', 'Total Units', 'Blocked <br> Units', 'Free Units', 'NAV (Rs.)', 'Amount <br> (Rs.)', 'Amount in <br> Transition <br> (Rs.)',
    'Total Value <br> of Scheme <br> (Rs.)'])


def table(title, cols, body):
    return (f'<table width="100%" class="table-newnorow" border="0" cellspacing="0" cellpadding="3"> <tbody> <tr> '
            f'<td class="tdColumnDetails" colspan="{cols}"> {title} </td> </tr> {body} </tbody> </table>\n')


def empty_section(title, prefs=True):
    none8 = '</tbody> <tbody id="mycolor"> <tr> <td class="tabledetails4" colspan="8"> No Record Found </td> </tr>'
    out = f'<table width="100%"><tbody><tr><td class="pageheading"> {title} </td></tr><tr><td>\n'
    if prefs:
        out += table('Current Scheme Preference', 3, '</tbody> <tbody id="mycolor"> <tr> <td class="tabledetails4" colspan="3"> No Record Found </td> </tr>')
    out += table('Account Summary', 8, none8) + table('Investment Pending Realization', 3, none8)
    return out + '</td></tr></tbody></table>\n'


def data_section(title, tier, rows, tweak=None, totals_tweak=None, headers=SUMMARY_HEAD):
    trs, totals = scheme_rows(tier, rows, tweak)
    if totals_tweak:
        totals = totals_tweak(totals)
    total = ('<tr> <td align="center" colspan="2" class="tdColumnDetails-new1"> Total </td> <td class="tdColumnDetails-new1"> </td> '
             f'<td class="tdColumnDetails-new1"> <b>{totals[0]}</b> </td> <td class="tdColumnDetails-new1"> </td> '
             f'<td class="tdColumnDetails-new1"> <b>{totals[1]}</b> </td> <td class="tdColumnDetails-new1"> </td> '
             f'<td class="tdColumnDetails-new1"> <b>{totals[2]}</b> </td> </tr>')
    prefs = ''.join(f'<tr> <td class="tabledetails4"> NPS TRUST- A/C {f} SCHEME {c} </td> <td class="tabledetails4"> 30.00% </td> </tr>' for f, c, _, _ in rows)
    out = f'<table width="100%"><tbody><tr><td class="pageheading"> {title} </td></tr><tr><td>\n'
    out += table('Current Scheme Preference', 3, f'</tbody> <tbody id="mycolor"> {prefs}')
    out += table('Account Summary For Current Schemes', 8, f'<tr> {headers}</tr> </tbody> <tbody id="mycolor"> {" ".join(trs)} {total}')
    out += table('Investment Pending Realization', 3, '</tbody> <tbody id="mycolor"> <tr> <td class="tabledetails4" colspan="8"> No Record Found </td> </tr>')
    return out + '</td></tr></tbody></table>\n'


def status_table(tier2='Not Activated', tier1='Active'):
    def row(label, a, b='-', c='-', d='-'):
        return f'<tr> <td class="new_td1"><b>{label}</b></td> <td class="new_text2">{a}</td> <td class="new_text2">{b}</td> <td class="new_text2">{c}</td> <td class="new_text2">{d}</td> </tr>'
    return ('<table width="100%" align="center" class="new_tableb"><tbody>'
            '<tr> <td class="new_td1"></td> <td class="new_td1">Tier I</td> <td class="new_td1">Tier I Pension Scheme (UPS)</td> <td class="new_td1">Tier II</td> <td class="new_td1">Tier II-Tax Saver</td> </tr>'
            + row('Registration Date', '01-Jan-2020', '-', '01-Jan-2021' if tier2 == 'Active' else '-')
            + row('Status', tier1, 'Not Activated', tier2, 'Not Activated')
            + row('Scheme Choice', 'Active Choice', '-', 'Active Choice' if tier2 == 'Active' else '-')
            + row('Bank Name', 'Example Bank')
            + '</tbody></table>\n')


def holding(sections=None, pran=1, tier2='Not Activated', tier1='Active', title='Statement of Holding for NPS'):
    if sections is None:
        sections = [data_section('Tier I Account Holding Summary', 1, TIER1), empty_section('Tier I Pension Scheme (UPS)', prefs=False),
                    empty_section('Tier II Account Holding Summary'), empty_section('Tier II Tax Saver Account Holding Summary')]
    header = ''.join('<tr> <td id="pranhdr" class="new_td1"><b>PRAN</b></td> <td id="pranno" class="new_text2">000011112222</td> </tr>' for _ in range(pran))
    return (HEAD + WELCOME + menu() + f'<span id="tableheader1" class="pageheading">{title}</span> <span id="stddate">Statement Generation Date : <span>Jan 05, 2026</span></span>\n'
            f'<table width="100%" align="center" class="new_tableb"><tbody>{header}<tr> <td id="prannamehdr" class="new_td1"><b>Subscriber Name</b></td> <td id="pranname" class="new_text2">Asha Example</td> </tr></tbody></table>\n'
            + status_table(tier2, tier1) + ''.join(sections)
            + '<div class="popupContainer" id="ajaxLoaderforloginissue" style="display: none;"><div class="popupWindow"><h5>Please wait..</h5></div></div>\n' + FOOT)


def logged_out():
    return HEAD + '<h5>Please wait..</h5><h5>You have successfully logged out</h5><h5>Browser will be closed Automatically within 5 seconds...Wait</h5><a class="link" href="/CRA/">Login</a>\n' + FOOT


def cell(i, j, v):
    return lambda k, cells: [v if (k == i and n == j) else c for n, c in enumerate(cells)]


T1 = 'Tier I Account Holding Summary'
REST = [empty_section('Tier I Pension Scheme (UPS)', prefs=False), empty_section('Tier II Account Holding Summary'), empty_section('Tier II Tax Saver Account Holding Summary')]
BAD_HEAD = SUMMARY_HEAD.replace('Total Units', 'TMP').replace('Free Units', 'Total Units').replace('TMP', 'Free Units')

PAGES = {
    'login.html': login(),
    'landing-notice.html': landing(location='block'),
    'landing.html': landing(),
    'landing-other-notice.html': landing(shifting='block'),
    'landing-two-notices.html': landing(location='block', shifting='block'),
    'security.html': landing(extra='<div><h4>Change your password</h4><input type="password" id="newPwd"></div>\n'),
    'menu-moved.html': HEAD + WELCOME + menu(swap=True) + popups() + FOOT,
    'holding.html': holding(),
    'holding-two-tiers.html': holding([data_section(T1, 1, TIER1), REST[0], data_section('Tier II Account Holding Summary', 2, TIER2), REST[2]], tier2='Active'),
    'holding-notice.html': holding().replace('</body>', popups(shifting='block') + '</body>'),
    # Refused whole: each breaks one check.
    'holding-sum-off.html': holding([data_section(T1, 1, TIER1, totals_tweak=lambda t: [t[0], t[1], '5,30,663.71'])] + REST),
    'holding-units-off.html': holding([data_section(T1, 1, TIER1, totals_tweak=lambda t: ['15,500.0001', t[1], t[2]])] + REST),
    'holding-amount-total-off.html': holding([data_section(T1, 1, TIER1, totals_tweak=lambda t: [t[0], '5,30,663.71', t[2]])] + REST),
    'holding-value-off.html': holding([data_section(T1, 1, TIER1, tweak=lambda k, c: c if k else c[:5] + ['2,74,331.00', '0.00', '2,74,331.00'],
                                                     totals_tweak=lambda t: [t[0], '5,30,673.70', '5,30,673.70'])] + REST),
    'holding-blocked.html': holding([data_section(T1, 1, TIER1, tweak=cell(0, 2, '10.0000'))] + REST),
    'holding-transition.html': holding([data_section(T1, 1, TIER1, tweak=cell(0, 6, '100.00'))] + REST),
    'holding-free-differs.html': holding([data_section(T1, 1, TIER1, tweak=cell(0, 3, '9,990.0000'))] + REST),
    'holding-amount-differs.html': holding([data_section(T1, 1, TIER1, tweak=cell(0, 7, '2,74,322.00'))] + REST),
    'holding-unknown-scheme.html': holding([data_section(T1, 1, TIER1, tweak=cell(0, 0, 'NPS TRUST- A/C SOME OTHER FUND SCHEME G - TIER I POP'))] + REST),
    'holding-name-tier.html': holding([data_section(T1, 1, TIER1, tweak=cell(0, 0, 'NPS TRUST- A/C UTI RETIREMENT SOLUTIONS LIMITED SCHEME G - TIER II POP'))] + REST),
    'holding-repeat.html': holding([data_section(T1, 1, TIER1[:1] * 2)] + REST),
    'holding-columns.html': holding([data_section(T1, 1, TIER1, headers=BAD_HEAD)] + REST),
    'holding-tier2-inactive.html': holding([data_section(T1, 1, TIER1), REST[0], data_section('Tier II Account Holding Summary', 2, TIER2), REST[2]]),
    'holding-tax-saver-rows.html': holding([data_section(T1, 1, TIER1), REST[0], REST[1], data_section('Tier II Tax Saver Account Holding Summary', 2, TIER2)]),
    'holding-unknown-section.html': holding([data_section(T1, 1, TIER1)] + REST + [empty_section('Tier III Account Holding Summary')]),
    'holding-no-tier1.html': holding(REST),
    'holding-two-pran.html': holding(pran=2),
    'holding-zero.html': holding([data_section(T1, 1, [(f, c, 0.0, 0.0) for f, c, _, _ in TIER1])] + REST),
    'logged-out.html': logged_out(),
}

os.makedirs(OUT, exist_ok=True)
for name, html in PAGES.items():
    with open(os.path.join(OUT, name), 'w') as f:
        f.write(html)
print(f'wrote {len(PAGES)} pages to {os.path.relpath(OUT)}')
