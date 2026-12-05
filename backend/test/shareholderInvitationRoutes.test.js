const express = require('express');
const request = require('supertest');

jest.mock('../middleware/auth', () => ({ protect: (req, res, next) => { req.user = { _id: 'employer-1', company: 'company-1', role: 'employer' }; next(); }, authorize: () => (req, res, next) => next() }));
jest.mock('../middleware/ratelimiter', () => ({ writeLimiter: (req, res, next) => next() }));
jest.mock('../models/ShareholderInvitation', () => ({ findOne: jest.fn(), find: jest.fn(), create: jest.fn(), findOneAndUpdate: jest.fn() }));
jest.mock('../models/company', () => ({ findById: jest.fn() }));
jest.mock('../utils/emailService', () => ({ send: jest.fn() }));
jest.mock('../utils/auditHelper', () => ({ log: jest.fn() }));
jest.mock('@simplewebauthn/server', () => ({ generateRegistrationOptions: jest.fn(), verifyRegistrationResponse: jest.fn() }));

const Invitation = require('../models/ShareholderInvitation');
const Company = require('../models/company');
const webauthn = require('@simplewebauthn/server');

describe('shareholder invitation signing', () => {
    let app, invitation, company, oldOrigin;
    beforeAll(() => { app = express(); app.use(express.json()); app.use('/api/shareholder-invitations', require('../routes/shared/shareholderInvitations')); });
    beforeEach(() => {
        jest.clearAllMocks(); oldOrigin = process.env.WEBAUTHN_ORIGIN; process.env.WEBAUTHN_ORIGIN = 'https://stockguardpro.example';
        invitation = { _id: 'invite-1', company: 'company-1', email: 'owner@example.test', status: 'pending', expiresAt: new Date(Date.now() + 60000), proposed: { shares: 10, ownershipPercent: 20, votingPercent: 20 }, save: jest.fn().mockResolvedValue() };
        company = { _id: 'company-1', name: 'Example Co', governance: { shareholders: [], updatedAt: null }, save: jest.fn().mockResolvedValue() };
        Invitation.findOne.mockReturnValue({ select: jest.fn().mockResolvedValue(invitation) });
        Company.findById.mockImplementation(() => ({ select: jest.fn().mockResolvedValue({ name: 'Example Co' }) }));
        webauthn.generateRegistrationOptions.mockResolvedValue({ challenge: 'challenge-1', user: { id: 'invite-1' } });
        webauthn.verifyRegistrationResponse.mockResolvedValue({ verified: true, registrationInfo: { userVerified: true, credential: { id: 'credential-1' }, credentialDeviceType: 'singleDevice' } });
    });
    afterEach(() => { if (oldOrigin === undefined) delete process.env.WEBAUTHN_ORIGIN; else process.env.WEBAUTHN_ORIGIN = oldOrigin; });

    test('the authenticated signing challenge binds the details and refuses changed personal data', async () => {
        const personalInfo = { name: 'Owner A', phone: '+1234567', address: '1 Main Street', identificationReference: '' };
        const options = await request(app).post('/api/shareholder-invitations/public/options').send({ token: 't'.repeat(40), personalInfo });
        expect(options.status).toBe(200);
        expect(invitation.personalInfoHash).toBeTruthy();
        expect(webauthn.generateRegistrationOptions).toHaveBeenCalledWith(expect.objectContaining({ authenticatorSelection: expect.objectContaining({ userVerification: 'required' }) }));

        const response = await request(app).post('/api/shareholder-invitations/public/complete').send({ token: 't'.repeat(40), personalInfo: { ...personalInfo, name: 'Changed name' }, credential: {} });
        expect(response.status).toBe(400);
        expect(webauthn.verifyRegistrationResponse).not.toHaveBeenCalled();
    });

    test('verified passkey completion records company-scoped ownership and user-verification evidence', async () => {
        const personalInfo = { name: 'Owner A', phone: '+1234567', address: '1 Main Street', identificationReference: '' };
        await request(app).post('/api/shareholder-invitations/public/options').send({ token: 't'.repeat(40), personalInfo });
        Company.findById.mockImplementationOnce(() => Promise.resolve(company));

        const response = await request(app).post('/api/shareholder-invitations/public/complete').send({ token: 't'.repeat(40), personalInfo, credential: { id: 'credential-1' } });

        expect(response.status).toBe(200);
        expect(company.governance.shareholders[0]).toMatchObject({ email: 'owner@example.test', name: 'Owner A', phone: '+1234567', ownershipPercent: 20, signatureCredentialId: 'credential-1', signatureUserVerified: true });
        expect(invitation.status).toBe('completed');
        expect(company.save).toHaveBeenCalled();
    });
});
