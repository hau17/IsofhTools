import { Router } from 'express';
import { isSiteUsable, sitesRepository } from '../sites/sites.repository.js';
import { getVpnStatus } from './vpn.service.js';

export const vpnRouter = Router();

/** GET /api/system/vpn-status?siteId=1&force=1 — cho phép Guest. */
vpnRouter.get('/vpn-status', async (req, res) => {
  const siteId = Number(req.query.siteId);
  const site = Number.isSafeInteger(siteId) && siteId > 0 ? sitesRepository.findById(siteId) : null;
  const status = await getVpnStatus({ site: isSiteUsable(site) ? site : null, force: req.query.force === '1' });
  res.set('Cache-Control', 'no-store');
  res.json({ data: status });
});
