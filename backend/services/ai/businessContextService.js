const Company = require('../../models/company');
const Branch = require('../../models/Branch');
const Warehouse = require('../../models/Warehouse');
const Store = require('../../models/Store');
const User = require('../../models/User');
const Inventory = require('../../models/Inventory');
const Receipt = require('../../models/Receipt');
const PreRecord = require('../../models/PreRecord');
const AIMemory = require('../../models/AIMemory');
const { scopeFor } = require('../businessIntelligenceService');

const idOf = value => value == null ? null : String(value);
const NET_RECEIPT_SALES = { $max: [0, { $subtract: [{ $subtract: [{ $ifNull: ['$subtotal', '$totalAmount'] }, { $ifNull: ['$totalDiscount', 0] }] }, { $ifNull: ['$totalTax', 0] }] }] };
const RECEIPT_GROSS_PROFIT = { $subtract: [NET_RECEIPT_SALES, { $ifNull: ['$totalCost', 0] }] };

async function getBusinessContext(req, { days = 30 } = {}) {
    const parsedDays = Number.parseInt(days, 10);
    const periodDays = Number.isFinite(parsedDays) ? Math.max(1, Math.min(parsedDays, 365)) : 30;
    const end = new Date();
    const start = new Date(end.getTime() - periodDays * 86400000);
    const scope = scopeFor(req);
    const companyId = req.user.company;
    const branchFilter = scope.branch ? { branch: scope.branch } : {};
    const [company, branches, warehouses, stores, activeEmployees, staff, categories, locations, sales, purchases, memory] = await Promise.all([
        Company.findById(companyId).select('name settings.currency settings.timezone').lean(),
        Branch.find({ company: companyId, isActive: true, ...(scope.branch ? { _id: scope.branch } : {}) }).select('_id name code type').sort({ name: 1 }).limit(200).lean(),
        Warehouse.find({ company: companyId, isActive: true, ...branchFilter }).select('_id name code branch').sort({ name: 1 }).limit(500).lean(),
        Store.find({ company: companyId, isActive: true, ...branchFilter }).select('_id name code branch').sort({ name: 1 }).limit(500).lean(),
        User.countDocuments({ company: companyId, role: 'employee', isActive: true, accountClosed: { $ne: true }, ...branchFilter }),
        User.aggregate([
            { $match: { company: companyId, role: 'employee', isActive: true, accountClosed: { $ne: true }, ...branchFilter } },
            { $unwind: { path: '$activeRoles', preserveNullAndEmptyArrays: true } },
            { $group: { _id: '$activeRoles', employees: { $sum: 1 } } },
            { $sort: { employees: -1 } }, { $limit: 30 }
        ]),
        Inventory.aggregate([
            { $match: { ...scope, isActive: true } },
            { $group: { _id: '$category', itemRecords: { $sum: 1 }, units: { $sum: '$quantity' }, lowStock: { $sum: { $cond: [{ $lte: ['$quantity', '$reorderPoint'] }, 1, 0] } }, outOfStock: { $sum: { $cond: [{ $lte: ['$quantity', 0] }, 1, 0] } } } },
            { $sort: { itemRecords: -1 } }, { $limit: 100 }
        ]),
        Inventory.aggregate([
            { $match: { ...scope, isActive: true } },
            { $group: { _id: { branch: '$branch', locationType: '$locationType', warehouse: '$warehouse', store: '$store' }, itemRecords: { $sum: 1 }, units: { $sum: '$quantity' }, lowStock: { $sum: { $cond: [{ $lte: ['$quantity', '$reorderPoint'] }, 1, 0] } } } },
            { $sort: { units: -1 } }, { $limit: 500 }
        ]),
        Receipt.aggregate([
            { $match: { ...scope, status: 'finalized', paymentStatus: 'confirmed', createdAt: { $gte: start, $lt: end } } },
            { $group: { _id: '$branch', receipts: { $sum: 1 }, revenue: { $sum: NET_RECEIPT_SALES }, grossProfit: { $sum: RECEIPT_GROSS_PROFIT } } },
            { $sort: { revenue: -1 } }, { $limit: 200 }
        ]),
        PreRecord.aggregate([
            { $match: { ...scope, status: 'confirmed', purchaseDate: { $gte: start, $lt: end } } },
            { $group: { _id: '$branch', confirmedPurchases: { $sum: 1 }, spend: { $sum: '$totalCost' } } },
            { $sort: { spend: -1 } }, { $limit: 200 }
        ]),
        AIMemory.find({ company: companyId }).select('key value category updatedAt').sort({ updatedAt: -1 }).limit(100).lean()
    ]);

    const branchNames = new Map(branches.map(branch => [idOf(branch._id), branch.name]));
    const warehouseNames = new Map(warehouses.map(warehouse => [idOf(warehouse._id), warehouse.name]));
    const storeNames = new Map(stores.map(store => [idOf(store._id), store.name]));
    const branchStructure = branches.map(branch => ({
        id: branch._id,
        name: branch.name,
        code: branch.code,
        type: branch.type,
        warehouses: warehouses.filter(warehouse => idOf(warehouse.branch) === idOf(branch._id)).length,
        stores: stores.filter(store => idOf(store.branch) === idOf(branch._id)).length
    }));

    return {
        generatedAt: new Date(),
        scope: { company: companyId, branch: scope.branch || null },
        period: { start, end, days: periodDays },
        company: company ? { name: company.name, currency: company.settings?.currency || 'XAF', timezone: company.settings?.timezone || 'Africa/Douala' } : null,
        structure: {
            branches: branchStructure,
            warehouseCount: warehouses.length,
            storeCount: stores.length,
            activeEmployees,
            employeesByResponsibility: staff.filter(row => row._id).map(row => ({ responsibility: row._id, employees: row.employees }))
        },
        catalog: {
            activeItemRecords: categories.reduce((sum, row) => sum + row.itemRecords, 0),
            categories: categories.map(row => ({ category: row._id || 'Uncategorised', itemRecords: row.itemRecords, units: row.units, lowStock: row.lowStock, outOfStock: row.outOfStock }))
        },
        stockByLocation: locations.map(row => ({
            branch: branchNames.get(idOf(row._id.branch)) || 'Unknown branch',
            locationType: row._id.locationType,
            location: row._id.locationType === 'store' ? (storeNames.get(idOf(row._id.store)) || 'Unknown store') : (warehouseNames.get(idOf(row._id.warehouse)) || 'Unknown warehouse'),
            itemRecords: row.itemRecords,
            units: row.units,
            lowStock: row.lowStock
        })),
        branchPerformance: sales.map(row => ({ branch: branchNames.get(idOf(row._id)) || 'Unknown branch', receipts: row.receipts, revenue: row.revenue, grossProfit: row.grossProfit })),
        confirmedPurchasesByBranch: purchases.map(row => ({ branch: branchNames.get(idOf(row._id)) || 'Unknown branch', count: row.confirmedPurchases, spend: row.spend })),
        managementContext: memory.map(item => ({ key: item.key, value: item.value, category: item.category, updatedAt: item.updatedAt })),
        dataRelationships: [
            'A company contains branches; active warehouses and stores belong to a branch.',
            'Inventory is recorded per branch and physical warehouse or store. The same item may therefore have multiple location records.',
            'Finalized, confirmed receipts are sales records linked to a branch and may identify the source warehouse or store on each item.',
            'Purchase pre-records identify a destination branch and warehouse; only confirmed records are treated here as received purchases.'
        ],
        limitations: [
            'Employee names and customer contact details are excluded from this structural context.',
            'Responsibility counts use active employee roles recorded in the user profile; they are not a measure of performance.',
            'Branch comparisons only include branches visible in the current company or selected-branch scope and records within the stated period.'
        ]
    };
}

module.exports = { getBusinessContext };
