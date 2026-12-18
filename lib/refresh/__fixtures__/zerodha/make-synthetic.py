#!/usr/bin/env python3
"""Writes Zerodha Kite's SYNTHETIC pages and expected.json.

Every page here is hand-written in the shape Kite served on 2026-12-18 (kupraki's capture, which
stays outside the repository): the tags, ids, classes, table layout and labels the reader's
selectors read, with made-up symbols, ISINs (issuer code ZZ, check digits computed), quantities,
prices and amounts. It reads no other file. Run it from this folder, then run the tests:

    python3 make-synthetic.py
"""
import json
import os

K = 'https://kite.zerodha.com'
TITLE_LOGIN = 'Login to Kite by Zerodha - Fast, easy trading and investment platform'

# Made-up rows: (ISIN, symbol, quantity, average cost, last price, current value).
ROWS = [
    ('INEZZ0A01010', 'ZZTESTCO', '10', '100.00', '123.45', '1,234.50'),
    ('INEZZ0B01018', 'ZZSAMPLE', '3', '2,000.00', '2,500.10', '7,500.30'),
    ('INFZZ0A01019', 'ZZGOLDIETF', '100', '55.00', '60.12', '6,012.00'),
    ('IN00ZZ0A0012', 'SGBZZ00', '2', '4,800.00', '5,100.00', '10,200.00'),
    ('INFZZ0C01015', 'ZZNIFTYBEES', '50', '240.00', '250.55', '12,527.50'),
]
TOTAL = '37,474.30'

HOLDINGS = [
    {'ref': '0000-INEZZ0A01010', 'kind': 'demat_share', 'label': 'Share', 'valuePaise': 123450, 'units': 10, 'priceMicros': 123450000},
    {'ref': '0000-INEZZ0B01018', 'kind': 'demat_share', 'label': 'Share', 'valuePaise': 750030, 'units': 3, 'priceMicros': 2500100000},
    {'ref': '0000-INFZZ0A01019', 'kind': 'gold_etf', 'label': 'Gold ETF', 'valuePaise': 601200, 'units': 100, 'priceMicros': 60120000},
    {'ref': '0000-IN00ZZ0A0012', 'kind': 'gold_bond', 'label': 'Gold bond', 'valuePaise': 1020000, 'units': 2, 'priceMicros': 5100000000},
    {'ref': '0000-INFZZ0C01015', 'kind': 'fund_equity', 'label': 'Equity fund', 'valuePaise': 1252750, 'units': 50, 'priceMicros': 250550000},
]
UNREADABLE = [{'ref': 'unreadable', 'kind': 'demat_share', 'label': 'Share', 'valuePaise': None}]

COLUMNS = [('instrument right-border sticky sortable', 'Instrument'), ('quantity right sortable', 'Qty.'),
           ('average-price right sortable', 'Avg. cost'), ('last-price right right-border sortable', 'LTP'),
           ('invested right sortable', 'Invested'), ('current-value right sortable', 'Cur. val'),
           ('pnl right sortable', 'P&amp;L'), ('net-change right sortable', 'Net chg.'),
           ('day-change right sortable', 'Day chg.')]


def head(title):
    return (f'<!DOCTYPE html><html lang="en"><head><meta charset="utf-8">'
            f'<meta name="viewport" content="width=device-width, initial-scale=1"><title>{title}</title></head>')


def login_page(twofa=False, logged_out=False):
    if twofa:
        form = ('<form class="twofa-form form"><h2>ZZ0000</h2><div class="su-input-group twofa-value">'
                '<label for="userid">Mobile App Code</label><input id="userid" type="number" maxlength="6" minlength="6" autocomplete="off"></div>'
                '<button type="submit" class="button-orange wide">Continue</button>'
                '<div class="twofa-options"><p><a href="/forgot" class="text-light forgot-link">Problem with Mobile App Code?</a></p></div></form>')
    else:
        user = ('<div class="avatar"><span>ZZ</span></div><h2 class="userid">ZZ0000</h2><a class="remove">Change user</a>'
                if logged_out else '')
        hide = ' style="display: none;"' if logged_out else ''
        form = (f'<form method="post" class="login-form">{user}<h2>Login to Kite</h2>'
                f'<div class="su-input-group"{hide}><label for="userid">Phone number or User ID</label>'
                '<input id="userid" type="text" maxlength="15" minlength="6" autocapitalize="characters"></div>'
                '<div class="su-input-group"><label for="password">Password</label><input id="password" type="password" maxlength="260" autocomplete="off"></div>'
                '<button type="submit" class="button-orange wide">Login</button>'
                '<a href="/forgot" class="text-light forgot-link">Forgot user ID or password?</a></form>')
    return head(TITLE_LOGIN) + f'<body><div id="app"><div class="login-page"><div class="container">{form}</div></div></div></body></html>'


def menu_items():
    return ('<div id="account-nav-items-42" class="dropdown-nav layer-2"><div class="dropdown-nav-header">'
            '<a href="/profile" class="profile-details"><h4 class="username">TEST USER</h4><div class="email text-xxsmall">test@example.com</div></a></div>'
            '<ul class="list-flat dropdown-nav-list mobile-nav"><li><a href="/marketwatch">Marketwatch</a></li><li><a href="/dashboard">Dashboard</a></li>'
            '<li><a href="/orders">Orders</a></li><li><a href="/holdings">Holdings</a></li><li><a href="/positions">Positions</a></li>'
            '<li><a href="/bids">IPO &amp; Bids</a></li><li><a href="/funds">Funds</a></li></ul>'
            '<ul class="list-flat dropdown-nav-list"><li><a href="/profile">Profile</a></li>'
            '<li><a target="_blank" href="https://console.zerodha.com/dashboard/">Reports</a></li>'
            '<li><a target="_blank" href="https://coin.zerodha.com/login">Mutual funds</a></li></ul>'
            '<ul class="list-flat dropdown-nav-list secondary-nav"><li><a target="_self" href="/logout">Logout</a></li></ul></div>')


def shell(title, content, desktop=False, menu=False, disclosure=False, dialog=False, order=False, password=False, body_cls='app-wrapper'):
    nav = ('<nav role="navigation" aria-label="Main" class="app-nav"><ul><li><a href="/dashboard">Dashboard</a></li>'
           '<li><a href="/orders" class="orders-nav-item">Orders</a></li><li><a href="/holdings">Holdings</a></li>'
           '<li><a href="/positions">Positions</a></li><li><a href="/bids">IPO &amp; Bids</a></li><li><a href="/funds">Funds</a></li></ul></nav>'
           if desktop else '')
    label = 'User profile ZZ0000' if desktop else 'Main menu'
    who = '<div class="avatar"><span>TU</span></div><span class="user-id">ZZ0000</span>' if desktop else '<span class="icon icon-menu"></span>'
    button = (f'<nav aria-label="Account" class="user-nav"><button type="button" aria-label="{label}" aria-expanded="{"true" if menu else "false"}" '
              f'aria-controls="account-nav-items-42" class="btn-plain dropdown-label">{who}</button>{menu_items() if menu else ""}</nav>')
    header = (f'<div class="header"><div class="wrapper">{nav}<div class="right-nav"><div class="virtual-basket-menu-wrap">'
              f'<a href="" aria-label="Basket" class="virtual-basket-menu"></a></div>{button}</div></div></div>')
    watch = '<aside aria-label="Marketwatch" class="container-left"><div class="marketwatch"></div></aside>' if desktop else ''
    pw = '<form class="change-password"><label for="newpw">New password</label><input id="newpw" type="password"></form>' if password else ''
    order_win = ('<div class="order-window layer-2"><form><button type="button" class="button-blue">Buy</button></form></div>' if order else '')
    tail = (f'<div class="order-window-wrapper"><span role="status" aria-live="polite" class="sr-only"></span>{order_win}'
            '<dialog class="su-modal instrument-search-modal"><div class="su-modal-body"><input type="text" placeholder="Search"></div></dialog></div>'
            '<div class="basket-window"> </div><div> </div><div class="orders-basket"></div>'
            f'<dialog class="su-modal risk-disclosure-modal-modal"{" open" if disclosure else ""}><div class="su-modal-header"><h2>Disclosures</h2></div>'
            '<div class="su-modal-footer"><button type="button" class="button button-blue">I understand</button></div></dialog>'
            f'<dialog class="su-modal widget-settings"{" open" if dialog else ""}><h2>IPO Settings</h2><button type="button">Close</button></dialog>')
    cls = f'{body_cls} modal-open' if disclosure or dialog else body_cls
    return (head(title) + f'<body class="{cls}"><div id="app">{header}<div class="container wrapper">{watch}'
            f'<main class="container-right"><div id="page-content" tabindex="-1" class="page-content">{pw}{content}</div></main></div>{tail}</div></body></html>')


def dashboard():
    return ('<div class="dashboard"><h1 class="greeting">Hi, TEST</h1><div class="stats-block holdings"><h3>Holdings (5)</h3>'
            '<div class="secondary-stats"><span>Current value</span><span>0.37L</span></div></div></div>')


def tabs(active):
    out = []
    for href, text in (('/holdings/all', 'All'), ('/holdings/equity', 'Equity'), ('/holdings/mutualfund', 'Mutual funds')):
        a = ' class="router-link-exact-active router-link-active" aria-current="page"' if href == active else ' class=""'
        out.append(f'<a href="{href}"{a}>{text}</a>')
    return '<nav role="navigation" aria-label="Holdings" class="page-nav inner-page-nav">' + ' '.join(out) + '</nav>'


def row_html(isin, symbol, qty, avg, ltp, value, tag=''):
    return (f'<tr tabindex="0" data-uid="{isin}" class=""><td class="instrument right-border sticky pos-relative">'
            f'<a href="" aria-label="Sell {symbol}, opens the sell order window" class="initial"><span>{symbol}</span></a>{tag}</td>'
            f'<td class="quantity right qty">{qty}</td><td class="average-price right">{avg}</td>'
            f'<td class="last-price right-border right">{ltp}</td><td class="invested right">0.00</td>'
            f'<td class="current-value right">{value}</td><td class="pnl right text-green">0.00</td>'
            '<td class="right change-percent net-change text-green net-change"><span>+0.00%</span></td>'
            '<td class="right change-percent day-change text-red day-change"><span>-0.00%</span></td><td class="col-menu"></td></tr>')


def holdings(active='/holdings/all', rows=ROWS, total=TOTAL, count=None, columns=COLUMNS, tag=None):
    count = f'({len(rows)})' if count is None else count
    ths = ''.join(f'<th scope="col" class="{c}"><button type="button" class="su-table-sort-handle">{t}</button></th>' for c, t in columns)
    ths += '<th scope="col" class="col-menu"></th>'
    body = ''.join(row_html(*r, tag=(tag if i == 0 and tag else '')) for i, r in enumerate(rows))
    foot = ('<tfoot><tr class="text-bold"><td class="instrument"></td><td class="quantity"></td><td class="average-price"></td>'
            f'<td class="last-price">Total</td><td class="invested">0.00</td><td class="current-value">{total}</td>'
            '<td class="pnl text-green">0.00</td><td class="net-change change-percent">0.00%</td><td class="day-change change-percent">0.00</td></tr></tfoot>')
    return (f'<div class="holdings format-page">{tabs(active)}<section class="table-wrapper"><div class="row data-table-header">'
            f'<h3 class="page-title small"><span>Holdings</span> <span>{count}</span></h3></div>'
            '<div class="data-table holdings-table"><div class="toolbar"><input type="search" placeholder="Search">'
            '<a href="" class="download-csv">Download</a></div><div class="stats row"><div class="three columns"><div class="label">Current value</div>'
            f'<span class="value">{total}</span></div></div><div class="table-wrapper"><table aria-label="Holdings"><thead><tr>{ths}</tr></thead>'
            f'<tbody>{body}</tbody>{foot}</table></div></div></section></div>')


def mutualfund():
    return (f'<div class="holdings format-page">{tabs("/holdings/mutualfund")}<div class="coin-banner">'
            '<p class="text-light">Start investing in commission-free direct mutual funds.</p>'
            '<a target="_blank" href="https://coin.zerodha.com/login" class="button button-blue">Open Coin</a></div></div>')


def changed(i, **kw):
    rows = [list(r) for r in ROWS]
    for k, v in kw.items():
        rows[i][['isin', 'symbol', 'qty', 'avg', 'ltp', 'value'].index(k)] = v
    return [tuple(r) for r in rows]


ALL = 'All holdings / Kite by Zerodha'
PAGES = {}
FIX = []


def add(path, url, view, layout, html, title, holdings_=None):
    PAGES[path] = html
    e = {'file': path, 'url': url, 'view': view, 'layout': layout, 'title': title}
    if holdings_ is not None:
        e['holdings'] = {'holdings': holdings_}
    FIX.append(e)


# Sign-in pages: the same at both widths, so they read as phone pages.
add('mobile/login.html', f'{K}/', 'login', 'mobile', login_page(), TITLE_LOGIN)
add('mobile/twofa.html', f'{K}/', 'login', 'mobile', login_page(twofa=True), TITLE_LOGIN)
add('mobile/logged-out.html', f'{K}/#loggedout', 'login', 'mobile', login_page(logged_out=True), TITLE_LOGIN)
# Phone layout (what the app uses).
D = 'Dashboard / Kite by Zerodha'
add('mobile/dashboard-disclosure.html', f'{K}/dashboard', 'login', 'mobile', shell(D, dashboard(), disclosure=True), D)
add('mobile/dashboard.html', f'{K}/dashboard', 'home', 'mobile', shell(D, dashboard()), D)
add('mobile/dashboard-menu.html', f'{K}/dashboard', 'home', 'mobile', shell(D, dashboard(), menu=True), D)
E = 'Equity holdings / Kite by Zerodha'
add('mobile/holdings-equity.html', f'{K}/holdings/equity', 'home', 'mobile', shell(E, holdings('/holdings/equity')), E)
add('mobile/holdings-all.html', f'{K}/holdings/all', 'accounts', 'mobile', shell(ALL, holdings()), ALL, HOLDINGS)
add('mobile/holdings-all-menu.html', f'{K}/holdings/all', 'accounts', 'mobile', shell(ALL, holdings(), menu=True), ALL, HOLDINGS)
add('mobile/holdings-all-loading.html', f'{K}/holdings/all', 'accounts', 'mobile', shell(ALL, holdings(rows=[], count='(0)', total='0.00')), ALL, UNREADABLE)
# Each of these refuses the whole read.
REFUSED = {
    'value-off': holdings(rows=changed(0, value='1,234.60'), total='37,474.40'),
    'total-off': holdings(total='37,474.31'),
    'count-off': holdings(count='(6)'),
    'silver-etf': holdings(rows=changed(2, symbol='ZZSILVERBEES')),
    'debenture': holdings(rows=changed(1, isin='INEZZ0C07013')),
    'bad-isin': holdings(rows=changed(0, isin='INEZZ0A01011')),
    'tag': holdings(tag='<span class="text-label t1">T1</span>'),
    'masked': holdings(rows=changed(0, value='****')),
    'columns': holdings(columns=COLUMNS[:5] + [('current-value right sortable', 'Present value')] + COLUMNS[6:]),
    'other-tab-rows': holdings(rows=changed(4, isin='INFZZ0D01013', symbol='ZZ HYBRID FUND')),
}
for name, content in REFUSED.items():
    add(f'mobile/holdings-all-{name}.html', f'{K}/holdings/all', 'accounts', 'mobile', shell(ALL, content), ALL, UNREADABLE)
add('mobile/holdings-all-order-window.html', f'{K}/holdings/all', 'accounts', 'mobile', shell(ALL, holdings(), order=True), ALL, UNREADABLE)
add('mobile/holdings-all-dialog.html', f'{K}/holdings/all', 'accounts', 'mobile', shell(ALL, holdings(), dialog=True), ALL, UNREADABLE)
add('mobile/security.html', f'{K}/dashboard', 'security_prompt', 'mobile', shell(D, dashboard(), password=True), D)
add('mobile/unknown.html', f'{K}/', 'unknown', 'mobile', head('Kite') + '<body><div id="app"><p>Something went wrong.</p></div></body></html>', 'Kite')
# Desktop layout: the top menu and the market watch are drawn, and the menu button shows the client ID.
add('desktop/dashboard-disclosure.html', f'{K}/dashboard', 'login', 'desktop', shell(D, dashboard(), desktop=True, disclosure=True), D)
add('desktop/dashboard.html', f'{K}/dashboard', 'home', 'desktop', shell(D, dashboard(), desktop=True), D)
M = 'Mutual funds / Kite by Zerodha'
add('desktop/holdings-mutualfund.html', f'{K}/holdings/mutualfund', 'home', 'desktop', shell(M, mutualfund(), desktop=True), M)
add('desktop/holdings-all.html', f'{K}/holdings/all', 'accounts', 'desktop', shell(ALL, holdings(), desktop=True), ALL, HOLDINGS)
add('desktop/security.html', f'{K}/dashboard', 'security_prompt', 'desktop', shell(D, dashboard(), desktop=True, password=True), D)
add('desktop/unknown.html', f'{K}/', 'unknown', 'desktop',
    head('Kite') + '<body><nav class="app-nav"><a href="/dashboard">Dashboard</a></nav><p>Something went wrong.</p></body></html>', 'Kite')

here = os.path.dirname(os.path.abspath(__file__))
for rel, html in PAGES.items():
    out = os.path.join(here, rel)
    os.makedirs(os.path.dirname(out), exist_ok=True)
    with open(out, 'w') as f:
        f.write(html + '\n')
manifest = {
    'provider': 'zerodha',
    '_synthetic': ('mobile/ and desktop/ hold SYNTHETIC pages written by make-synthetic.py in the shape of Zerodha Kite\'s pages '
                   '(kupraki\'s capture of 2026-12-18): the same tags, ids, classes and table layout, with made-up symbols, ISINs, '
                   'quantities, prices and amounts. No real page is in the repository, not even a scrubbed one (kupraki, 2026-12-17). '
                   'The real pages are checked on kupraki\'s machine only, by zerodha-capture.local.test.ts.'),
    'fixtures': FIX,
}
with open(os.path.join(here, 'expected.json'), 'w') as f:
    json.dump(manifest, f, indent=2)
    f.write('\n')
print(f'{len(PAGES)} pages')
