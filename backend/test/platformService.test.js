const mongoose = require('mongoose');
const PlatformPayment = require('../models/PlatformPayment');
const Subscription = require('../models/Subscription');
const PlatformAuditLog = require('../models/PlatformAuditLog');
const PlatformSubscriptionHistory = require('../models/PlatformSubscriptionHistory');
const { reviewPlatformPayment } = require('../services/platformService');

describe('platform subscription payment review', () => {
    const adminId = new mongoose.Types.ObjectId();
    const companyId = new mongoose.Types.ObjectId();
    const subscriptionId = new mongoose.Types.ObjectId();
    const paymentId = new mongoose.Types.ObjectId();

    afterEach(() => jest.restoreAllMocks());

    function makePayment() {
        return {
            _id: paymentId,
            company: companyId,
            subscription: subscriptionId,
            amount: 5000,
            currency: 'XAF',
            status: 'pending'
        };
    }

    function makeSubscription(overrides = {}) {
        return {
            _id: subscriptionId,
            company: companyId,
            status: 'pending_payment',
            currency: 'XAF',
            billingCycle: 'monthly',
            plan: { key: 'starter', prices: { XAF: { monthly: 5000, annual: 50000 } } },
            save: jest.fn().mockResolvedValue(undefined),
            ...overrides
        };
    }

    test('activates the matching company subscription after a pending payment is claimed', async () => {
        const payment = makePayment();
        const reviewed = { ...payment, status: 'verified', verifiedBy: adminId, verifiedAt: new Date() };
        const subscription = makeSubscription();
        jest.spyOn(PlatformPayment, 'findById').mockResolvedValue(payment);
        jest.spyOn(PlatformPayment, 'findOneAndUpdate').mockResolvedValue(reviewed);
        jest.spyOn(Subscription, 'findOne').mockReturnValue({ populate: jest.fn().mockResolvedValue(subscription) });
        jest.spyOn(PlatformAuditLog, 'create').mockResolvedValue({});
        jest.spyOn(PlatformSubscriptionHistory, 'create').mockResolvedValue({});

        const result = await reviewPlatformPayment({ platformAdmin: { _id: adminId, role: 'analytics_super_admin' }, ip: '127.0.0.1' }, paymentId, 'verify');

        expect(PlatformPayment.findOneAndUpdate).toHaveBeenCalledWith(
            { _id: paymentId, status: 'pending' }, expect.any(Object), expect.objectContaining({ new: true })
        );
        expect(subscription.status).toBe('active');
        expect(subscription.accessPolicy).toBe('full');
        expect(subscription.expiresAt.getTime()).toBeGreaterThan(Date.now());
        expect(subscription.save).toHaveBeenCalledTimes(1);
        expect(result.payment.status).toBe('verified');
        expect(PlatformAuditLog.create).toHaveBeenCalledTimes(1);
    });

    test('rejects a payment when its amount differs from the configured plan price', async () => {
        const payment = { ...makePayment(), amount: 1 };
        const subscription = makeSubscription();
        jest.spyOn(PlatformPayment, 'findById').mockResolvedValue(payment);
        jest.spyOn(Subscription, 'findOne').mockReturnValue({ populate: jest.fn().mockResolvedValue(subscription) });
        const claim = jest.spyOn(PlatformPayment, 'findOneAndUpdate');

        await expect(reviewPlatformPayment({ platformAdmin: { _id: adminId } }, paymentId, 'verify'))
            .rejects.toMatchObject({ status: 400 });
        expect(claim).not.toHaveBeenCalled();
        expect(subscription.save).not.toHaveBeenCalled();
    });

    test('does not allow a payment to be reviewed twice', async () => {
        const payment = makePayment();
        jest.spyOn(PlatformPayment, 'findById').mockResolvedValue(payment);
        jest.spyOn(PlatformPayment, 'findOneAndUpdate').mockResolvedValue(null);
        jest.spyOn(Subscription, 'findOne').mockReturnValue({ populate: jest.fn().mockResolvedValue(makeSubscription()) });

        await expect(reviewPlatformPayment({ platformAdmin: { _id: adminId } }, paymentId, 'verify'))
            .rejects.toMatchObject({ status: 409 });
    });
});
