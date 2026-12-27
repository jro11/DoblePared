import {
  isPasswordWithinBcryptLimit,
  resolveAuthBackLink,
  returnUrlQueryParams,
  sanitizeReturnUrl,
  utf8ByteLength,
} from './auth.utils';

describe('auth.utils', () => {
  describe('sanitizeReturnUrl', () => {
    it('accepts a normal relative path with query and fragment', () => {
      expect(sanitizeReturnUrl('/c/club-demo?dia=2027-01-10&deporte=padel#hora-19')).toBe(
        '/c/club-demo?dia=2027-01-10&deporte=padel#hora-19',
      );
      expect(sanitizeReturnUrl('/mi-cuenta')).toBe('/mi-cuenta');
    });

    it('rejects open-redirect, encoded, and unsafe URLs', () => {
      expect(sanitizeReturnUrl('//evil.example')).toBe('/');
      expect(sanitizeReturnUrl('//evil.example/path')).toBe('/');
      expect(sanitizeReturnUrl('/x/..//evil.example')).toBe('/');
      expect(sanitizeReturnUrl('/.//evil.example')).toBe('/');
      expect(sanitizeReturnUrl('/%2e//evil.example')).toBe('/');
      expect(sanitizeReturnUrl('/\\evil.example')).toBe('/');
      expect(sanitizeReturnUrl('/path\\evil')).toBe('/');
      expect(sanitizeReturnUrl('https://evil.example')).toBe('/');
      expect(sanitizeReturnUrl('http://evil.example/clubes')).toBe('/');
      expect(sanitizeReturnUrl('%2F%2Fevil.example')).toBe('/');
      expect(sanitizeReturnUrl('/%2f/evil.example')).toBe('/');
      expect(sanitizeReturnUrl('/%5cevil.example')).toBe('/');
      expect(sanitizeReturnUrl('https%3A%2F%2Fevil.example')).toBe('/');
      expect(sanitizeReturnUrl('javascript:alert(1)')).toBe('/');
      expect(sanitizeReturnUrl('javascript://comment%0aalert(1)')).toBe('/');
      expect(sanitizeReturnUrl('data:text/html,<script>alert(1)</script>')).toBe('/');
      expect(sanitizeReturnUrl('')).toBe('/');
      expect(sanitizeReturnUrl(null)).toBe('/');
      expect(sanitizeReturnUrl(undefined)).toBe('/');
      expect(sanitizeReturnUrl('/clubes\nSet-Cookie: a=b')).toBe('/');
    });

    it('returns query params only for non-root safe paths', () => {
      expect(returnUrlQueryParams('/mi-cuenta')).toEqual({ returnUrl: '/mi-cuenta' });
      expect(returnUrlQueryParams('/')).toBeNull();
      expect(returnUrlQueryParams('//evil.com')).toBeNull();
      expect(returnUrlQueryParams('https://evil.com')).toBeNull();
    });
  });

  describe('resolveAuthBackLink', () => {
    it('AC-07-12: resolves external or unsafe returnUrl to Home (/) even when its path looks internal', () => {
      for (const external of [
        'https://evil.com/c/club-demo',
        'http://evil.com/clubes',
        '//evil.com/c/club-demo?dia=2027-01-10',
        '//evil.com/mi-cuenta',
        'javascript:alert(1)',
        '/\\evil.com/clubes',
      ]) {
        expect(resolveAuthBackLink(external), external).toEqual({
          labelKey: 'nav.home',
          link: { path: '/', queryParams: null, fragment: undefined },
        });
      }
    });

    it('resolves safe internal returnUrl paths with their matching destination label', () => {
      expect(resolveAuthBackLink('/c/club-demo?dia=2027-01-10&deporte=padel')).toEqual({
        labelKey: 'nav.schedule',
        link: {
          path: '/c/club-demo',
          queryParams: { dia: '2027-01-10', deporte: 'padel' },
          fragment: undefined,
        },
      });
      expect(resolveAuthBackLink('/clubes')).toEqual({
        labelKey: 'nav.clubs',
        link: { path: '/clubes', queryParams: null, fragment: undefined },
      });
    });
  });

  describe('UTF-8 BCrypt password byte limit', () => {
    it('counts multi-byte characters accurately against the 72-byte limit', () => {
      expect(utf8ByteLength('a'.repeat(72))).toBe(72);
      expect(isPasswordWithinBcryptLimit('a'.repeat(72))).toBe(true);
      expect(isPasswordWithinBcryptLimit('a'.repeat(73))).toBe(false);

      // 'ñ' is 2 bytes in UTF-8: 36 * 2 = 72 bytes (allowed), 37 * 2 = 74 bytes (rejected)
      expect(utf8ByteLength('ñ'.repeat(36))).toBe(72);
      expect(isPasswordWithinBcryptLimit('ñ'.repeat(36))).toBe(true);
      expect(utf8ByteLength('ñ'.repeat(37))).toBe(74);
      expect(isPasswordWithinBcryptLimit('ñ'.repeat(37))).toBe(false);

      // '🎾' is 4 bytes in UTF-8: 18 * 4 = 72 bytes (allowed), 19 * 4 = 76 bytes (rejected)
      expect(utf8ByteLength('🎾'.repeat(18))).toBe(72);
      expect(isPasswordWithinBcryptLimit('🎾'.repeat(18))).toBe(true);
      expect(utf8ByteLength('🎾'.repeat(19))).toBe(76);
      expect(isPasswordWithinBcryptLimit('🎾'.repeat(19))).toBe(false);
    });
  });
});
