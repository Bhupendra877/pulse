import { createHash, randomBytes } from 'node:crypto';
import { SignJWT, jwtVerify } from 'jose';
import { config } from '../config/index.js';

const secretKey = new TextEncoder().encode(config.auth.jwtSecret);

/** Short-lived JWT. Stateless: the server doesn't store it, it only verifies the signature. */
export async function signAccessToken(userId: string): Promise<string> {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'HS256' })
    .setSubject(userId)
    .setIssuer(config.auth.issuer)
    .setAudience(config.auth.audience)
    .setIssuedAt(now)
    .setExpirationTime(now + config.auth.accessTtlSeconds)
    .sign(secretKey);
}

/** Throws if the signature, issuer, audience or expiry is wrong. */
export async function verifyAccessToken(
  token: string,
): Promise<{ userId: string; expiresAt: number }> {
  const { payload } = await jwtVerify(token, secretKey, {
    algorithms: ['HS256'], // pin the algorithm: blocks "alg: none" and algorithm-confusion tricks
    issuer: config.auth.issuer,
    audience: config.auth.audience,
  });
  if (!payload.sub) throw new Error('Token has no subject');
  if (!payload.exp) throw new Error('Token has no expiry');
  return { userId: payload.sub, expiresAt: payload.exp };
}

/** Opaque random refresh token: 32 bytes = 256 bits of entropy. Not a JWT. */
export function generateRefreshToken(): string {
  return randomBytes(32).toString('base64url');
}

/**
 * Only this hash is stored in the DB. SHA-256 (not bcrypt) is correct here: the token is
 * already high-entropy random, so there's nothing to brute-force, and we need a fast,
 * deterministic hash to look the session up by it.
 */
export function hashRefreshToken(token: string): string {
  return createHash('sha256').update(token).digest('hex');
}
