import crypto from 'node:crypto';
import { getDb, nowIso } from '../../database/index.js';

// Danh sách lấy từ pre-request script "lay so kiosk" / "tiep don moi" trong Postman Collection.
const HO = [
  'Nguyễn', 'Lê', 'Trần', 'Bùi', 'Phạm', 'Hoàng', 'Vũ', 'Đặng', 'Đỗ', 'Nông', 'Phan', 'Võ', 'Huỳnh', 'Dương', 'Trương', 'Đinh',
  'Hồ', 'Ngô', 'Lý', 'Mai', 'Tạ', 'Cao', 'Lâm', 'Châu', 'Tô', 'Thái', 'La', 'Quách', 'Lương', 'Lưu', 'Kiều', 'Tăng',
  'Mạc', 'Hà', 'Chu', 'Thạch', 'Triệu', 'Đoàn', 'Từ', 'Ông', 'Bạch', 'Khương', 'Phùng', 'Vương', 'Diệp', 'Tống', 'Đào', 'Trịnh',
];
const TEN_LOT = [
  'Văn', 'Thị', 'Đức', 'Minh', 'Thu', 'Ngọc', 'Thanh', 'Đình', 'Hoàng', 'Quốc', 'Gia', 'Hữu', 'Anh', 'Xuân', 'Phúc', 'Khánh',
  'Tuấn', 'Trọng', 'Công', 'Mạnh', 'Bảo', 'Kim', 'Mỹ', 'Nhật', 'Thiên', 'Đăng', 'Quang', 'Hồng', 'Thành', 'Tấn', 'Việt', 'Đan',
  'Phương', 'Thùy', 'Diệu', 'Bích', 'Ánh', 'Yến', 'Uyên', 'Tường', 'Hoài', 'Như', 'Thanh', 'Nguyên', 'Trúc', 'Hải', 'Đông', 'Khắc',
];
const TEN_CHINH = [
  'Hậu.', 'Hằng.', 'Cam.', 'Anh.', 'Tuấn.', 'Linh.', 'Dũng.', 'Sơn.', 'Lan.', 'Hà.', 'Phương.', 'Trang.', 'Minh.', 'Nam.', 'Long.', 'Khang.',
  'Phúc.', 'Thịnh.', 'Khôi.', 'Quân.', 'Kiệt.', 'Bảo.', 'Duy.', 'Khoa.', 'Tùng.', 'Huy.', 'Hoàng.', 'Đạt.', 'Thành.', 'Hiếu.', 'Nghĩa.', 'Trí.',
  'Nhân.', 'Vinh.', 'Tài.', 'Toàn.', 'Phong.', 'Bình.', 'Cường.', 'Lộc.', 'Vy.', 'Nhi.', 'Ngân.', 'Thảo.', 'Chi.', 'My.', 'Trâm.', 'Quỳnh.',
  'Nhung.', 'Hương.', 'Hoa.', 'Thúy.', 'Hiền.', 'Diễm.', 'Oanh.', 'Loan.', 'Ngọc.', 'Châu.', 'Tiên.', 'Thư.', 'Tâm.', 'Ly.', 'Đào.', 'Dung.',
  'Yến.', 'Hạnh.', 'Mai.', 'Thủy.', 'Tuyết.', 'Ái.', 'Uyên.', 'Trinh.', 'Thanh.', 'Tú.', 'Như.', 'Thi.', 'Xuân.', 'Khánh.', 'An.', 'Thy.',
  'Diệp.', 'Lam.', 'Đan.', 'Mẫn.', 'Phụng.', 'Tuyền.', 'Quyên.', 'Bích.',
];

const MIN_BIRTH = new Date('1940-01-01T00:00:00').getTime();
const MAX_BIRTH = new Date('2025-12-31T00:00:00').getTime();

export const GENDER = Object.freeze({ MALE: 1, FEMALE: 2 });

const pick = (arr) => arr[crypto.randomInt(arr.length)];
const pad = (n) => String(n).padStart(2, '0');

function exactAge(birth, today = new Date()) {
  let age = today.getFullYear() - birth.getFullYear();
  if (today.getMonth() < birth.getMonth() || (today.getMonth() === birth.getMonth() && today.getDate() < birth.getDate())) age--;
  return age;
}

/**
 * Cấp mã BH duy nhất theo đúng định dạng collection: tiền tố + 4 số cuối timestamp + 3 số ngẫu nhiên.
 * Mã đã cấp được lưu trong bảng used_insurance_codes nên không bao giờ cấp lại.
 */
export function reserveInsuranceCode(prefix) {
  const insert = getDb().prepare('INSERT OR IGNORE INTO used_insurance_codes (code, created_at) VALUES (?, ?)');
  for (let attempt = 0; attempt < 200; attempt++) {
    const middle = attempt < 50 ? Date.now().toString().slice(-4) : String(crypto.randomInt(10000)).padStart(4, '0');
    const code = `${prefix}${middle}${String(crypto.randomInt(1000)).padStart(3, '0')}`;
    if (insert.run(code, nowIso()).changes === 1) return code;
  }
  throw new Error('Không cấp được mã BH duy nhất (đã thử 200 lần).');
}

/**
 * Sinh dữ liệu hành chính ngẫu nhiên cho một người bệnh (sinh ngay lúc xử lý, không lưu trước).
 * Tránh trùng bộ (tên, ngày sinh, giới tính) trong cùng lượt; giữa các lượt, không gian
 * ~12 tỷ tổ hợp khiến trùng lặp gần như không xảy ra nên không cần quét lịch sử trong database.
 * Mã BH luôn được kiểm tra trùng tuyệt đối qua bảng used_insurance_codes.
 */
export function generatePatient({ patientType, maBhPrefix, takenIdentities = new Set() }) {
  for (let attempt = 0; attempt < 100; attempt++) {
    const gioiTinh = crypto.randomInt(2) === 0 ? GENDER.MALE : GENDER.FEMALE;
    const lotPool = TEN_LOT.filter((t) => (gioiTinh === GENDER.MALE ? t !== 'Thị' : t !== 'Văn'));
    const tenNb = `${pick(HO)} ${pick(lotPool)} ${pick(TEN_CHINH)}`;

    const birth = new Date(MIN_BIRTH + crypto.randomInt(Math.floor((MAX_BIRTH - MIN_BIRTH) / 86400000) + 1) * 86400000);
    const y = birth.getFullYear();
    const m = pad(birth.getMonth() + 1);
    const d = pad(birth.getDate());
    const identityKey = `${tenNb}|${y}-${m}-${d}|${gioiTinh}`;
    if (takenIdentities.has(identityKey)) continue;
    takenIdentities.add(identityKey);

    const tuoi = exactAge(birth);
    return {
      tenNb,
      gioiTinh,
      ngaySinhIso: `${y}-${m}-${d}`,
      /** Định dạng của API lấy số kiosk. */
      ngaySinhKiosk: `${y}-${m}-${d} 00:00:00`,
      /** Định dạng của API tiếp đón ("DD/MM/YYYY 00:00:00"). */
      ngaySinhTiepDon: `${d}/${m}/${y} 00:00:00`,
      tuoi,
      uuTien: tuoi > 75,
      maBh: patientType === 'BHYT' ? reserveInsuranceCode(maBhPrefix) : null,
    };
  }
  throw new Error('Không sinh được dữ liệu người bệnh không trùng lặp.');
}

/** Hạn thẻ BHYT: từ ngày đầu tháng hiện tại, hiệu lực 1 năm. */
export function insuranceCardDates(today = new Date()) {
  const y = today.getFullYear();
  const m = pad(today.getMonth() + 1);
  return {
    tuNgay: `${y}-${m}-01`,
    tuNgayApDung: `${y}-${m}-01 00:00:00`,
    denNgay: `${y + 1}-${m}-01`,
    denNgayApDung: `${y + 1}-${m}-01`,
  };
}

export function formatDateTime(date = new Date()) {
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}
