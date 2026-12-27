/**
 * Dev preview only. The stand-in URLs of each provider's made-up pages, the same ones the engine
 * tests use (lib/refresh/testing/*-scenario.ts). Nothing is fetched from them: the fake host maps
 * each URL to a hand-written fixture.
 */
export type ShapeId = 'epfo' | 'kfintech' | 'zerodha' | 'tata_aia' | 'groww' | 'icici';

const EP = 'https://passbook.epfindia.gov.in/MemberPassBook';
const KF = 'https://nps.kfintech.in';
const K = 'https://kite.zerodha.com';
const T = 'https://myinsurance.tataaia.com/portfolio';
const G = 'https://groww.in';
const I = 'https://retailnetbanking.icici.bank.in';

export const SHAPE_URLS = {
  epfo: { login: `${EP}/login`, home: `${EP}/home?token=T1`, loggedOut: `${EP}/login?fx=logged-out`, unknown: `${EP}/login?fx=unknown` },
  kfintech: { login: `${KF}/Login/Login`, otp: `${KF}/LoginOTPVerify/LoginOTPVerify`, dashboard: `${KF}/dashboard/dashboard/`, loggedOut: `${KF}/login/login/`, unknown: `${KF}/Error/Index` },
  zerodha: { login: `${K}/`, dashboard: `${K}/dashboard`, equity: `${K}/holdings/equity`, all: `${K}/holdings/all`, loggedOut: `${K}/#loggedout` },
  tata_aia: { login: `${T}/login`, dashboard: `${T}/policy/dashboard`, loggedOut: `${T}/logout` },
  groww: {
    landing: `${G}/`,
    login: `${G}/login`,
    otp: `${G}/login/device-register`,
    pin: `${G}/login/enter`,
    explore: `${G}/stocks/user/explore`,
    stocks: `${G}/stocks/user/investments`,
    funds: `${G}/mutual-funds/user/dashboard`,
  },
  icici: {
    start: `${I}/`,
    login: `${I}/login-page`,
    overview: `${I}/overview`,
    shown: `${I}/overview?fx=shown`,
    menu: `${I}/overview?fx=menu`,
    menuDeposits: `${I}/overview?fx=menu-deposits`,
    deposits: `${I}/deposit`,
    depositsMenu: `${I}/deposit?fx=menu`,
    feedback: 'https://infinity.icici.bank.in/corp/X?FORMSGROUP_ID__=X&FED_ID=X',
    loggedOut: 'https://www.icici.bank.in/personal-banking/logout',
    unknown: `${I}/otp-verification`,
  },
} as const;
