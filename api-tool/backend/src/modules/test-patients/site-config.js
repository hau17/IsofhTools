import { AppError } from '../../utils/AppError.js';
import { normalizeConfigPath } from '../../utils/urlSafety.js';

/**
 * Cấu hình tạo người bệnh test theo site. Giá trị mặc định lấy đúng từ thư mục
 * "tao nguoi benh ngoai tru" trong Postman Collection "5. SAKURA".
 */
export const DEFAULT_TEST_PATIENT_CONFIG = Object.freeze({
  enableKiosk: false,
  paths: {
    kiosk: '/api/his/v1/nb-lay-so-tiep-don',
    reception: '/api/his/v1/nb-dot-dieu-tri',
    order: '/api/his/v1/nb-dv-kham',
    deposit: '/api/his/v1/nb-tam-ung',
  },
  kiosk: { ngheNghiepId: 2002, khuVucId: 103, doiTuong: 1, loaiGiayTo: 1 },
  common: {
    khoaId: 6,
    quocTichId: 2,
    danTocId: 1,
    ngheNghiepId: 2002,
    quocGiaId: 2,
    tinhThanhPhoId: 122,
    maTinhThanhPho: '48',
    xaPhuongId: 12747,
    diaChi: 'Xã Bến Hiên, Thành phố Đà Nẵng',
  },
  bhyt: { quayTiepDonId: 1, mucHuong: 80, noiDangKyId: 9510, noiGioiThieuId: 9510, maBhPrefix: 'DN4' },
  dv: { quayTiepDonId: 4, maDoiTuongKcbId: 53 },
  order: { phongThucHienId: 113, dichVuId: 120, bacSiChiDinhId: 2952, loaiHinhThanhToanId: 1 },
  deposit: { phuongThucTtId: 1, lyDoTamUngId: 2, nhaTamUngId: 1, quayId: 1, caLamViecId: 1 },
});

/** Mô tả trường để kiểm tra dữ liệu và hiển thị form trên giao diện. */
export const CONFIG_SCHEMA = {
  kiosk: { ngheNghiepId: 'id', khuVucId: 'id', doiTuong: 'int', loaiGiayTo: 'int' },
  common: {
    khoaId: 'id',
    quocTichId: 'id',
    danTocId: 'id',
    ngheNghiepId: 'id',
    quocGiaId: 'id',
    tinhThanhPhoId: 'id',
    maTinhThanhPho: 'string',
    xaPhuongId: 'id',
    diaChi: 'string',
  },
  bhyt: { quayTiepDonId: 'id', mucHuong: 'percent', noiDangKyId: 'id', noiGioiThieuId: 'id', maBhPrefix: 'prefix' },
  dv: { quayTiepDonId: 'id', maDoiTuongKcbId: 'id' },
  order: { phongThucHienId: 'id', dichVuId: 'id', bacSiChiDinhId: 'id', loaiHinhThanhToanId: 'id' },
  deposit: { phuongThucTtId: 'id', lyDoTamUngId: 'id', nhaTamUngId: 'id', quayId: 'id', caLamViecId: 'id' },
};

function clone(obj) {
  return JSON.parse(JSON.stringify(obj));
}

/** Đọc cấu hình đã lưu, bổ sung giá trị mặc định cho các trường còn thiếu. */
export function readTestPatientConfig(raw) {
  const base = clone(DEFAULT_TEST_PATIENT_CONFIG);
  if (!raw) return base;
  let saved;
  try {
    saved = JSON.parse(raw);
  } catch {
    return base;
  }
  base.enableKiosk = saved.enableKiosk === true;
  for (const group of ['paths', ...Object.keys(CONFIG_SCHEMA)]) {
    if (saved[group] && typeof saved[group] === 'object') {
      for (const key of Object.keys(base[group])) {
        if (saved[group][key] !== undefined) base[group][key] = saved[group][key];
      }
    }
  }
  return base;
}

function validateValue(type, value, label) {
  switch (type) {
    case 'id':
      if (!Number.isSafeInteger(value) || value <= 0) throw AppError.badRequest(`${label} phải là số nguyên dương.`, 'VALIDATION_ERROR');
      return value;
    case 'int':
      if (!Number.isSafeInteger(value) || value < 0) throw AppError.badRequest(`${label} phải là số nguyên >= 0.`, 'VALIDATION_ERROR');
      return value;
    case 'percent':
      if (!Number.isSafeInteger(value) || value < 0 || value > 100) {
        throw AppError.badRequest(`${label} phải từ 0 đến 100.`, 'VALIDATION_ERROR');
      }
      return value;
    case 'prefix':
      if (typeof value !== 'string' || !/^[A-Z]{2}\d$/.test(value)) {
        throw AppError.badRequest(`${label} gồm 2 chữ in hoa + 1 chữ số (vd. DN4).`, 'VALIDATION_ERROR');
      }
      return value;
    case 'string':
      if (typeof value !== 'string' || !value.trim() || value.length > 255) {
        throw AppError.badRequest(`${label} là bắt buộc (tối đa 255 ký tự).`, 'VALIDATION_ERROR');
      }
      return value.trim();
    default:
      throw new Error(`Kiểu không hỗ trợ: ${type}`);
  }
}

/** Kiểm tra & chuẩn hóa cấu hình gửi từ Admin. Trả về chuỗi JSON để lưu. */
export function parseTestPatientConfig(input) {
  if (!input || typeof input !== 'object') throw AppError.badRequest('Cấu hình không hợp lệ.', 'VALIDATION_ERROR');
  const out = clone(DEFAULT_TEST_PATIENT_CONFIG);
  out.enableKiosk = input.enableKiosk === true;
  for (const key of Object.keys(out.paths)) {
    if (input.paths?.[key] !== undefined) out.paths[key] = normalizeConfigPath(input.paths[key], `Đường dẫn API ${key}`);
  }
  for (const [group, fields] of Object.entries(CONFIG_SCHEMA)) {
    for (const [key, type] of Object.entries(fields)) {
      const value = input[group]?.[key];
      if (value !== undefined) out[group][key] = validateValue(type, value, `${group}.${key}`);
    }
  }
  return out;
}
