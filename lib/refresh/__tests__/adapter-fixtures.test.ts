import * as path from 'path';
import { exampleAdapter } from '../adapters/example';
import { hdfcAdapter } from '../adapters/hdfc';
import { pnbAdapter } from '../adapters/pnb';
import { epfoAdapter } from '../adapters/epfo';
import { sbiAdapter } from '../adapters/sbi';
import { iciciAdapter } from '../adapters/icici';
import { canaraAdapter } from '../adapters/canara';
import { proteanAdapter } from '../adapters/protean';
import { zerodhaAdapter } from '../adapters/zerodha';
import { growwAdapter } from '../adapters/groww';
import { mfcentralAdapter } from '../adapters/mfcentral';
import { blockNetwork } from '../testing/network-guard';
import { describeAdapterFixtures } from '../testing/fixture-harness';

blockNetwork();

describeAdapterFixtures(exampleAdapter, path.join(__dirname, '../__fixtures__/example'));
describeAdapterFixtures(hdfcAdapter, path.join(__dirname, '../__fixtures__/hdfc'));
describeAdapterFixtures(pnbAdapter, path.join(__dirname, '../__fixtures__/pnb'));
describeAdapterFixtures(epfoAdapter, path.join(__dirname, '../__fixtures__/epfo'));
describeAdapterFixtures(sbiAdapter, path.join(__dirname, '../__fixtures__/sbi'));
describeAdapterFixtures(iciciAdapter, path.join(__dirname, '../__fixtures__/icici'));
describeAdapterFixtures(canaraAdapter, path.join(__dirname, '../__fixtures__/canara'));
describeAdapterFixtures(proteanAdapter, path.join(__dirname, '../__fixtures__/protean'));
describeAdapterFixtures(zerodhaAdapter, path.join(__dirname, '../__fixtures__/zerodha'));
describeAdapterFixtures(growwAdapter, path.join(__dirname, '../__fixtures__/groww'));
describeAdapterFixtures(mfcentralAdapter, path.join(__dirname, '../__fixtures__/mfcentral'));
