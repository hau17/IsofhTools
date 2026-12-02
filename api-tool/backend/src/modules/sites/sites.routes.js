import { Router } from 'express';
import { requireAdmin } from '../../middlewares/requireAdmin.js';
import { parseId } from '../../utils/validators.js';
import { getTestPatientSiteConfig, updateTestPatientSiteConfig } from '../test-patients/site-permission.service.js';
import { sitesService } from './sites.service.js';

/** API quản trị site — toàn bộ yêu cầu quyền Admin. */
export const sitesRouter = Router();

sitesRouter.use(requireAdmin);

sitesRouter.get('/', (req, res) => res.json({ data: sitesService.listForAdmin() }));

sitesRouter.get('/:id', (req, res) => res.json({ data: sitesService.getForAdmin(parseId(req.params.id)) }));

sitesRouter.post('/', (req, res) => res.status(201).json({ data: sitesService.create(req.body) }));

sitesRouter.put('/:id', (req, res) => res.json({ data: sitesService.update(parseId(req.params.id), req.body) }));

sitesRouter.patch('/:id/lock', (req, res) => res.json({ data: sitesService.setLocked(parseId(req.params.id), true) }));

sitesRouter.patch('/:id/unlock', (req, res) => res.json({ data: sitesService.setLocked(parseId(req.params.id), false) }));

sitesRouter.patch('/:id/activate', (req, res) => res.json({ data: sitesService.setActive(parseId(req.params.id), true) }));

sitesRouter.patch('/:id/deactivate', (req, res) =>
  res.json({ data: sitesService.setActive(parseId(req.params.id), false) }),
);

sitesRouter.patch('/:id/default', (req, res) => res.json({ data: sitesService.setDefault(parseId(req.params.id)) }));

sitesRouter.delete('/:id', (req, res) => {
  sitesService.delete(parseId(req.params.id));
  res.status(204).end();
});

sitesRouter.get('/:id/test-patient-config', (req, res) => {
  res.json({ data: getTestPatientSiteConfig(parseId(req.params.id)) });
});

sitesRouter.put('/:id/test-patient-config', (req, res) => {
  res.json({ data: updateTestPatientSiteConfig(parseId(req.params.id), req.body, { adminId: req.session.admin.id }) });
});

sitesRouter.post('/:id/test-connection', async (req, res) => {
  res.json({ data: await sitesService.testConnection(parseId(req.params.id)) });
});

sitesRouter.post('/:id/test-login', async (req, res) => {
  res.json({ data: await sitesService.testLogin(parseId(req.params.id)) });
});
