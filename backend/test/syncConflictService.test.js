jest.mock('../models/SyncQueue', () => ({ findOneAndUpdate: jest.fn(), countDocuments: jest.fn().mockResolvedValue(0) }));

const SyncQueue = require('../models/SyncQueue');
const syncService = require('../services/syncService');

describe('sync conflict review scoping', () => {
    beforeEach(() => jest.clearAllMocks());

    test('resolves only a conflict in the authenticated company and selected branch', async () => {
        const item = { _id: 'conflict-1', status: 'resolved' };
        SyncQueue.findOneAndUpdate.mockResolvedValue(item);
        await expect(syncService.resolveConflict('conflict-1', { _id: 'manager-1', company: 'company-1', branch: 'branch-1' }, 'keep_server', 'Reviewed current server record')).resolves.toBe(item);
        expect(SyncQueue.findOneAndUpdate).toHaveBeenCalledWith(
            { _id: 'conflict-1', company: 'company-1', branch: 'branch-1', status: 'conflict' },
            expect.objectContaining({ $set: expect.objectContaining({ status: 'resolved', resolvedBy: 'manager-1' }) }),
            { new: true }
        );
    });

    test('rejects unsupported resolutions before changing a queue item', async () => {
        await expect(syncService.resolveConflict('conflict-1', { _id: 'manager-1', company: 'company-1', branch: 'branch-1' }, 'overwrite')).rejects.toThrow('Unsupported sync conflict resolution');
        expect(SyncQueue.findOneAndUpdate).not.toHaveBeenCalled();
    });

    test('queue metrics stay within the authenticated company and selected branch', async () => {
        await syncService.getQueueStats({ company: 'company-1', branch: 'branch-1' });
        expect(SyncQueue.countDocuments).toHaveBeenCalledTimes(5);
        expect(SyncQueue.countDocuments).toHaveBeenCalledWith({ company: 'company-1', branch: 'branch-1', status: 'conflict' });
    });
});
