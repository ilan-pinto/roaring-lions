/** GH-2348: `loginPageHtml`, the page gating /stats. Messages and expected fragments are literals. */
import { describe, expect, it } from 'vitest';
import { loginPageHtml } from './login-page';

describe('loginPageHtml (GH-2348)', () => {
  it('escapes ampersand, less-than, greater-than and double quote in the message', () => {
    const html = loginPageHtml('<a href="x">Tom & Jerry</a>');
    expect(html).toContain('<p class="msg">&lt;a href=&quot;x&quot;&gt;Tom &amp; Jerry&lt;/a&gt;</p>');
    expect(html).not.toContain('<a href="x">');
  });

  it('draws no message element when none is given', () => {
    expect(loginPageHtml()).not.toContain('class="msg"');
    expect(loginPageHtml('')).not.toContain('class="msg"');
    expect(loginPageHtml('Wrong password')).toContain('<p class="msg">Wrong password</p>');
  });

  it('posts to /stats/login with a password input', () => {
    const html = loginPageHtml();
    expect(html).toContain('<form method="post" action="/stats/login">');
    expect(html).toContain('<input id="password" name="password" type="password"');
  });
});
