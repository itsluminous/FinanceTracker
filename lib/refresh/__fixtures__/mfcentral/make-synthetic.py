#!/usr/bin/env python3
"""Writes MF Central's SYNTHETIC pages and expected.json.

Every page here is hand-written in the shape MF Central's investor site served on 2026-12-19 to
the Android WebView's user agent (kupraki's capture, which stays outside the repository): the tags,
ids, classes and labels the reader's selectors read, with made-up fund houses and schemes (all
start with ZZ), folios, units, NAVs and amounts. It reads no other file. Run it from this folder,
then run the tests:

    python3 make-synthetic.py
"""
import json
import os

A = 'https://app.mfcentral.com'
SIGNIN = f'{A}/investor/signin'
HOME = f'{A}/portal/home'
PORTFOLIO = f'{A}/portal/portfolio'
GROUP = f'{A}/portal/zz-fund-house/Z'
TITLE_SIGNIN = 'Investor Login - Sign In | MFCentral'
TITLE_HOME = 'Dashboard - Home | MFCentral'
TITLE_PORTFOLIO = 'Dashboard - Portfolio | MFCentral'
TITLE_GROUP = 'Dashboard - Portfolio Scheme Details - Z | MFCentral'

LABEL = {'fund_equity': 'Equity fund', 'fund_debt': 'Debt fund'}
UNREADABLE = [{'ref': 'unreadable', 'kind': 'fund_equity', 'label': 'Equity fund', 'valuePaise': None}]


def rupees(paise, zero_bare=True):
    """Paise as MF Central shows them: a rupee sign, Indian grouping, two decimals; a bare 0."""
    if paise == 0 and zero_bare:
        return '\u20b90'
    r, p = divmod(paise, 100)
    s = str(r)
    if len(s) > 3:
        head, tail = s[:-3], s[-3:]
        groups = []
        while len(head) > 2:
            groups.insert(0, head[-2:])
            head = head[:-2]
        if head:
            groups.insert(0, head)
        s = ','.join(groups + [tail])
    return f'\u20b9{s}.{p:02d}'


def units_text(milli):
    w, f = divmod(milli, 1000)
    return f'{w:,}.{f:03d}'


# ---- the made-up holdings ---------------------------------------------------------
# (name, asset class tag, sub-type tag, units in thousandths, NAV in ten-thousandths, kind)
# The value is units times the 4-decimal NAV, rounded to the paisa; the page shows the NAV to 2.

def scheme(name, asset, sub, units_milli, nav_e4, kind):
    value = round(units_milli * nav_e4 / 100_000) if units_milli else 0
    return {'name': name, 'asset': asset, 'sub': sub, 'units': units_milli, 'nav': nav_e4, 'value': value, 'kind': kind}


FUND_HOUSES = {
    'soa': [
        {'name': 'ZZ Alpha Mutual Fund', 'folio': '0000001234', 'schemes': [
            scheme('ZZ Alpha Flexi Cap Fund - Direct Plan - Growth Option', 'EQUITY', 'Equity(G)', 1234567, 456789, 'fund_equity'),
            scheme('ZZ Alpha Liquid Fund - Direct Plan - Growth', 'LIQUID', 'LIQUID', 0, 30001234, 'fund_debt'),
        ]},
        {'name': 'ZZ BETA MUTUAL FUND', 'folio': '00005678', 'schemes': [
            scheme('ZZ BETA ARBITRAGE FUND DIRECT GROWTH', 'EQUITY', 'Arbitrage Fund', 800000, 251234, 'fund_debt'),
            scheme('ZZ Beta Nifty 50 Index Fund Direct Growth', 'EQUITY', 'Index Fund', 300250, 2105555, 'fund_equity'),
        ]},
        {'name': 'ZZ Gamma Mutual Fund', 'folio': '0000000099', 'schemes': [
            scheme('ZZ Gamma Short Term Fund - Direct Plan - Growth Option', 'DEBT', 'STP', 1000000, 314159, 'fund_debt'),
        ]},
    ],
    'demat': [
        {'name': 'ZZ Alpha Mutual Fund', 'folio': '00004321', 'schemes': [
            scheme('ZZ Alpha Technology Fund Direct Growth', 'EQUITY', 'Equity(S)', 50000, 1502468, 'fund_equity'),
        ]},
    ],
}


def imul(a, b):
    return (a * b) & 0xFFFFFFFF


def hash13(s):
    """The adapter's hash13, in Python: 13 hex digits of a 52-bit hash of the folded text."""
    h1 = (0xDEADBEEF ^ 0x6D2B79F5) & 0xFFFFFFFF
    h2 = 0x41C6CE57
    for ch in s:
        c = ord(ch)
        h1 = imul(h1 ^ c, 2654435761)
        h2 = imul(h2 ^ c, 1597334677)
    h1 = imul(h1 ^ (h1 >> 16), 2246822507) ^ imul(h2 ^ (h2 >> 13), 3266489909)
    h2 = imul(h2 ^ (h2 >> 16), 2246822507) ^ imul(h1 ^ (h1 >> 13), 3266489909)
    n = 4294967296 * (1048575 & h2) + h1
    return format(n, 'x').rjust(13, '0')


def fold(s):
    import unicodedata
    return ' '.join(unicodedata.normalize('NFKC', s).split()).upper()


def holdings_of(section, house):
    out = []
    for s in house['schemes']:
        if s['value'] == 0:
            continue
        ref = f"{'s' if section == 'soa' else 'd'}{house['folio'][-4:]}-{hash13(fold(s['name']))}"
        out.append({'ref': ref, 'kind': s['kind'], 'label': LABEL[s['kind']], 'valuePaise': s['value'],
                    'units': s['units'] / 1000, 'priceMicros': round(s['nav'] / 100) * 10000})
    return out


# ---- page parts ---------------------------------------------------------------------

HEAD = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>{title}</title></head><body><div id="root">'
TAIL = '</div></body></html>'

HEADER = (
    '<header class=""><div class="maxWidth"><a class="mobile-toggle mobile_mode" aria-hidden="true" tabindex="-1">'
    '<img src="/images/hamburger.svg" alt="" aria-hidden="true"></a><a class="header-logo" href="/portal/home" role="link" '
    'tabindex="0" aria-label="MFCentral logo"><img src="/images/logo.svg" alt="MFCentral logo"></a><div class="dashboard-header-links">'
    '<button class="MuiButtonBase-root MuiButton-root MuiButton-text more-dropdown-btn" tabindex="0" type="button" '
    'aria-label="More options menu, collapsed" aria-expanded="false" aria-haspopup="true"><span class="MuiButton-label">'
    '<img src="/images/more.svg" alt="" aria-hidden="true"></span></button>'
    '<button class="MuiButtonBase-root MuiButton-root MuiButton-text notifications-dropdown-btn" tabindex="0" type="button" '
    'aria-label="Notifications menu, collapsed" aria-expanded="false" aria-haspopup="true"><span class="MuiButton-label">'
    '<img src="/images/bell-white.svg" alt="" aria-hidden="true"></span></button>'
    '<button class="MuiButtonBase-root MuiButton-root MuiButton-text profile-dropdown-btn" tabindex="0" type="button" '
    'aria-label="Profile menu, collapsed" aria-expanded="false" aria-haspopup="menu"><span class="MuiButton-label">'
    '<img src="/images/profile.svg" alt="" aria-hidden="true"><span aria-hidden="true">ZZZZZ0000Z</span></span></button>'
    '</div></div></header>'
)


def nav(open_=False, current='Home'):
    items = [('Home', 'Home', 'Home'), ('Portfolio', 'Portfolio', 'Portfolio'), ('Invest', 'Transact', None),
             ('Service Requests', 'Service Requests', None), ('Track', 'Track Status', None), ('SEBI CAS', 'Statement', None)]
    lis = ['<li><button class="mobile_mode mobile-toggle-close" aria-label="Close navigation menu">'
           '<img src="/images/close.svg" alt="" aria-hidden="true"></button></li>']
    for aria, label, _ in items:
        active = ' class="active" aria-current="page"' if label == current else ' class=""'
        lis.append(f'<li><a{active} aria-label="{aria}" tabindex="0" role="button"><img src="/images/i.svg" alt=""><span>{label}</span></a></li>')
    state = 'active' if open_ else 'false'
    return f'<div class="db-content-left {state}"><nav aria-label="Main Navigation" aria-live="polite"><ul class="link2">{"".join(lis)}</ul></nav></div>'


def info(label, value, h='h5', gain=False):
    extra = ' <span class="profit"><img src="/images/profit-arrow.svg">0.00%</span>' if gain else ''
    return f'<div class="list-cards-bottom-info"><{h}><img src="/images/i.svg" alt="">{label}</{h}><p>{value}{extra}</p></div>'


def banner_totals(invested, market, gain):
    return ('<div class="db-portfolio-bottom">'
            f'<div class="db-portfolio-info"><h6>Invested Value</h6><p>{invested}</p></div>'
            f'<div class="db-portfolio-info"><h6>Market Value</h6><p>{market}</p></div>'
            f'<div class="db-portfolio-info"><h6>Gain/Loss (Absolute)</h6><p>{gain}<span><img src="/images/profit.svg" alt=""> + 0.00 %</span></p></div>'
            '</div>')


def dialog(title):
    return ('<div role="presentation" class="MuiDialog-root" style="position: fixed; z-index: 1300; inset: 0px;">'
            '<div class="MuiBackdrop-root" aria-hidden="true"></div><div class="MuiDialog-container" role="none presentation" tabindex="-1">'
            f'<div class="MuiPaper-root MuiDialog-paper" role="dialog"><h3>{title}</h3><p>Made-up notice text.</p>'
            '<button class="MuiButtonBase-root customBtn" tabindex="0" type="button"><span class="MuiButton-label">OK</span></button>'
            '</div></div></div>')


def popover(pid, items):
    lis = ''.join(f'<a class="MuiButtonBase-root MuiListItem-root" tabindex="0" role="menuitem" aria-disabled="false">{i}</a>' for i in items)
    return (f'<div role="presentation" class="MuiPopover-root" id="{pid}" style="position: fixed; z-index: 1300; inset: 0px;">'
            '<div aria-hidden="true" style="z-index: -1; position: fixed; inset: 0px;"></div>'
            '<div class="MuiPaper-root MuiPopover-paper" tabindex="-1">'
            f'<ul class="MuiList-root" role="menu" aria-label="Menu">{lis}</ul></div></div>')


def signed_in(title, main, aria='Home', drawer=False, current='Home', extra=''):
    return (HEAD.format(title=title) + HEADER + f'<div class="db-content home ">{nav(drawer, current)}'
            f'<main class="db-content-right " id="db-content-right" tabindex="0" aria-label="{aria}"><div class="maxWidth">{main}</div></main>'
            '</div>' + extra + TAIL)


# ---- pages -----------------------------------------------------------------------------

def signin_intro():
    return (HEAD.format(title=TITLE_SIGNIN) + '<div class="login-intro"><div class="slick-slider"><p>Made-up slide.</p></div>'
            '<button class="customBtn" type="button">Get Started</button><button class="customBtn login-btn" type="button">Login</button></div>' + TAIL)


def signin_form(message=''):
    note = f'<p class="Mui-error">{message}</p>' if message else ''
    return (HEAD.format(title=TITLE_SIGNIN) + '<form><h3>Dear Investor</h3><p>Sign in to experience a wide range of services</p>'
            '<label for="textinput">Enter PAN / PEKRN</label><input id="textinput" name="userId" type="text" autocomplete="off">'
            '<div class="toggle-tabs"><a class="active">Password</a><a>OTP</a></div>'
            '<label for="outlined-adornment-password">Enter Password</label><input id="outlined-adornment-password" name="password" type="password" autocomplete="off">'
            f'{note}<div class="g-recaptcha"></div><button id="submit-id" type="submit">Sign In</button>'
            '<a href="/investor/forgot-password">Forgot Password?</a></form>' + TAIL)


def security_question():
    return (HEAD.format(title='Investor Login - Sign In Security Questions | MFCentral') + '<form><h3>Security Question</h3>'
            '<label for="textinput">Security Question</label><textarea id="textinput" name="question" disabled rows="1"></textarea>'
            '<label for="outlined-adornment-password">Answer</label><input id="outlined-adornment-password" name="answer" type="password" autocomplete="off">'
            '<a>Reset Security Questions?</a><button id="submit-id" type="submit">Submit</button></form>' + TAIL)


DASHBOARD_MAIN = (
    '<div><div tabindex="0" class="db-cards db-banner db-welcome"><h3><b>Welcome, </b> ZZZZZ0000Z</h3>'
    '<p>Explore our exciting range of services</p></div><div class="MuiGrid-root db-grid-boxes db-quick-link-boxes">'
    '<a><div tabindex="0" class="db-cards db-grid-portfolio"><h3>View <span> Portfolio</span></h3></div></a>'
    '<a><div tabindex="0" class="db-cards db-grid-track"><h3><span>Transact</span></h3></div></a>'
    '<a><div tabindex="0" class="db-cards db-grid-nct"><h3>Submit <span> Service Requests</span></h3></div></a></div></div>'
)


def dashboard(drawer=False, extra=''):
    return signed_in(TITLE_HOME, DASHBOARD_MAIN, drawer=drawer, extra=extra)


def house_card(house, value_paise=None, invest=0):
    value = sum(s['value'] for s in house['schemes']) if value_paise is None else value_paise
    return (f'<a class="list-cards-single-link" tabindex="0" role="button" aria-label="View details for {house["name"]}">'
            '<div class="list-cards-single"><div class="list-cards-top"><div class="list-cards-image"><img src="/images/logo.svg" alt="" class="list-logo"></div>'
            f'<h3>{house["name"]}</h3><p>Holding Percentage : <span>0.00%</span></p></div>'
            '<div class="list-cards-bottom">' + info('Invested Value', rupees(invest or value)) + info('Market Value', rupees(value))
            + info('Gain/Loss (Absolute)', rupees(0), gain=True) + '</div></div></a>')


def portfolio(section, panel='fund', houses=None, card_values=None, total=None, count=None, holding_type='All Holdings'):
    houses = FUND_HOUSES[section] if houses is None else houses
    values = [sum(s['value'] for s in h['schemes']) for h in houses] if card_values is None else card_values
    total = sum(values) if total is None else total
    soa_sel = section == 'soa'
    tabs = (
        '<div class="portfolio-details-tabs portfolio-demat-tabs segmented-control segmented-control-2" role="tablist" aria-label="Holding type">'
        f'<button class="segmented-control-segment{" active" if soa_sel else ""}" role="tab" aria-selected="{str(soa_sel).lower()}" '
        f'id="portfolio-demat-tabs-tab-0" tabindex="0" type="button">SoA Holdings{"" if soa_sel else "<span class=\"sr-only\">, not selected</span>"}</button>'
        f'<button class="segmented-control-segment{"" if soa_sel else " active"}" role="tab" aria-selected="{str(not soa_sel).lower()}" '
        f'id="portfolio-demat-tabs-tab-1" tabindex="0" type="button">Demat Holdings{"<span class=\"sr-only\">, not selected</span>" if soa_sel else ""}</button></div>'
    )
    note = '' if soa_sel else '<div class="demat-holding-note"><p>Please note: Your DEMAT holdings are sourced from NSDL &amp; CDSL.</p></div>'
    banner = (f'<div tabindex="0" class="db-cards db-banner db-portfolio"><div><h3>My <b>Portfolio</b></h3></div>{note}'
              + banner_totals(rupees(total, False), rupees(total, False), rupees(0, False)) + '</div>')
    if soa_sel:
        names = [('Asset Allocation', 0), ('Asset Class wise Details', 1), ('Fund House wise Details', 2)]
    else:
        names = [('Fund House wise Details', 0)]
    want = 'Fund House wise Details' if panel == 'fund' else 'Asset Allocation'
    btns = ''.join(
        f'<button class="segmented-control-segment{" active" if n == want else ""}" role="tab" aria-selected="{str(n == want).lower()}" '
        f'id="portfolio-funds-tabs-tab-{i}" tabindex="0" type="button">{n}{"" if n == want else "<span class=\"sr-only\">, not selected</span>"}</button>'
        for n, i in names)
    main_tabs = f'<div class="portfolio-details-tabs portfolio-details-main-tab segmented-control" role="tablist" aria-label="Portfolio breakdown">{btns}</div>'
    if panel == 'fund':
        cards = ''.join(house_card(h, v) for h, v in zip(houses, values))
        n = len(houses) if count is None else count
        body = (
            '<div role="tabpanel" class="portfolio-details"><div class="portfolio-details-tabs-content"><div class="portfolio-details-amc">'
            '<div class="portfolio-details-filter"><div class="MuiFormControl-root"><input id="search-amc" placeholder="Search Fund House" type="text" value=""></div>'
            f'<div role="status" aria-live="polite" style="position: absolute; left: -10000px;">{n} results found</div>'
            '<div class="portfolio-details-sortby"><p>Sort By :</p><div tabindex="0" role="button" aria-haspopup="listbox" id="portfolio-sortby">Select</div></div></div>'
            '<div class="holding-type-radio"><div class="mobile_mode"><div class="MuiFormControl-root"><label id="holding-type-mobile">Holding Type:</label>'
            f'<div tabindex="0" role="button" aria-haspopup="listbox" id="holding-type-dropdown">{holding_type}</div></div></div></div>'
            f'<div class="list-cards">{cards}</div></div></div></div>'
        )
    else:
        body = '<div role="tabpanel" class="portfolio-details"><p>equity - 000% Made-up allocation.</p></div>'
    main = f'<div class="portfolio-page">{tabs}<div role="tabpanel">{banner}{main_tabs}{body}</div></div>'
    return signed_in(TITLE_PORTFOLIO, main, aria='Portfolio', current='Portfolio')


def scheme_card(s, section, value_paise=None, as_on='( As on Friday, December 18, 2026)'):
    value = s['value'] if value_paise is None else value_paise
    right = ('<div class="list-cards-top-right"><a class="invest-more ">Invest More</a>'
             '<button class="MuiButtonBase-root MuiButton-root MuiButton-text" tabindex="0" type="button" id="invest-dots" aria-haspopup="true">'
             '<span class="MuiButton-label"><p><span></span><span></span><span></span></p></span></button></div>') if section == 'soa' else ''
    nav_text = rupees(round(s['nav'] / 100), False)
    units = units_text(s['units']) if s['units'] else '0.000'
    return (f'<div class="list-cards-single"><div class="list-cards-top"><h3>{s["name"]}</h3>{right}</div>'
            f'<div class="list-cards-tags"><span>{s["asset"]}</span><span>{s["sub"]}</span></div>'
            '<div class="list-cards-bottom">' + info('Invested Value', rupees(value)) + info('Market Value', rupees(value))
            + info('Gain/Loss (Absolute)', rupees(0), gain=True) + '</div>'
            f'<div class="list-cards-more-content"><div class="list-cards-more"><p>{as_on}</p></div>'
            '<div class="list-cards-show-nav-balance-units">' + info('NAV', nav_text) + info('Balance Units', units) + '</div></div></div>')


def group(section, house, schemes=None, values=None, total=None, folio=None, extra='', as_on=None):
    schemes = house['schemes'] if schemes is None else schemes
    values = [s['value'] for s in schemes] if values is None else values
    total = sum(values) if total is None else total
    cards = ''.join(scheme_card(s, section, v, **({'as_on': as_on} if as_on else {})) for s, v in zip(schemes, values))
    main = (
        '<div class="portfolio-schemes-page"><div tabindex="0" class="db-cards db-banner db-portfolio"><div><h3><a class="backbtn">'
        '<img src="/images/left-arrow-white.svg" alt=""></a><div class="list-cards-image"><img src="/images/logo.svg" alt="" class="list-logo"></div>'
        f'{house["name"]}</h3>' + banner_totals(rupees(total, False), rupees(total, False), rupees(0, False)) + '</div></div>'
        '<div class="portfolio-schemes-page-bottom"><div class="MuiGrid-root db-grid-boxes portfolio-schemes-grid"><div class="MuiGrid-root MuiGrid-item">'
        '<div class="portfolio-scheme-maxwidth"><div class="MuiFormControl-root portfolio-folio-drpdwn "><p>Select Folio  - </p> '
        f'<div class="MuiInputBase-root"><div tabindex="0" role="button" aria-haspopup="listbox" id="folio-dropdown">{house["folio"] if folio is None else folio}</div></div></div>'
        '<div class="portfolio-details-filter"><div class="portfolio-details-sortby"><p>Sort By :</p><div tabindex="0" role="button" aria-haspopup="listbox" id="portfolio-sortby">Select</div></div></div></div>'
        f'<div class="list-cards list-cards-fund portfolio-scheme-maxwidth">{cards}</div></div></div></div></div>'
    )
    return signed_in(TITLE_GROUP, main, aria='Fund house', current='Portfolio', extra=extra)


# ---- the files -------------------------------------------------------------------------

SOA, DEMAT = FUND_HOUSES['soa'], FUND_HOUSES['demat']
ALPHA, BETA, GAMMA = SOA
HYBRID = scheme('ZZ Beta Balanced Advantage Fund Direct Growth', 'EQUITY', 'Equity(G)', 100000, 1000000, 'fund_equity')
OFF = dict(ALPHA['schemes'][0], value=ALPHA['schemes'][0]['value'] + 10000)

PAGES = {
    'signin-intro': (SIGNIN, TITLE_SIGNIN, signin_intro(), 'login', None),
    'signin': (SIGNIN, TITLE_SIGNIN, signin_form(), 'login', None),
    'security-question': (SIGNIN, 'Investor Login - Sign In Security Questions | MFCentral', security_question(), 'login', None),
    'locked': (SIGNIN, TITLE_SIGNIN, signin_form('Your account is locked. Too many incorrect attempts.'), 'security_prompt', None),
    'dashboard-notice': (HOME, TITLE_HOME, dashboard(extra=dialog('Please Note')), 'login', None),
    'dashboard': (HOME, TITLE_HOME, dashboard(), 'home', None),
    'dashboard-menu': (HOME, TITLE_HOME, dashboard(drawer=True), 'home', None),
    'profile-menu': (HOME, TITLE_HOME, dashboard(extra=popover('profile-dropdown', ['My Profile', 'Logout'])), 'home', None),
    'portfolio-allocation': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('soa', panel='allocation'), 'accounts', None),
    'portfolio-soa': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('soa'), 'accounts', None),
    'portfolio-demat': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('demat'), 'accounts', None),
    'portfolio-soa-total-off': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('soa', total=sum(s['value'] for h in SOA for s in h['schemes']) + 100), 'accounts', None),
    'portfolio-soa-count-off': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('soa', count=2), 'accounts', None),
    'portfolio-soa-card-off': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('soa', card_values=[sum(s['value'] for s in h['schemes']) + (500 if h is GAMMA else 0) for h in SOA]), 'accounts', None),
    'portfolio-soa-zero-filter': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('soa', holding_type='Zero Holdings'), 'accounts', None),
    'portfolio-demat-empty': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('demat', houses=[], total=0), 'accounts', None),
    'portfolio-soa-gamma-emptied': (PORTFOLIO, TITLE_PORTFOLIO, portfolio('soa', card_values=[sum(s['value'] for s in h['schemes']) if h is not GAMMA else 0 for h in SOA], total=sum(s['value'] for h in SOA if h is not GAMMA for s in h['schemes'])), 'accounts', None),
    'group-soa-gamma-emptied': (GROUP, TITLE_GROUP, group('soa', GAMMA, schemes=[dict(s, units=0, value=0) for s in GAMMA['schemes']]), 'accounts', []),
    'group-soa-alpha': (GROUP, TITLE_GROUP, group('soa', ALPHA), 'accounts', holdings_of('soa', ALPHA)),
    'group-soa-beta': (GROUP, TITLE_GROUP, group('soa', BETA), 'accounts', holdings_of('soa', BETA)),
    'group-soa-gamma': (GROUP, TITLE_GROUP, group('soa', GAMMA), 'accounts', holdings_of('soa', GAMMA)),
    'group-demat-alpha': (GROUP, TITLE_GROUP, group('demat', DEMAT[0]), 'accounts', holdings_of('demat', DEMAT[0])),
    'group-soa-alpha-value-off': (GROUP, TITLE_GROUP, group('soa', ALPHA, schemes=[OFF, ALPHA['schemes'][1]]), 'accounts', UNREADABLE),
    'group-soa-beta-hybrid': (GROUP, TITLE_GROUP, group('soa', BETA, schemes=[BETA['schemes'][0], HYBRID]), 'accounts', UNREADABLE),
    'group-soa-alpha-total-off': (GROUP, TITLE_GROUP, group('soa', ALPHA, total=ALPHA['schemes'][0]['value'] + 300), 'accounts', UNREADABLE),
    'group-soa-alpha-folio-list': (GROUP, TITLE_GROUP, group('soa', ALPHA, folio='All Folios'), 'accounts', UNREADABLE),
    'group-soa-alpha-no-date': (GROUP, TITLE_GROUP, group('soa', ALPHA, as_on='NAV date not available'), 'accounts', UNREADABLE),
    'group-soa-alpha-zero-held': (GROUP, TITLE_GROUP, group('soa', ALPHA, values=[0] + [s['value'] for s in ALPHA['schemes'][1:]]), 'accounts', UNREADABLE),
    'group-soa-alpha-bad-card': (GROUP, TITLE_GROUP, group('soa', ALPHA, extra='').replace('<div class="list-cards-tags">', '<div class="list-cards-tags"><span>ZZ</span>', 1), 'accounts', UNREADABLE),
    'group-soa-alpha-no-heading': (GROUP, TITLE_GROUP, group('soa', ALPHA).replace('<div><h3><a class="backbtn">', '<div><h2><a class="backbtn">', 1).replace(f'{ALPHA["name"]}</h3>', f'{ALPHA["name"]}</h2>', 1), 'accounts', UNREADABLE),
    'group-soa-alpha-empty-heading': (GROUP, TITLE_GROUP, group('soa', ALPHA).replace(f'{ALPHA["name"]}</h3>', '</h3>', 1), 'accounts', UNREADABLE),
    'group-soa-alpha-two-headings': (GROUP, TITLE_GROUP, group('soa', ALPHA).replace('class="db-cards db-banner db-portfolio">', f'class="db-cards db-banner db-portfolio"><div><h3>{ALPHA["name"]}</h3></div>', 1), 'accounts', UNREADABLE),
    'group-soa-alpha-menu': (GROUP, TITLE_GROUP, group('soa', ALPHA, extra=popover('invest-menu', ['Additional Purchase', 'Redeem', 'Switch'])), 'accounts', UNREADABLE),
    'group-demat-as-soa': (GROUP, TITLE_GROUP, group('soa', DEMAT[0]), 'accounts', None),
    'unknown': (f'{A}/portal', 'MFCentral', signed_in('MFCentral', '<p>Made-up page.</p>'), 'unknown', None),
}


def main():
    here = os.path.dirname(os.path.abspath(__file__))
    out = os.path.join(here, 'mobile')
    os.makedirs(out, exist_ok=True)
    fixtures = []
    for name, (url, title, html, view, held) in PAGES.items():
        with open(os.path.join(out, f'{name}.html'), 'w', encoding='utf-8') as f:
            f.write(html)
        entry = {'file': f'mobile/{name}.html', 'url': url, 'view': view, 'layout': 'mobile', 'title': title}
        if held is not None:
            entry['holdings'] = {'holdings': held}
        fixtures.append(entry)
    with open(os.path.join(here, 'expected.json'), 'w', encoding='utf-8') as f:
        json.dump({'provider': 'mf_central', 'fixtures': fixtures}, f, indent=2, ensure_ascii=False)
        f.write('\n')


if __name__ == '__main__':
    main()
