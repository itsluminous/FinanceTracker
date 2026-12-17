import { vi } from 'vitest';
/**
 * Integration of refresh-ui with pnb-adapter: the Refresh dialog drives the
 * real PNB adapter through the engine's fake host on the SYNTHETIC PNB pages,
 * over the production deps (Supabase run store, Supabase sink and policy
 * store on an in-memory stand-in).
 * No browser and no network: blockNetwork() fails any attempt. Passing here
 * does not show the adapter works on the real PNB site.
 */
import * as React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { blockNetwork } from '@/lib/refresh/testing/network-guard';
import { SEL } from '@/lib/refresh/testing/pnb-scenario';
import { SENTINEL } from '@/lib/refresh/testing/scenario';
import { pump } from '@/lib/refresh-ui/testing/test-deps';
import { PNB_LOGIN_ID, pnbProductionDeps, type PnbProductionDeps } from '@/lib/refresh-ui/testing/pnb-production-deps';
import { FAKE_MEMBER_ID } from '@/lib/refresh-ui/testing/fake-supabase';
import { useRefreshController } from '@/hooks/use-refresh-controller';
import { LocalPolicyStore } from '@/lib/refresh-ui/local-policy-store';
import '@/lib/i18n';
import { RefreshDialog } from '../refresh-dialog';

blockNetwork();

beforeAll(() => {
  vi.spyOn(console, 'log').mockImplementation(() => undefined);
});

/** Each test gets its own device policy store, so a cap from one test cannot leak into the next. */
function memoryPolicies() {
  const data: Record<string, string> = {};
  return new LocalPolicyStore({ getItem: (k) => (k in data ? data[k] : null), setItem: (k, v) => void (data[k] = v) });
}

function Harness({ deps }: { deps: PnbProductionDeps }) {
  const controller = useRefreshController(deps);
  return <RefreshDialog open onOpenChange={() => undefined} controller={controller} platform={deps.platform} clock={deps.clock} onAddByHand={() => undefined} />;
}

const settleUi = () =>
  act(async () => {
    await new Promise((r) => setTimeout(r, 0));
  });

function answer(label: 'CAPTCHA' | 'OTP', value: string, submit: 'Submit' | 'Submit OTP') {
  fireEvent.change(screen.getByLabelText(label), { target: { value } });
  fireEvent.click(screen.getByRole('button', { name: submit }));
}

async function start(deps: PnbProductionDeps) {
  render(<Harness deps={deps} />);
  // It starts at once.
  await settleUi();
  await settleUi();
}

describe('Refresh dialog with the PNB adapter', () => {
  it('runs a full PNB refresh: wrong CAPTCHA, second try, OTP, both FD pages, summary, saved to the own member', async () => {
    const deps = pnbProductionDeps({ scenario: { newTabDelayMs: 1500 }, policies: memoryPolicies(), realSink: true });
    await start(deps);

    await pump(deps.clock, () => !!screen.queryByLabelText('CAPTCHA'));
    expect(screen.getByText('Try 1 of 2')).toBeInTheDocument();
    answer('CAPTCHA', 'WRONG1', 'Submit');
    await pump(deps.clock, () => screen.queryAllByText('Try 2 of 2').length > 0 && !!screen.queryByLabelText('CAPTCHA'));
    answer('CAPTCHA', SENTINEL.captcha, 'Submit');

    await pump(deps.clock, () => !!screen.queryByLabelText('OTP'));
    answer('OTP', SENTINEL.otp, 'Submit OTP');

    await pump(deps.clock, () => !!screen.queryByTestId('summary'));
    const summary = within(screen.getByTestId('summary'));
    expect(summary.getByText('3 done · 0 failed · 0 skipped')).toBeInTheDocument();
    expect(summary.getByText('PNB - Example · Balances')).toBeInTheDocument();
    expect(summary.getByText('PNB - Example · Fixed deposits')).toBeInTheDocument();

    // What the adapter read was saved as holdings of the caller's own member, through the RPC.
    const holdings = deps.sb.tables.holdings;
    expect(holdings.map((h) => [h.member_id, h.provider_login_id, h.category, h.kind, h.ref])).toEqual([
      [FAKE_MEMBER_ID, PNB_LOGIN_ID, 'bank_balance', 'savings', 'pnb.1234'],
      [FAKE_MEMBER_ID, PNB_LOGIN_ID, 'bank_balance', 'current', 'pnb.5678'],
      [FAKE_MEMBER_ID, PNB_LOGIN_ID, 'bank_balance', 'savings', 'pnb.4321'],
      [FAKE_MEMBER_ID, PNB_LOGIN_ID, 'fixed_deposits', 'fixed_deposit', 'pnb.fd-9001'],
      [FAKE_MEMBER_ID, PNB_LOGIN_ID, 'fixed_deposits', 'fixed_deposit', 'pnb.fd-9002'],
    ]);
    expect(holdings.slice(3).map((h) => h.maturity_date)).toEqual(['2027-03-15', '2027-12-01']);
    expect(deps.sb.tables.holding_values.map((v) => v.value_paise)).toEqual([12345678, -250000, 750050, 5000000, 10000000]);
    const rpcs = deps.sb.writes.filter((w) => w.op === 'rpc').map((w) => (w.payload as { p_member: string }).p_member);
    expect(rpcs).toEqual([FAKE_MEMBER_ID, FAKE_MEMBER_ID]);

    // The run and its steps were stored through the Supabase run store, with no secret in any write.
    expect(deps.sb.tables.refresh_runs).toHaveLength(1);
    expect(deps.sb.tables.refresh_runs[0].status).toBe('done');
    expect(deps.sb.tables.refresh_steps.map((s) => s.status)).toEqual(['done', 'done', 'done']);
    const written = JSON.stringify(deps.sb.writes);
    for (const secret of [SENTINEL.username, SENTINEL.password, SENTINEL.captcha, SENTINEL.otp]) expect(written).not.toContain(secret);

    // PNB's own flow ran on the fake host: new tab, two-page login, OTP, popup, menu, summary, FD pages.
    const clicks = deps.hosts[0].clicks();
    expect(clicks.slice(0, 2)).toEqual([SEL.userIdSubmit, SEL.loginSubmit]);
    expect(clicks.filter((c) => c === SEL.loginSubmit)).toHaveLength(2);
    // Then the header's Logout, once the reads are saved.
    expect(clicks.slice(-6)).toEqual([SEL.manageAccounts, SEL.summaryItem, SEL.fdLink(1), SEL.back, SEL.fdLink(3), SEL.logout]);
  });

  it('stops at the PNB security page, clicks nothing more, and stores the cap for the login', async () => {
    const deps = pnbProductionDeps({ scenario: { afterLogin: 'security-prompt' }, policies: memoryPolicies() });
    await start(deps);
    await pump(deps.clock, () => !!screen.queryByLabelText('CAPTCHA'));
    answer('CAPTCHA', SENTINEL.captcha, 'Submit');
    await pump(deps.clock, () => !!screen.queryByRole('button', { name: 'Summary' }));

    expect(screen.getByTestId('bar-step')).toHaveTextContent('PNB - Example showed a security prompt');
    expect(screen.getByTestId('security-stop')).toHaveTextContent('The app clicked nothing');
    const host = deps.hosts[0];
    const security = host.log.findIndex((a) => 'url' in a && a.url.includes('fx=d-security'));
    expect(security).toBeGreaterThan(-1);
    expect(host.log.slice(security).filter((a) => a.op === 'click' || a.op === 'fill' || a.op === 'navigate')).toEqual([]);

    const policy = await deps.store.getLoginPolicy(PNB_LOGIN_ID);
    expect(policy).toMatchObject({ loginId: PNB_LOGIN_ID, modeCap: 'user_types', lastSecurityPromptAt: expect.any(Number) });
  });

  it('saves nothing for a login that reads for another member, and says so in words', async () => {
    const deps = pnbProductionDeps({ scenario: { otp: false }, policies: memoryPolicies(), realSink: true, loginMemberId: 'eeeeeeee-0000-4000-8000-0000000000ee' });
    await start(deps);
    // The production deps load only the caller's own logins: this one is not offered at all.
    await settleUi();
    expect(deps.hosts).toHaveLength(0);
    expect(screen.getByText('You have no logins the app can read yet. Add an HDFC or PNB login in Settings, Accounts.')).toBeInTheDocument();
    expect(deps.sb.tables.holdings).toEqual([]);
    expect(deps.sb.writes.filter((w) => w.op === 'rpc')).toEqual([]);
  });
});
