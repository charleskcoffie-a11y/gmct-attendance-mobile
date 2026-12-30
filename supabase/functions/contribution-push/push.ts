// Web Push without a message body: only the signed "this is GMCT" header is needed.
const SUBJECT = 'mailto:info@gmct-ca.org';
const ALGORITHM = { name: 'ECDSA', namedCurve: 'P-256' };

export interface PushKey { public: string; private: JsonWebKey }

const base64url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const encode = (value: unknown) => base64url(new TextEncoder().encode(JSON.stringify(value)));

export async function createKeys() {
  const pair = await crypto.subtle.generateKey(ALGORITHM, true, ['sign', 'verify']) as CryptoKeyPair;
  return {
    p_public: base64url(new Uint8Array(await crypto.subtle.exportKey('raw', pair.publicKey))),
    p_private: await crypto.subtle.exportKey('jwk', pair.privateKey),
  };
}

// Apple asks for a header to be reused for at least an hour, so keep each one.
const headers = new Map<string, { value: string; madeAt: number }>();

export async function authorization(endpoint: string, key: PushKey, now = Date.now()) {
  const aud = new URL(endpoint).origin;
  const kept = headers.get(aud + key.public);
  if (kept && now - kept.madeAt < 2 * 3600_000) return kept.value;
  const unsigned = `${encode({ typ: 'JWT', alg: 'ES256' })}.${encode({ aud, exp: Math.floor(now / 1000) + 12 * 3600, sub: SUBJECT })}`;
  const signer = await crypto.subtle.importKey('jwk', key.private, ALGORITHM, false, ['sign']);
  const signature = await crypto.subtle.sign({ name: 'ECDSA', hash: 'SHA-256' }, signer, new TextEncoder().encode(unsigned));
  const value = `vapid t=${unsigned}.${base64url(new Uint8Array(signature))}, k=${key.public}`;
  headers.set(aud + key.public, { value, madeAt: now });
  return value;
}

export async function sendPush(endpoint: string, key: PushKey): Promise<{ status: number; error?: string }> {
  try {
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: { Authorization: await authorization(endpoint, key), TTL: '86400', Urgency: 'normal', Topic: 'contribution' },
      redirect: 'manual',
      signal: AbortSignal.timeout(10_000),
    });
    const text = await response.text();
    return response.ok ? { status: response.status } : { status: response.status, error: text.slice(0, 300) };
  } catch (error) {
    return { status: 0, error: String(error).slice(0, 300) };
  }
}
