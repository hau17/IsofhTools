import { generateEncryptionKey } from '../services/crypto.service.js';

console.log('Thêm dòng sau vào file .env (giữ bí mật, không commit):');
console.log(`APP_ENCRYPTION_KEY=${generateEncryptionKey()}`);
