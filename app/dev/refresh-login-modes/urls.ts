/**
 * Dev preview only. The stand-in URLs of each provider's made-up pages, the same ones the engine
 * tests use (lib/refresh/testing/*-scenario.ts). Nothing is fetched from them: the fake host maps
 * each URL to a hand-written fixture.
 */
export type ShapeId = 'epfo' | 'zerodha';

const EP = 'https://passbook.epfindia.gov.in/MemberPassBook';
const K = 'https://kite.zerodha.com';

export const SHAPE_URLS = {
  epfo: { login: `${EP}/login`, home: `${EP}/home?token=T1`, loggedOut: `${EP}/login?fx=logged-out` },
  zerodha: { login: `${K}/`, dashboard: `${K}/dashboard`, equity: `${K}/holdings/equity`, all: `${K}/holdings/all`, loggedOut: `${K}/#loggedout` },
} as const;
