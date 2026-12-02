import { Router } from 'express';
import { requireAdmin } from '../../middlewares/requireAdmin.js';
import { optionalString, parseId, requiredString } from '../../utils/validators.js';
import { adminsService } from './admins.service.js';

export const adminsRouter = Router();

adminsRouter.use(requireAdmin);

adminsRouter.get('/', (req, res) => {
  res.json({ data: adminsService.list() });
});

adminsRouter.post('/', async (req, res) => {
  const username = requiredString(req.body, 'username', 'Tên đăng nhập', { max: 50 });
  const displayName = requiredString(req.body, 'displayName', 'Tên hiển thị', { max: 100 });
  const password = req.body?.password;
  const admin = await adminsService.create({ username, displayName, password });
  res.status(201).json({ data: admin });
});

adminsRouter.put('/:id', (req, res) => {
  const id = parseId(req.params.id);
  const username = optionalString(req.body, 'username', 'Tên đăng nhập', { max: 50 });
  const displayName = optionalString(req.body, 'displayName', 'Tên hiển thị', { max: 100 });
  res.json({ data: adminsService.update(id, { username, displayName }) });
});

adminsRouter.patch('/:id/lock', (req, res) => {
  res.json({ data: adminsService.lock(parseId(req.params.id), req.session.admin.id) });
});

adminsRouter.patch('/:id/unlock', (req, res) => {
  res.json({ data: adminsService.unlock(parseId(req.params.id)) });
});

adminsRouter.patch('/:id/password', async (req, res) => {
  const admin = await adminsService.resetPassword(parseId(req.params.id), req.body?.password, {
    actorAdminId: req.session.admin.id,
    actorSessionId: req.session.id,
  });
  res.json({ data: admin });
});

adminsRouter.delete('/:id', (req, res) => {
  adminsService.delete(parseId(req.params.id), req.session.admin.id);
  res.status(204).end();
});
