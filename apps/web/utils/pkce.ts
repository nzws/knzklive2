const toBase64Url = (bytes: Uint8Array) =>
  btoa(String.fromCharCode(...bytes))
    .replace(/\+/g, '-')
    .replace(/\//g, '_')
    .replace(/=+$/, '');

export const createCodeVerifier = () =>
  toBase64Url(crypto.getRandomValues(new Uint8Array(32)));

export const getCodeChallenge = async (verifier: string) => {
  const hash = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(verifier)
  );
  return toBase64Url(new Uint8Array(hash));
};
