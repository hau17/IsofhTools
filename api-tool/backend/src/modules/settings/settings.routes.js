import { Router } from 'express';
import { requireAdmin } from '../../middlewares/requireAdmin.js';
import { runQueue } from '../test-patients/run.queue.js';
import { describeTestPatientSettings, updateTestPatientSettings } from './settings.service.js';

export const settingsRouter = Router();

settingsRouter.use(requireAdmin);

settingsRouter.get('/test-patients', (req, res) => {
  res.json({ data: { settings: describeTestPatientSettings(), queue: runQueue.stats() } });
});

settingsRouter.put('/test-patients', (req, res) => {
  const settings = updateTestPatientSettings(req.body);
  // Giới hạn concurrency mới có hiệu lực ngay: cho phép lượt đang chờ bắt đầu nếu còn chỗ.
  runQueue.pump();
  res.json({ data: { settings, queue: runQueue.stats() } });
});
