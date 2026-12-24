const syncService = require('../services/syncService');
const SyncChange = require('../models/SyncChange');
const SyncQueue = require('../models/SyncQueue');
const SyncState = require('../models/SyncState');

describe('offline-first synchronization architecture', () => {
    test('signatures are deterministic for durable replay payloads', () => {
        const payload = { operationId: 'op-1', entityId: 'entity-1', timestamp: '2026-12-24T00:00:00.000Z' };
        expect(syncService.signPayload(payload, 'x'.repeat(32))).toBe(syncService.signPayload(payload, 'x'.repeat(32)));
        expect(() => syncService.signPayload(payload, 'short')).toThrow('at least 32 characters');
    });

    test('change feed has tenant, cursor, and operation identity indexes', () => {
        const indexNames = SyncChange.schema.indexes().map(([fields]) => Object.keys(fields).join(','));
        expect(indexNames).toEqual(expect.arrayContaining(['operationId', 'company,sequence']));
        expect(SyncChange.schema.path('operationId').options.unique).toBe(true);
        expect(SyncChange.schema.path('sequence')).toBeTruthy();
    });

    test('local outbox retains direction and operation identity', () => {
        expect(SyncQueue.schema.path('localId').options.unique).toBe(true);
        expect(SyncQueue.schema.path('direction').enumValues).toEqual(expect.arrayContaining(['outbound', 'inbound']));
        expect(SyncQueue.schema.path('operationId')).toBeTruthy();
    });

    test('pull cursor is durable per company and node', () => {
        const indexes = SyncState.schema.indexes().map(([fields]) => Object.keys(fields).join(','));
        expect(indexes).toContain('company,nodeId');
        expect(SyncState.schema.path('cloudCursor')).toBeTruthy();
    });
});
