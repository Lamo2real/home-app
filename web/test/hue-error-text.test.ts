import { createElement, Fragment } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { hueErrorText } from '../src/ui/settings/Screens';

const text = (reason: string | null) =>
  renderToStaticMarkup(createElement(Fragment, null, hueErrorText(reason))).replace(/<[^>]+>/g, '');

describe('hueErrorText', () => {
  it('says the bridge is not in this Philips account for link_button_failed', () => {
    expect(text('link_button_failed')).toContain('isn’t in this Philips account');
    expect(text('link_button_failed')).not.toContain('unplug');
  });
  it('says the bridge is not in this Philips account for app_key_failed', () => {
    expect(text('app_key_failed')).toContain('sign in with the same account');
  });
  it('tells the owner they said no for access_denied', () => {
    expect(text('access_denied')).toBe('You said no on the Philips page. Press Connect my lights to try again.');
  });
  it('says it took too long for invalid_state', () => {
    expect(text('invalid_state')).toBe('That took too long. Press Connect my lights again.');
  });
  it('says it took too long for missing_params', () => {
    expect(text('missing_params')).toBe('That took too long. Press Connect my lights again.');
  });
  it('keeps the general advice for any other code', () => {
    expect(text('token_failed')).toContain('unplug the Hue Bridge for 10 seconds');
    expect(text(null)).toContain('Connecting didn’t finish');
  });
});
