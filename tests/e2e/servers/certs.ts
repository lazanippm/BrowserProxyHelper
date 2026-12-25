// Generate a self-signed certificate for the HTTPS test proxy with OpenSSL, bundled with Git for Windows.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const OPENSSL_CANDIDATES = [
  'openssl',
  'C:\\Program Files\\Git\\usr\\bin\\openssl.exe',
  'C:\\Program Files\\Git\\mingw64\\bin\\openssl.exe',
];

export function ensureTestCertificate(dir: string): { key: string; cert: string } {
  const keyPath = join(dir, 'proxy-key.pem');
  const certPath = join(dir, 'proxy-cert.pem');
  if (!existsSync(keyPath) || !existsSync(certPath)) {
    mkdirSync(dir, { recursive: true });
    const args = [
      'req',
      '-x509',
      '-newkey',
      'rsa:2048',
      '-nodes',
      '-keyout',
      keyPath,
      '-out',
      certPath,
      '-days',
      '30',
      '-subj',
      '/CN=ph-test-proxy',
      '-addext',
      'subjectAltName=DNS:proxy.test,IP:127.0.0.1',
    ];
    const errors: string[] = [];
    const ok = OPENSSL_CANDIDATES.some((bin) => {
      try {
        execFileSync(bin, args, {
          stdio: 'ignore',
          env: { ...process.env, MSYS_NO_PATHCONV: '1' },
        });
        return true;
      } catch (error) {
        errors.push(`${bin}: ${String(error)}`);
        return false;
      }
    });
    if (!ok)
      throw new Error(`OpenSSL is required to generate a test certificate.\n${errors.join('\n')}`);
  }
  return { key: readFileSync(keyPath, 'utf8'), cert: readFileSync(certPath, 'utf8') };
}
