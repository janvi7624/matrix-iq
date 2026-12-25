import { describe, expect, it } from 'vitest';
import { renderPitchEmail } from '../../lib/acquisition/pitchEmailTemplate';

describe('renderPitchEmail', () => {
  it('escapes the pitch text and carries the unsubscribe link', () => {
    const { html, text } = renderPitchEmail('Hello', 'Para one <b>x</b>\n\nPara two', 'https://x.test/u?t=1');
    expect(html).toContain('&lt;b&gt;x&lt;/b&gt;');
    expect(html).not.toContain('<b>x</b>');
    expect(html).toContain('Unsubscribe');
    expect(text).toContain('Unsubscribe: https://x.test/u?t=1');
  });

  it('omits the footer when no unsubscribe URL can be built', () => {
    const { html, text } = renderPitchEmail('Hi', 'Body', '');
    expect(html).not.toContain('Unsubscribe');
    expect(text).toBe('Body');
  });
});
