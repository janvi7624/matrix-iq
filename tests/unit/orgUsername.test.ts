import { describe, expect, it } from 'vitest';
import { applyOrgPrefix, orgUsernamePrefix, usernameOrgSlug } from '../../lib/tenant/orgUsername';

describe('organization usernames', () => {
  it('prefixes a username with its organization short name', () => {
    expect(orgUsernamePrefix('Allbotix')).toBe('allbotix.');
    expect(applyOrgPrefix('admin', 'allbotix')).toBe('allbotix.admin');
    expect(applyOrgPrefix('  ravi.k ', 'allbotix')).toBe('allbotix.ravi.k');
  });

  it('does not prefix twice', () => {
    expect(applyOrgPrefix('allbotix.admin', 'allbotix')).toBe('allbotix.admin');
    expect(applyOrgPrefix('Allbotix.Admin', 'allbotix')).toBe('Allbotix.Admin');
  });

  it('leaves NANTA usernames alone', () => {
    expect(applyOrgPrefix('janvi.thummar', null)).toBe('janvi.thummar');
    expect(applyOrgPrefix('admin', 'nanta')).toBe('admin');
  });

  it('reads the organization short name from a username', () => {
    expect(usernameOrgSlug('allbotix.ravi')).toBe('allbotix');
    expect(usernameOrgSlug('Allbotix.ravi.k')).toBe('allbotix');
    expect(usernameOrgSlug('admin')).toBeNull();
    expect(usernameOrgSlug('.admin')).toBeNull();
  });
});
