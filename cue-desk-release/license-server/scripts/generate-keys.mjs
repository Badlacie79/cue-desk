import crypto from 'node:crypto';

const { publicKey, privateKey } = crypto.generateKeyPairSync('ed25519');

const publicPem = publicKey.export({ type: 'spki', format: 'pem' }).trim();
const privatePkcs8B64 = privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64');

console.log('======================================================================');
console.log('1) PRIVATE KEY -> Save ONLY in Cloudflare (NEVER put inside the app!)');
console.log('   Run: npx wrangler secret put PRIVATE_KEY_PKCS8_B64');
console.log('   Then paste this single line:');
console.log('----------------------------------------------------------------------');
console.log(privatePkcs8B64);
console.log('');
console.log('======================================================================');
console.log('2) PUBLIC KEY -> Paste into app/config.js as PUBLIC_KEY_PEM:');
console.log('----------------------------------------------------------------------');
console.log('`' + publicPem + '`');
console.log('======================================================================');
