const CODE_RE = /^[A-Z0-9-]{4,32}$/;
// "ID@token": a 6-digit user ID and a 4-digit token. It is also the customer's Wi-Fi password.
const LOGIN_RE = /^[1-9][0-9]{5}@[0-9]{4}$/;

export function normalizeCode(raw: string): string | null {
  const code = raw.toUpperCase().trim();
  return CODE_RE.test(code) || LOGIN_RE.test(code) ? code : null;
}

function digit(limit: number): number {
  const bytes = new Uint8Array(1);
  // values past the last full block are dropped, so every digit is equally likely
  do crypto.getRandomValues(bytes); while (bytes[0] >= 256 - (256 % limit));
  return bytes[0] % limit;
}

export function generateLogin(): string {
  let id = String(1 + digit(9));
  for (let i = 0; i < 5; i++) id += digit(10);
  let token = '';
  for (let i = 0; i < 4; i++) token += digit(10);
  return `${id}@${token}`;
}
