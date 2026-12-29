/**
 * Kleiner serverseitiger Cookie-Speicher für die Zattoo-Sitzung.
 * Die Cookies verlassen den Prozess nicht und werden nicht persistiert.
 */
export class CookieJar {
  private readonly cookies = new Map<string, string>();

  clear(): void {
    this.cookies.clear();
  }

  storeFromHeaders(headers: Headers): void {
    const withCookies = headers as Headers & { getSetCookie?: () => string[] };
    const values = typeof withCookies.getSetCookie === 'function'
      ? withCookies.getSetCookie()
      : [headers.get('set-cookie')].filter((value): value is string => Boolean(value));

    for (const value of values) {
      const parts = value.split(';');
      const first = parts.shift()?.trim();
      if (!first) continue;
      const eq = first.indexOf('=');
      if (eq <= 0) continue;
      const name = first.slice(0, eq).trim();
      const cookieValue = first.slice(eq + 1).trim();
      let remove = cookieValue === '';
      for (const attr of parts) {
        const [attrNameRaw, ...rest] = attr.split('=');
        const attrName = attrNameRaw?.trim().toLowerCase();
        const attrValue = rest.join('=').trim();
        if (attrName === 'max-age') {
          const seconds = Number(attrValue);
          if (Number.isFinite(seconds) && seconds <= 0) remove = true;
        } else if (attrName === 'expires') {
          const expires = Date.parse(attrValue);
          if (Number.isFinite(expires) && expires <= Date.now()) remove = true;
        }
      }
      if (remove) this.cookies.delete(name);
      else this.cookies.set(name, cookieValue);
    }
  }

  header(): string {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  get(name: string): string | undefined {
    return this.cookies.get(name);
  }

  set(name: string, value: string): void {
    if (value) this.cookies.set(name, value);
    else this.cookies.delete(name);
  }

  delete(name: string): void {
    this.cookies.delete(name);
  }
}
