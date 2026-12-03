import { describe, expect, it } from 'vitest';
import { parseRequestTypes, requestTypesLabel, requestTypesOf } from '@/lib/marketingRequestHelpers';

describe('marketing request collateral types (multi-select)', () => {
  it('keeps every known kind, in order, de-duplicated', () => {
    expect(parseRequestTypes({ requestTypes: ['social_media', 'brochure_flyer', 'social_media', 'bogus'] })).toEqual(['social_media', 'brochure_flyer']);
  });
  it('still accepts the old single requestType', () => {
    expect(parseRequestTypes({ requestType: 'video_reel' })).toEqual(['video_reel']);
  });
  it('falls back to other when nothing valid is picked', () => {
    expect(parseRequestTypes({ requestTypes: [] })).toEqual(['other']);
    expect(parseRequestTypes(null)).toEqual(['other']);
  });
  it('reads old single-type rows and new list rows', () => {
    expect(requestTypesOf({ request_type: 'banner_standee', request_types: [] })).toEqual(['banner_standee']);
    expect(requestTypesLabel({ request_type: 'brochure_flyer', request_types: ['brochure_flyer', 'social_media'] })).toBe('Brochure / Flyer, Social Media Post');
  });
});

import { canDeleteMarketingRequest } from '@/lib/marketingRequestHelpers';
describe('canDeleteMarketingRequest', () => {
  const rec = { created_by: 'riya' };
  it('the requester can delete', () => expect(canDeleteMarketingRequest({ username: 'riya', role: 'user' }, rec)).toBe(true));
  it('admin and superadmin can delete', () => {
    expect(canDeleteMarketingRequest({ username: 'boss', role: 'admin' }, rec)).toBe(true);
    expect(canDeleteMarketingRequest({ username: 'root', role: 'superadmin' }, rec)).toBe(true);
  });
  it('nobody else — managers, marketing, other users', () => {
    for (const role of ['manager', 'marketing', 'user', 'sales-manager']) {
      expect(canDeleteMarketingRequest({ username: 'someone', role }, rec)).toBe(false);
    }
  });
});
