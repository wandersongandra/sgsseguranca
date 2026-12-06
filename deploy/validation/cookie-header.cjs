function cookieHeader(headers, name) {
  const expectedName = String(name).toLowerCase();
  const values = typeof headers.getSetCookie === 'function'
    ? headers.getSetCookie()
    : [headers.get('set-cookie') || ''];

  for (const header of values) {
    for (const fragment of header.split(',')) {
      const cookie = fragment.trim();
      const separator = cookie.indexOf('=');
      if (separator <= 0 || cookie.slice(0, separator).trim().toLowerCase() !== expectedName) {
        continue;
      }

      const valueStart = separator + 1;
      const attributesStart = cookie.indexOf(';', valueStart);
      const value = cookie.slice(valueStart, attributesStart < 0 ? undefined : attributesStart).trim();
      if (value) return `${name}=${value}`;
    }
  }

  return '';
}

module.exports = { cookieHeader };
