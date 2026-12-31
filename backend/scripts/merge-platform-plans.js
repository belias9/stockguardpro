/* Add offline catalog plans to the cloud catalog without changing existing plans. */
require('dotenv').config();
const mongoose = require('mongoose');
const SubscriptionPlan = require('../models/SubscriptionPlan');

const plans = [
    { key: 'starter', name: 'Starter', supportLevel: 'standard', reportingLevel: 'core', prices: { XAF: { monthly: 5000, annual: 50000 }, XOF: { monthly: 5000, annual: 50000 }, USD: { monthly: 9, annual: 90 } }, limits: { employees: 10, branches: 1, warehouses: 1, storageMb: 500, monthlyReceipts: 500, inventoryImportRows: 100 }, features: ['inventory', 'attendance', 'salary', 'core_reports'] },
    { key: 'growth', name: 'Growth', supportLevel: 'priority', reportingLevel: 'advanced', prices: { XAF: { monthly: 15000, annual: 150000 }, XOF: { monthly: 15000, annual: 150000 }, USD: { monthly: 25, annual: 250 } }, limits: { employees: 50, branches: 5, warehouses: 10, storageMb: 2500, monthlyReceipts: 2500, inventoryImportRows: 250 }, features: ['inventory', 'attendance', 'salary', 'core_reports', 'advanced_reports', 'multi_branch', 'accounting', 'whatsapp'] },
    { key: 'business', name: 'Business', supportLevel: 'priority', reportingLevel: 'advanced', prices: { XAF: { monthly: 35000, annual: 350000 }, XOF: { monthly: 35000, annual: 350000 }, USD: { monthly: 59, annual: 590 } }, limits: { employees: 200, branches: 20, warehouses: 50, storageMb: 10000, monthlyReceipts: 10000, inventoryImportRows: 500 }, features: ['inventory', 'attendance', 'salary', 'advanced_reports', 'multi_branch', 'accounting', 'ai', 'whatsapp', 'inventoryMode'] },
    { key: 'enterprise', name: 'Enterprise', supportLevel: 'dedicated', reportingLevel: 'custom', prices: { XAF: { monthly: 75000, annual: 750000 }, XOF: { monthly: 75000, annual: 750000 }, USD: { monthly: 129, annual: 1290 } }, limits: { employees: 1000, branches: 100, warehouses: 250, storageMb: 50000, monthlyReceipts: 100000, inventoryImportRows: 3000 }, features: ['inventory', 'attendance', 'salary', 'advanced_reports', 'multi_branch', 'accounting', 'ai', 'ai_general_manager', 'whatsapp', 'inventoryMode', 'api', 'priority_support', 'custom_integrations'], aiServices: require('../services/ai/planServiceCatalog').AI_SERVICE_KEYS }
];

(async () => {
    if (!process.env.MONGODB_URI) throw new Error('Set MONGODB_URI for the online database');
    await mongoose.connect(process.env.MONGODB_URI);
    const result = [];
    for (const plan of plans) {
        const existing = await SubscriptionPlan.findOne({ key: plan.key }).select('_id key name').lean();
        if (existing) result.push({ key: plan.key, action: 'preserved', id: String(existing._id), name: existing.name });
        else { const created = await SubscriptionPlan.create(plan); result.push({ key: plan.key, action: 'added', id: String(created._id), name: created.name }); }
    }
    console.table(result);
    await mongoose.disconnect();
})().catch(async error => { console.error(error.message); try { await mongoose.disconnect(); } catch {} process.exitCode = 1; });
