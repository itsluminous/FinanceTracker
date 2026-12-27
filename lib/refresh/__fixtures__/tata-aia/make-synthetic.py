#!/usr/bin/env python3
"""
Writes the Tata AIA Life pages in mobile/ from hand-written templates with made-up values, in the
structure the portal served on 2026-12-19 (kupraki's capture, which stays outside the repository):
the tags, classes and labels lib/refresh/adapters/tata-aia.ts reads. It reads no other file. Run it
from this folder after changing a template, then run the tests.

Every policy number, premium, date, term and name here is made up. Policy numbers start C0000000.
"""
import os

HERE = os.path.dirname(os.path.abspath(__file__))
OUT = os.path.join(HERE, 'mobile')

HEAD = '<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><title>Tata AIA Life Insurance</title></head><body>'
TAIL = '</body></html>'

APP_BANNER = (
    '<div class="flex fixed top-0 w-full"><p>Switch to the TATA AIA App for Best Experience!</p>'
    '<button class="bg-red">Open App</button><button><img alt="Close" src="/portfolio/images/close.svg"></button></div>'
)


def login_page(error=''):
    err = f'<p class="text-red">{error}</p>' if error else ''
    return (
        HEAD + APP_BANNER
        + '<main><h1>Login With OTP</h1>'
        '<div class="flex"><div class="cursor-pointer"><p>Individual</p></div><div class="cursor-pointer"><p>Non Individual</p></div></div>'
        '<form><label>Policy Owner Mobile Number/ Email / Policy Number</label>'
        '<input class="MuiInputBase-input MuiOutlinedInput-input" name="searchOptionValue" type="text" placeholder="Enter Policy Owner Mobile No. / Email / Policy No.">'
        '<label>Policy Owner Date of Birth</label>'
        '<input class="MuiInputBase-input" name="dob" type="text" autocomplete="off" inputmode="text" placeholder="DD/MM/YYYY">'
        '<button type="button" aria-label="Choose date"><img alt="right icon" src="/portfolio/images/calendar.svg"></button>'
        + err
        # The two boxes under the fields (seen live 2026-12-26: kupraki's screenshot, emulator inspection):
        # an image each, in a row with its words. The first, with its "terms of use" link, is required.
        + '<div class="mt-[34px]"><div class="flex flex-col gap-[8px] justify-between">'
        '<div class="flex items-center w-full !items-center"><img class="cursor-pointer !h-[18px] !w-[18px] shrink-0" alt="" src="/portfolio/images/checkbox-empty.svg">'
        '<p class="text-[14px] leading-[17px] text-[#2D2B36] font-[Lato] font-medium ml-[8px]"><span class="text-[12px] leading-[14px] font-[Lato] font-normal text-[#696969]">'
        'By availing the service options through website, you hereby agree to the <a class="underline text-[#0873ba]">terms of use</a> of website.</span></p></div>'
        '<div class="flex items-center w-full !items-center"><img class="cursor-pointer !h-[18px] !w-[18px] shrink-0" alt="" src="/portfolio/images/checkbox-empty.svg">'
        '<p class="text-[14px] leading-[17px] text-[#2D2B36] font-[Lato] font-medium ml-[8px]"><span class="text-[12px] leading-[14px] font-[Lato] font-normal text-[#696969]">'
        'By checking here, you agree to receive updates on new products and services.</span></p></div>'
        '</div></div>'
        + '<button class="max-w-full w-full" type="button">Login With OTP</button>'
        '<input type="hidden" id="alphaId"><input type="hidden" id="isPrimaryUser"><input type="hidden" id="redirectionToken">'
        '</form></main>' + TAIL
    )


def otp_page():
    boxes = ''.join(f'<input type="tel" inputmode="numeric" autocomplete="off" aria-label="Please enter OTP character {i}">' for i in range(1, 7))
    return (
        HEAD + APP_BANNER
        + '<main><h1>Enter OTP</h1><p>For security of your policy details, please enter OTP sent to your registered Mobile no. ******0000 and email id aaaa@aaaa.aaa</p>'
        # As captured: the six boxes in one div inside div.h-full, and Verify OTP (disabled until all six
        # hold a digit) a child of the div that holds them.
        + '<div class="flex flex-col"><div class="h-full"><div class="flex">' + boxes + '</div></div><p>Resend OTP in 00:00 mins</p>'
        + '<button class="w-full flex justify-center items-center" disabled="">Verify OTP</button></div></main>' + TAIL
    )


def card(p):
    fields = [
        ('Life Cover', f'<a href="/portfolio/policy/details/SCRUBBED" class="dashboard-option-value underline">{p["cover"]}</a>'),
        ('Premium Amount', p['premium']),
        ('Policy Issue Date', p['issue']),
        ('Next Premium Due Date', p['next']),
        ('Payment Frequency', p['freq']),
        ('Maturity Date', p['maturity']),
        ('Policy Term', p['term']),
        ('Premium Paying Term', p['ppt']),
    ] + p.get('extra', [])
    cells = ''.join(
        f'<div><h1 class="dashboard-option-heading">{label}</h1>'
        + (v if v.startswith('<a ') else f'<h1 class="dashboard-option-value">{v}</h1>')
        + '</div>'
        for label, v in fields
    )
    return (
        '<div class="swiper-slide"><div class="w-full relative flex-col justify-start items-start flex dashboard-policy-card">'
        '<div class="flex items-start justify-between w-full">'
        f'<div class="text-black min-h-[42px] text-[14px] font-bold px-[21px]">{p["name"]}'
        f'<div class="flex flex-row mt-[4px] mb-[12px]"><h1 class="dashboard-option-heading font-light">Policy number:</h1><h1 class="ml-[12px] dashboard-option-value">{p["no"]}</h1></div></div>'
        f'<div class="flex items-center  bg-white p-[4px] rounded-l-[20px]"><img alt="term" src="/portfolio/images/term.svg"><p class="text-[10px] ml-[4px]">{p["type"]}</p></div></div>'
        f'<div class="absolute top-[-5px] left-[21px] policy-status-parent border-[1px]"><h1 class="policy-status-text text-[#FFFFFF]">{p["status"]}</h1></div>'
        f'<div class="w-full grid grid-cols-[60%_40%]">{cells}</div>'
        '<div class="grid grid-cols-2 md:grid-cols-3 w-full">'
        '<div class="flex flex-row justify-center relative cursor-pointer py-[12px]"><h1 class="dashboard-transactions-name">View Details</h1></div>'
        '<div class="flex flex-row justify-center cursor-pointer py-[12px]"><h1 class="dashboard-transactions-name">Services</h1></div>'
        '<div class="flex flex-row relative justify-center cursor-pointer col-span-2"><h1 class="dashboard-transactions-name cursor-pointer">Download Premium Certificate</h1></div>'
        '</div></div></div>'
    )


A = dict(name='Sample Guaranteed Savings Plan', no='C000000042', type='SAVING', status='Active', cover='\u20b925,00,000.00',
         premium='\u20b91,234.50', issue='15-03-2019', next='15-03-2027', freq='Annually', maturity='15-03-2034', term='15 Years', ppt='10 Years')
B = dict(name='Sample Income Plan', no='C000000007', type='SAVING', status='Active', cover='\u20b925,00,000.00',
         premium='\u20b94,321.00', issue='31-08-2021', next='31-08-2027', freq='Annually', maturity='31-08-2041', term='20 Years', ppt='7 Years')


def aside(open_):
    cls = 'sticky flex top-[110px] w-full bottom-0 z-10 left-0 right-0' if open_ else 'sticky top-0 h-screen md:w-[10%] sm:hidden'
    items = ''.join(f'<div class="bg-white px-[16px] py-[12px] flex flex-row cursor-pointer"><h1>{x}</h1></div>' for x in ['Home', 'Profile', 'Offers', 'Pay Premium'])
    return (
        f'<aside class="{cls}"><div class="flex flex-col">{items}</div>'
        '<div class="flex flex-col"><div class="bg-white px-[16px] py-[12px] flex flex-row cursor-pointer"><h1>Contact Us</h1></div></div>'
        '<div class="flex flex-col my-[16px]"><div class="cursor-pointer"><h1>Logout</h1></div></div></aside>'
    )


KYC_ROWS = [('Policy Owner Name', 'TEST USER'), ('Date of Birth', '00/00/0000'), ('Mobile Number', '******0000'),
            ('Email Id', 'aaaa@aaaa.aaa'), ('Address As Per Record', 'AAAA'), ('PAN Details', '-'),
            ('Bank Name', '-'), ('Account Number', '-')]


def kyc(stacked_under=''):
    rows = ''.join(f'<div><img alt="" src="/portfolio/images/row.svg"><p>{k}</p><p>{v}</p></div>' for k, v in KYC_ROWS)
    return (
        stacked_under
        + '<div role="presentation" class="MuiModal-root" style="display: flex; align-items: flex-end; justify-content: center;">'
        '<div class="MuiBackdrop-root"></div><div><img class="rotate-45" alt="close" src="/portfolio/images/plus.svg">'
        '<p>Verify Your KYC Details</p>' + rows
        + '<div><img alt="" src="/portfolio/images/box.svg"><p>I confirm that above KYC details are correct</p></div>'
        '<button disabled>Submit</button><p class="cursor-pointer">Edit Details</p></div></div>'
    )


KYC = kyc()
# Another popup mounted first and still open under the KYC popup (MUI marks it aria-hidden).
KYC_STACKED = kyc('<div role="presentation" class="MuiModal-root" aria-hidden="true" style="display: flex;"><div>'
                  '<img class="rotate-45" alt="close" src="/portfolio/images/plus.svg"><p>Renew now</p><button>Pay</button></div></div>')

# The same popup with a second button: not the captured one, so it still stops the read.
KYC_OTHER = KYC.replace('<button disabled>Submit</button>', '<button disabled>Submit</button><button>Update Now</button>')

LOGOUT_CONFIRM = (
    '<div role="presentation" class="MuiModal-root" style="display: flex;"><div class="MuiBackdrop-root"></div><div>'
    '<p>Are you sure you want to logout?</p><p>Your session will be securely terminated. Thank you for choosing Tata AIA.</p>'
    '<button class="logout-btn-negitive w-[166px]">No</button><button class="logout-btn-postive ml-[24px] w-[166px]">Yes</button></div></div>'
)


def dashboard(cards, count=None, menu_open=False, modal=''):
    n = len(cards) if count is None else count
    header = (
        '<div class="flex bg-blue"><img class="ml-[24px] self-center cursor-pointer" alt="Menu" src="/portfolio/images/menu.svg">'
        '<img alt="logo" src="/portfolio/images/logo.svg"><h1>Hi TEST USER</h1></div>'
    )
    body = (
        '<div class="flex flex-row"><h1 class="my-policy">Your Policies</h1>'
        f'<div class="flex justify-center w-[22px] h-[22px] rounded-[12px] ml-[6px] px-[7px]">{n}</div></div>'
        '<div class="swiper"><div class="swiper-wrapper">' + ''.join(card(c) for c in cards) + '</div>'
        '<button class="left"></button><button class="left rotate-180"></button></div>'
        '<div class="flex flex-wrap"><a href="/portfolio/policy/updatecontact/phone?policyNo=SCRUBBED">Update Mobile</a>'
        '<a href="/portfolio/policy/payPremium/siSetup?policyNo=SCRUBBED">Standing Instruction Setup</a></div>'
    )
    return HEAD + APP_BANNER + header + '<div class="flex">' + aside(menu_open) + '<main>' + body + '</main></div>' + modal + TAIL


def loading():
    return HEAD + APP_BANNER + '<div class="flex">' + aside(False) + '<main><div class="flex flex-row"><h1 class="my-policy">Your Policies</h1><div class="flex">0</div></div><div class="swiper"><div class="swiper-wrapper"></div></div></main></div>' + TAIL


def details():
    return HEAD + '<div class="flex"><img class="cursor-pointer" alt="back" src="/portfolio/images/arrow-red-back.svg"><p>Policy Details</p><p class="header-policy-no">C000000042</p></div><main><p>Basic Details</p></main>' + TAIL


def logged_out():
    return HEAD + '<main><p>You have successfully logged out of the Tata AIA portal. Login again.</p></main>' + TAIL


PAGES = {
    'login.html': login_page(),
    'login-error.html': login_page('Entered details do not match our records, please enter correct details.'),
    'otp.html': otp_page(),
    'security.html': login_page('Too many attempts. Your account is temporarily blocked.'),
    'dashboard.html': dashboard([A, B]),
    'dashboard-loading.html': loading(),
    'dashboard-kyc.html': dashboard([A, B], modal=KYC),
    'dashboard-kyc-other.html': dashboard([A, B], modal=KYC_OTHER),
    'dashboard-kyc-stacked.html': dashboard([A, B], modal=KYC_STACKED),
    'dashboard-count-off.html': dashboard([A, B], count=3),
    'dashboard-lapsed.html': dashboard([A, dict(B, status='Lapsed')]),
    'dashboard-ulip.html': dashboard([A, dict(B, type='ULIP')]),
    'dashboard-monthly-word.html': dashboard([A, dict(B, freq='Every month')]),
    'dashboard-off-schedule.html': dashboard([A, dict(B, next='30-09-2027')]),
    'dashboard-same-last4.html': dashboard([A, dict(B, no='C000010042')]),
    'dashboard-new-figure.html': dashboard([A, dict(B, extra=[('Premiums Paid', '0')])]),
    'menu-open.html': dashboard([A, B], menu_open=True),
    'logout-confirm.html': dashboard([A, B], menu_open=True, modal=LOGOUT_CONFIRM),
    'details.html': details(),
    'logged-out.html': logged_out(),
}

os.makedirs(OUT, exist_ok=True)
for name, html in PAGES.items():
    with open(os.path.join(OUT, name), 'w', encoding='utf-8') as f:
        f.write(html + '\n')
