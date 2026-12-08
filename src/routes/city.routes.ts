import { Router } from 'express';
import * as city from '../controllers/city.controller.js';

const router = Router();
router.get('/', city.list);
router.post('/', city.create);
router.patch('/:id', city.update);
router.delete('/:id', city.remove);
export default router;
