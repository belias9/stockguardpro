const express = require('express');
const request = require('supertest');
const healthRoute = require('../routes/health');

describe('health history access control', () => {
    test('requires a platform session before returning historical process metrics', async () => {
        const app = express();
        app.use('/api/health', healthRoute);
        const response = await request(app).get('/api/health/history');
        expect(response.status).toBe(401);
        expect(response.body.error).toBe('Platform authentication required');
    });
});
