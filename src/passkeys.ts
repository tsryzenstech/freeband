import { api } from './cloud'
const dec = (s: string) => Uint8Array.from(atob(s.replace(/-/g, '+').replace(/_/g, '/')), c => c.charCodeAt(0)), enc = (b: ArrayBuffer) => btoa(String.fromCharCode(...new Uint8Array(b))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
export const canPasskey = () => !!window.PublicKeyCredential && isSecureContext
const plain = (e: unknown): never => { throw (e as Error).name === 'NotAllowedError' ? new Error('Passkey cancelled') : (e as Error).name === 'InvalidStateError' ? new Error('This device already has a passkey for your account') : e }
export async function addPasskey(proof: object) {
  const o = await api('POST', '/me/passkeys/start', proof), c = await navigator.credentials.create({ publicKey: { challenge: dec(o.challenge), rp: { id: o.rp, name: 'FreeBand' }, user: { id: dec(o.user.id), name: o.user.name, displayName: o.user.display }, pubKeyCredParams: [{ type: 'public-key', alg: -7 }, { type: 'public-key', alg: -257 }], authenticatorSelection: { residentKey: 'required', userVerification: 'required' }, excludeCredentials: o.exclude.map((id: string) => ({ type: 'public-key', id: dec(id) })), timeout: 120000 } }).catch(plain) as PublicKeyCredential
  const r = c.response as AuthenticatorAttestationResponse, key = r.getPublicKey(); if (!key) throw new Error('This passkey type isn\'t supported'); await api('POST', '/me/passkeys', { id: enc(c.rawId), client: enc(r.clientDataJSON), data: enc(r.getAuthenticatorData()), key: enc(key) })
}
export async function loginWithPasskey() {
  const o = await api('POST', '/auth/passkey/start', {}), c = await navigator.credentials.get({ publicKey: { challenge: dec(o.challenge), rpId: o.rp, userVerification: 'required', timeout: 120000 } }).catch(plain) as PublicKeyCredential, r = c.response as AuthenticatorAssertionResponse
  await api('POST', '/auth/passkey', { challenge: o.challenge, id: enc(c.rawId), client: enc(r.clientDataJSON), data: enc(r.authenticatorData), sig: enc(r.signature) })
}
