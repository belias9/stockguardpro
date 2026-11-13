const express = require('express');
const router = express.Router();
const { protect, authorize } = require('../../middleware/auth');
const archiveService = require('../../services/archiveService');

router.use(protect, authorize('employer'));
router.get('/policy', async (req, res, next) => { try { res.json({ success: true, policy: await archiveService.getPolicy(req.user.company, req.user._id) }); } catch (e) { next(e); } });
router.put('/policy', async (req, res, next) => { try { res.json({ success: true, policy: await archiveService.updatePolicy(req, req.body) }); } catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); } });
router.get('/status', async (req, res, next) => { try { res.json({ success: true, ...(await archiveService.getArchiveStatus(req.user.company)) }); } catch (e) { next(e); } });
router.get('/', async (req, res, next) => { try { res.json({ success: true, ...(await archiveService.searchArchives(req)) }); } catch (e) { next(e); } });
router.get('/:id', async (req, res, next) => { try { res.json({ success: true, record: await archiveService.retrieveArchive(req, req.params.id) }); } catch (e) { if (e.status) return res.status(e.status).json({ success: false, error: e.message }); next(e); } });

module.exports = router;
