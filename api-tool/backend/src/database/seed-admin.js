/**
 * Khởi tạo tài khoản Admin đầu tiên (hoặc đặt lại mật khẩu với --reset).
 *
 *   npm run seed:admin                      # hỏi thông tin trên terminal (mật khẩu được ẩn)
 *   npm run seed:admin -- --reset           # đặt lại mật khẩu cho tài khoản đã tồn tại
 *
 * Có thể truyền qua biến môi trường (chỉ đặt tạm khi chạy lệnh, KHÔNG lưu mật khẩu trong .env):
 *   SEED_ADMIN_USERNAME, SEED_ADMIN_DISPLAY_NAME, SEED_ADMIN_PASSWORD
 */
import readline from 'node:readline';
import { initDatabase, closeDatabase } from './index.js';
import { adminsRepository } from '../modules/admins/admins.repository.js';
import { adminsService, validateUsername } from '../modules/admins/admins.service.js';
import { destroySessionsForAdmin } from '../modules/auth/session.service.js';
import { assertPasswordPolicy, hashPassword } from '../services/password.service.js';

function ask(question, { hidden = false } = {}) {
  return new Promise((resolve) => {
    const rl = readline.createInterface({ input: process.stdin, output: process.stdout, terminal: true });
    if (hidden) {
      rl._writeToOutput = function writeToOutput(str) {
        if (str.includes(question)) rl.output.write(str);
        else rl.output.write('*');
      };
    }
    rl.question(question, (answer) => {
      rl.close();
      if (hidden) process.stdout.write('\n');
      resolve(answer.trim());
    });
  });
}

async function main() {
  const reset = process.argv.includes('--reset');
  initDatabase();

  const username = process.env.SEED_ADMIN_USERNAME || (await ask('Tên đăng nhập Admin: '));
  validateUsername(username);
  const existing = adminsRepository.findByUsername(username);

  if (existing && !reset) {
    console.error(`Tài khoản "${username}" đã tồn tại. Dùng "npm run seed:admin -- --reset" để đặt lại mật khẩu.`);
    process.exitCode = 1;
    return;
  }
  if (!existing && !reset && adminsRepository.count() > 0) {
    console.warn('Lưu ý: đã có Admin trong hệ thống. Nên tạo tài khoản mới trong giao diện quản trị.');
  }

  const displayName = existing
    ? existing.display_name
    : process.env.SEED_ADMIN_DISPLAY_NAME || (await ask('Tên hiển thị: ')) || username;

  let password = process.env.SEED_ADMIN_PASSWORD;
  if (!password) {
    password = await ask('Mật khẩu: ', { hidden: true });
    const confirm = await ask('Nhập lại mật khẩu: ', { hidden: true });
    if (password !== confirm) throw new Error('Mật khẩu nhập lại không khớp.');
  }
  assertPasswordPolicy(password);

  if (existing) {
    adminsRepository.setPassword(existing.id, await hashPassword(password));
    adminsRepository.setActive(existing.id, true);
    destroySessionsForAdmin(existing.id);
    console.log(`Đã đặt lại mật khẩu và mở khóa tài khoản "${existing.username}".`);
  } else {
    const admin = await adminsService.create({ username, displayName, password });
    console.log(`Đã tạo Admin "${admin.username}" (ID ${admin.id}).`);
  }
}

main()
  .catch((err) => {
    console.error(`Lỗi: ${err.message}`);
    process.exitCode = 1;
  })
  .finally(() => closeDatabase());
