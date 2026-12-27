/** The line a login card adds for a provider read only in part (Groww: bonds and US stocks). */
import { typedTooLine } from '@/components/settings/accounts-settings';
import { providerById } from '@/lib/providers/registry';

describe('typedTooLine', () => {
  it('names the categories Groww leaves to be typed in, in sentence case', () => {
    expect(typedTooLine(providerById('groww')!)).toBe('This login does not read bonds and US stocks. Add those under Accounts you type in.');
  });
});
