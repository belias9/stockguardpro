const archiveService = require('../services/archiveService');

describe('archive retention policy validation', () => {
    const req = { user: { _id: 'employer-id' }, company: 'company-id' };

    test('rejects unsupported schedules', async () => {
        await expect(archiveService.updatePolicy(req, { schedule: '* * * * *' }))
            .rejects.toMatchObject({ status: 400 });
    });

    test('rejects invalid or excessive retention periods', async () => {
        await expect(archiveService.updatePolicy(req, { activeOperationalDays: 0 }))
            .rejects.toMatchObject({ status: 400 });
        await expect(archiveService.updatePolicy(req, { backupRetentionDays: 36501 }))
            .rejects.toMatchObject({ status: 400 });
    });

    test('rejects unknown record categories', async () => {
        await expect(archiveService.updatePolicy(req, { categoryDays: { companies: 90 } }))
            .rejects.toMatchObject({ status: 400 });
    });
});
