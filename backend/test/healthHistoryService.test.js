jest.mock('../models/HealthSnapshot', () => ({ find: jest.fn() }));

const HealthSnapshot = require('../models/HealthSnapshot');
const { history } = require('../services/healthHistoryService');

describe('health history', () => {
    beforeEach(() => jest.clearAllMocks());

    test('bounds requested period and sample count and returns trend summaries', async () => {
        const rows = [
            { status: 'DEGRADED', databaseLatencyMs: 30, aiQueue: { pending: 4 }, oldestPendingAnalysisAgeSeconds: 120 },
            { status: 'OK', databaseLatencyMs: 10, aiQueue: { pending: 1 }, oldestPendingAnalysisAgeSeconds: 30 }
        ];
        const query = { select: jest.fn(), sort: jest.fn(), limit: jest.fn(), lean: jest.fn().mockResolvedValue(rows) };
        query.select.mockReturnValue(query); query.sort.mockReturnValue(query); query.limit.mockReturnValue(query);
        HealthSnapshot.find.mockReturnValue(query);

        const result = await history({ limit: '999', days: '365' });
        expect(query.limit).toHaveBeenCalledWith(288);
        expect(HealthSnapshot.find.mock.calls[0][0].createdAt.$gte).toBeInstanceOf(Date);
        expect(result).toMatchObject({ samples: 2, period: { days: 90 }, summary: { degradedSamples: 1, averageDatabaseLatencyMs: 20, maximumDatabaseLatencyMs: 30, maximumPendingQueue: 4, maximumOldestPendingAnalysisAgeSeconds: 120 } });
        expect(query.select).toHaveBeenCalledWith(expect.stringContaining('telemetryErrors'));
    });
});
