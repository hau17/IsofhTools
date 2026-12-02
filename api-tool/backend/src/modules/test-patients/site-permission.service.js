import { getDb, nowIso } from '../../database/index.js';
import { AppError } from '../../utils/AppError.js';
import { sitesRepository } from '../sites/sites.repository.js';
import { assessTestPatientEligibility } from './environment.js';
import { CONFIG_SCHEMA, parseTestPatientConfig, readTestPatientConfig } from './site-config.js';

function getSiteOrThrow(id) {
  const site = sitesRepository.findById(id);
  if (!site) throw AppError.notFound('Không tìm thấy site.');
  return site;
}

function view(site) {
  return {
    siteId: site.id,
    siteName: site.name,
    baseUrl: site.base_url,
    environment: site.environment,
    allowTestPatients: !!site.allow_test_patients,
    envConfirmedAt: site.env_confirmed_at,
    config: readTestPatientConfig(site.test_patient_config),
    schema: CONFIG_SCHEMA,
    /** Điều kiện để cấp quyền (không xét trạng thái quyền hiện tại). */
    grantCheck: assessTestPatientEligibility(site, { requirePermission: false }),
    /** Điều kiện để chạy thực tế (gồm quyền, xác minh, khóa/tắt). */
    runCheck: assessTestPatientEligibility(site),
  };
}

export function getTestPatientSiteConfig(siteId) {
  return view(getSiteOrThrow(siteId));
}

/**
 * Lưu cấu hình NB test của site và cấp/thu hồi quyền.
 * Cấp quyền chỉ khi: môi trường DEV/TEST/UAT, Base URL không có dấu hiệu PROD,
 * không mâu thuẫn môi trường, và Admin tích xác minh môi trường.
 */
export function updateTestPatientSiteConfig(siteId, body, { adminId }) {
  const site = getSiteOrThrow(siteId);
  const config = parseTestPatientConfig(body?.config ?? {});
  const allow = body?.allowTestPatients === true;
  const confirm = body?.confirmEnvironment === true;

  let confirmedAt = site.env_confirmed_at;
  let confirmedBy = site.env_confirmed_by;
  if (allow) {
    const check = assessTestPatientEligibility(site, { requirePermission: false });
    if (!check.eligible) {
      throw AppError.badRequest(`Không thể cấp quyền tạo NB test: ${check.reasons.join(' ')}`, 'TEST_PATIENT_NOT_ALLOWED', {
        reasons: check.reasons,
      });
    }
    if (confirm) {
      confirmedAt = nowIso();
      confirmedBy = adminId;
    } else if (!confirmedAt) {
      throw AppError.badRequest(
        `Cần xác minh site "${site.name}" thuộc môi trường ${site.environment} (không phải PROD) trước khi cấp quyền.`,
        'ENV_CONFIRMATION_REQUIRED',
      );
    }
  }

  getDb()
    .prepare(
      `UPDATE sites SET test_patient_config = ?, allow_test_patients = ?, env_confirmed_at = ?, env_confirmed_by = ?,
                        updated_at = ? WHERE id = ?`,
    )
    .run(JSON.stringify(config), allow ? 1 : 0, confirmedAt, confirmedBy, nowIso(), siteId);
  return view(getSiteOrThrow(siteId));
}
