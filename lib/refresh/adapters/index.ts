/**
 * The adapters the app runs, derived from the provider registry: one per provider whose reader is
 * 'ported', in registry order. The registry is the only list of providers. This map only ties a
 * registry id to the code that reads it, and adapter-registry.test.ts checks the two agree both
 * ways (every ported provider has an adapter, every adapter is a ported provider) and that each
 * adapter's origins, login page, maintenance pages and limits are the registry's.
 */
import { PROVIDERS } from '@/lib/providers/registry';
import type { ProviderAdapter } from '../adapter';
import { hdfcAdapter } from './hdfc';
import { pnbAdapter } from './pnb';
import { epfoAdapter } from './epfo';
import { sbiAdapter } from './sbi';
import { iciciAdapter } from './icici';
import { canaraAdapter } from './canara';
import { proteanAdapter } from './protean';
import { kfintechAdapter } from './kfintech';
import { zerodhaAdapter } from './zerodha';
import { growwAdapter } from './groww';
import { mfcentralAdapter } from './mfcentral';
import { tataAiaAdapter } from './tata-aia';

/** Reader code by registry id. Adding a reader here without marking it 'ported' runs nothing. */
export const ADAPTER_CODE: Readonly<Record<string, ProviderAdapter>> = {
  hdfc: hdfcAdapter,
  pnb: pnbAdapter,
  epfo: epfoAdapter,
  sbi: sbiAdapter,
  icici: iciciAdapter,
  canara: canaraAdapter,
  protean_cra: proteanAdapter,
  kfintech: kfintechAdapter,
  zerodha: zerodhaAdapter,
  groww: growwAdapter,
  mf_central: mfcentralAdapter,
  tata_aia: tataAiaAdapter,
};

/** The adapters for every ported provider, in registry order. A ported provider without code is left out (the test fails). */
export function refreshAdapters(): readonly ProviderAdapter[] {
  return PROVIDERS.filter((p) => p.reader === 'ported' && ADAPTER_CODE[p.id]).map((p) => ADAPTER_CODE[p.id]);
}
