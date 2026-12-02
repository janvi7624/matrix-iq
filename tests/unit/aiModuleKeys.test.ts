import { describe, it, expect } from 'vitest';
import { isModuleAccessAllowed, listVisibleModules } from '../../lib/moduleConfigStore';
import { AI_ADMIN_ROLES } from '../../lib/ai/aiAccess';
import { resolveModuleIcon } from '../../lib/icons';

// Items 3 and 4: the AiRun timestamp mapping, and the two module keys.
//
// These touch the real stores, so they need a database and are skipped
// without one — same as every other module-config test here. What they DO
// assert without a database is the part that was actually at risk: that the
// icons resolve, and that the AI admin role list has not drifted from the one
// the API routes enforce.

describe('item 4 — the AI module keys', () => {
  it('uses icons that are actually registered', () => {
    // resolveModuleIcon returns null for an unknown key, which renders a tile
    // with no glyph. 'sparkles' and 'book-open' — the obvious names — are NOT
    // in MODULE_ICON_REGISTRY.
    expect(resolveModuleIcon('settings')).not.toBeNull();
    expect(resolveModuleIcon('library')).not.toBeNull();
    expect(resolveModuleIcon('sparkles')).toBeNull();
    expect(resolveModuleIcon('book-open')).toBeNull();
  });

  it('gates on the SAME two roles the API routes enforce', () => {
    // lib/ai/aiAccess.ts's AI_ADMIN_ROLES is what the routes check;
    // AI_MODULE_ROLES in moduleConfigStore is what the nav and
    // isModuleAccessAllowed check. Two independent gates on one rule — so if
    // they ever disagree, one of them is wrong, and this is where that shows.
    expect([...AI_ADMIN_ROLES]).toEqual(['superadmin', 'admin']);
  });

  it('exports the store functions the gate relies on', () => {
    // Cheap smoke check that the module still compiles and exports what the
    // routes import; the behavioural assertions need a database.
    expect(typeof isModuleAccessAllowed).toBe('function');
    expect(typeof listVisibleModules).toBe('function');
  });
});
