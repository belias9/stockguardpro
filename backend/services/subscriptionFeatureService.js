const Subscription = require('../models/Subscription');
const Company = require('../models/company');
const Branch = require('../models/Branch');
const User = require('../models/User');
const Warehouse = require('../models/Warehouse');

const PLAN_FEATURE_KEYS = ['ai', 'ai_general_manager', 'whatsapp', 'sync', 'inventoryMode', 'customerWhatsApp', 'multiCurrency', 'local_server'];

async function syncPlanFeaturesToCompanies(planId, features, aiServices) {
    const subscriptions = await Subscription.find({ plan: planId }).select('company').lean();
    const enabled = new Set((features || []).map(value => String(value)));
    const featureState = Object.fromEntries(PLAN_FEATURE_KEYS.map(key => [key, enabled.has(key)]));
    const update = { features: featureState };
    if (aiServices !== undefined) update.aiServices = enabled.has('ai_general_manager') && Array.isArray(aiServices) ? aiServices : [];
    await Promise.all(subscriptions.map(subscription => Company.updateOne({ _id: subscription.company }, { $set: update })));
    return featureState;
}

async function getCompanyPlan(companyId) {
    const subscription = await Subscription.findOne({ company: companyId }).populate('plan', 'name key limits features').lean();
    if (!subscription || !subscription.plan) throw Object.assign(new Error('No subscription plan is assigned to this company'), { status: 402, code: 'SUBSCRIPTION_REQUIRED' });
    if (['expired', 'suspended', 'cancelled'].includes(subscription.status) || (subscription.expiresAt && new Date(subscription.expiresAt) < new Date() && !['trial', 'grace_period'].includes(subscription.status))) throw Object.assign(new Error('The company subscription does not allow this operation'), { status: 402, code: 'SUBSCRIPTION_INACTIVE' });
    return subscription;
}

async function assertPlanLimit(companyId, key, additional = 1) {
    const subscription = await getCompanyPlan(companyId);
    const limit = Number(subscription.plan.limits?.get ? subscription.plan.limits.get(key) : subscription.plan.limits?.[key]);
    if (!Number.isFinite(limit) || limit < 0) return subscription;
    const models = { branches: Branch, employees: User, warehouses: Warehouse };
    const Model = models[key];
    if (!Model) return subscription;
    const query = { company: companyId, isActive: true };
    if (key === 'employees') query.role = 'employee';
    const count = await Model.countDocuments(query);
    if (count + Number(additional || 0) > limit) throw Object.assign(new Error(`Your ${subscription.plan.name} plan allows ${limit} ${key}; current count is ${count}`), { status: 403, code: 'PLAN_LIMIT_REACHED', limit, current: count, key });
    return subscription;
}

module.exports = { PLAN_FEATURE_KEYS, syncPlanFeaturesToCompanies, getCompanyPlan, assertPlanLimit };
