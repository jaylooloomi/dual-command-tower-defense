export function clientId(source: Pick<Crypto, 'getRandomValues'> & Partial<Pick<Crypto, 'randomUUID'>> = crypto) {
  if (source.randomUUID) return source.randomUUID()
  // LAN HTTP pages can use getRandomValues even when randomUUID is unavailable.
  return Array.from(source.getRandomValues(new Uint8Array(16)), n => n.toString(16).padStart(2, '0')).join('')
}
