import { vi } from 'vitest';
/**
 * The released Android app showed "Refresh runs in the Android app" when the
 * Refresh icon was tapped inside the Android app: the app's production refresh
 * dependencies had no platform there (a BankrollTracker bug, kept as a test).
 * These tests build the dependencies exactly as the app does (AppRefresh:
 * productionRefreshDeps with the client, the user and the vault) with
 * Capacitor reporting the Android app and the BankWebView plugin.
 */
import { act, fireEvent, render, screen } from '@testing-library/react';
import { FAKE_MEMBER_ID, FAKE_USER_ID, fakeSupabase } from '@/lib/refresh-ui/testing/fake-supabase';
import { productionRefreshDeps } from '@/lib/refresh-ui/production-deps';
import { RefreshButton } from '@/components/refresh/refresh-button';
import '@/lib/i18n';

// Every value the app sends to its ScreenAwake plugin, through the plugin it registers itself.
const screenAwakeCalls = vi.hoisted(() => [] as boolean[]);

vi.mock('@capacitor/core', async () => {
  const actual = await vi.importActual<typeof import('@capacitor/core')>('@capacitor/core');
  return {
    ...actual,
    Capacitor: {
      ...actual.Capacitor,
      isNativePlatform: () => true,
      getPlatform: () => 'android',
      isPluginAvailable: (name: string) => name === 'BankWebView',
    },
    // Only ScreenAwake is answered: no other native plugin is reached in these tests.
    registerPlugin: (name: string) =>
      name === 'ScreenAwake'
        ? {
            setKeepScreenOn: async ({ on }: { on: boolean }) => {
              screenAwakeCalls.push(on);
            },
          }
        : {},
  };
});

const LOGIN_ID = 'bbbbbbbb-0000-4000-8000-0000000000a1';

function seeded() {
  const sb = fakeSupabase();
  sb.tables.provider_logins.push({
    id: LOGIN_ID,
    user_id: FAKE_USER_ID,
    member_id: FAKE_MEMBER_ID,
    provider: 'pnb',
    label: 'PNB - Example',
    login_mode: 'auto',
    login_mode_cap: null,
    sort_order: 0,
    created_at: '2026-12-01T00:00:00.000Z',
  });
  return sb;
}

describe('refresh inside the Android app', () => {
  beforeAll(() => {
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  beforeEach(() => {
    screenAwakeCalls.length = 0;
  });

  it('builds the Android platform from the call the app makes', () => {
    const deps = productionRefreshDeps({ client: seeded().client, userId: FAKE_USER_ID, getUnlockedVault: async () => null });
    expect(deps.platform).not.toBeNull();
    expect(deps.platform?.device).toBe('Android app');
    expect(deps.platform?.adapters.map((a) => a.provider)).toEqual(['hdfc', 'icici', 'sbi', 'pnb', 'canara', 'protean_cra', 'kfintech', 'epfo', 'groww', 'zerodha', 'mf_central', 'tata_aia']);
    // The log of a run that did not finish is kept on the phone.
    expect(deps.refreshLogs).not.toBeNull();
  });

  it('opens the refresh flow, not the web message, when Refresh is tapped', async () => {
    // A locked vault: the run stops before it starts, at the Start screen that says so.
    const deps = productionRefreshDeps({ client: seeded().client, userId: FAKE_USER_ID, getUnlockedVault: async () => null });
    render(<RefreshButton deps={deps} onAddByHand={() => undefined} />);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Refresh balances' }));
      for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
    });
    expect(screen.queryByText('Refresh runs in the Android app')).not.toBeInTheDocument();
    expect(screen.getByTestId('vault-locked')).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Start' })).toBeInTheDocument();
    // The run held the screen on through the app's ScreenAwake plugin and let it go when it stopped.
    expect(screenAwakeCalls).toEqual([true, false]);
  });
});
