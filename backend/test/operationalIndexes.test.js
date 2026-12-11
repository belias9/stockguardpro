const HealthSnapshot = require('../models/HealthSnapshot');
const AIReportDelivery = require('../models/AIReportDelivery');
const EmployeeSchedule = require('../models/EmployeeSchedule');
const WorkforceTask = require('../models/WorkforceTask');
const AIActivity = require('../models/AIActivity');

describe('operational telemetry indexes', () => {
    test('retains health snapshots only for the supported 90-day history window', () => {
        const ttlIndex = HealthSnapshot.schema.indexes().find(([, options]) => options.expireAfterSeconds);
        expect(ttlIndex).toBeDefined();
        expect(ttlIndex[0]).toEqual({ createdAt: 1 });
        expect(ttlIndex[1].expireAfterSeconds).toBe(90 * 24 * 60 * 60);
    });

    test('supports tenant history and oldest queued delivery selection', () => {
        const indexes = AIReportDelivery.schema.indexes().map(([keys]) => keys);
        expect(indexes).toContainEqual({ company: 1, branch: 1, createdAt: -1 });
        expect(indexes).toContainEqual({ status: 1, channel: 1, createdAt: 1 });
    });

    test('indexes schedule validity, task completion and scheduled report deduplication', () => {
        expect(EmployeeSchedule.schema.indexes().map(([keys]) => keys)).toContainEqual({ company: 1, branch: 1, isActive: 1, activeFrom: 1, activeUntil: 1 });
        expect(WorkforceTask.schema.indexes().map(([keys]) => keys)).toContainEqual({ company: 1, branch: 1, status: 1, completedAt: 1 });
        expect(AIActivity.schema.indexes().map(([keys]) => keys)).toContainEqual({ company: 1, action: 1, 'metadata.periodKey': 1 });
    });
});
