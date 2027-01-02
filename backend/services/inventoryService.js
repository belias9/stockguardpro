/**
 * Inventory Service
 * Per-warehouse stock management.
 */
const Inventory = require('../models/Inventory');
const Warehouse = require('../models/Warehouse');
const Branch = require('../models/Branch');
const auditHelper = require('../utils/auditHelper');
const { nextNamedCode } = require('./sequenceService');
const { isValidImageReference } = require('../utils/imageValidation');

function validateItemImages(images) {
    if (images === undefined) return;
    if (!Array.isArray(images) || images.length > 5 || images.some(image => !isValidImageReference(image))) {
        throw { status: 400, message: 'Item photos must be HTTPS links or JPEG/PNG/WebP images under 5 MB (maximum 5)' };
    }
}

// ============================================================
// Determine viewer role for serialization
// ============================================================
function getViewerRole(user) {
    if (user.role === 'employer') return 'employer';
    if (user.activeRoles?.includes('manager')) return 'manager';
    if (user.activeRoles?.includes('main_stock')) return 'stock_main';
    if (user.activeRoles?.includes('stock')) {
        return user.isMainStock ? 'stock_main' : 'stock_assist';
    }
    if (user.activeRoles?.includes('cashier')) return 'cashier';
    if (user.activeRoles?.includes('sales')) return 'sales';
    if (user.activeRoles?.includes('shop_buyer')) return 'shop_buyer';
    return 'none';
}

// ============================================================
// List inventory (branch-scoped, filter by warehouse)
// ============================================================
async function listInventory(req) {
    const { warehouseId, storeId, category, search, lowStock, page = 1, limit = 50 } = req.query;
    const skip = (parseInt(page) - 1) * parseInt(limit);

    const query = { company: req.user.company, isActive: true };

    // Sales may browse stock across their company for an explicitly requested
    // cross-branch sale. The tenant filter remains mandatory and receipt
    // creation queues manager approval before stock is deducted.
    const canBrowseForSale = req.user.role === 'employer' || req.user.activeRoles?.includes('sales') || req.user.delegatedPermissions?.some(p => p.key === 'receipts.create' && p.enabled);
    const companySaleBrowse = req.query.forSale === 'true' && canBrowseForSale;

    // Branch isolation. A central warehouse stays owned by its primary branch,
    // while explicitly served branches may browse its stock for requests.
    let scopedBranch = req.user.role !== 'employer' ? (companySaleBrowse ? null : req.user.branch) : req.branch;
    if (companySaleBrowse && req.query.branchId) {
        const requested = await Branch.findOne({ _id: req.query.branchId, company: req.user.company, isActive: true }).select('_id').lean();
        if (!requested) throw { status: 400, message: 'Selected sale branch is not active in this company' };
        scopedBranch = requested._id;
    }
    if (scopedBranch) {
        const centralWarehouses = await Warehouse.find({ company: req.user.company, isActive: true, isCentral: true, servedBranches: scopedBranch }).select('_id').lean();
        const centralIds = centralWarehouses.map(warehouse => warehouse._id);
        query.$and = [...(query.$and || []), centralIds.length
            ? { $or: [{ branch: scopedBranch }, { warehouse: { $in: centralIds } }] }
            : { branch: scopedBranch }];
    }

    if (warehouseId && storeId) throw { status: 400, message: 'Choose a warehouse or a store inventory, not both' };
    if (warehouseId) query.warehouse = warehouseId;
    if (storeId) query.store = storeId;
    if (category) query.category = category.toLowerCase();
    if (lowStock === 'true') {
        query.$expr = { $lte: ['$quantity', '$reorderPoint'] };
    }
    if (search) {
        query.$and = [...(query.$and || []), { $or: [
            { name: { $regex: search, $options: 'i' } },
            { itemCode: { $regex: search, $options: 'i' } },
            { barcode: search }
        ] }];
    }

    // Stock Operations is warehouse-scoped. Browse Items intentionally stays
    // branch-scoped, but operational reads must never expose another assigned
    // warehouse to stock personnel.
    const ordinaryStock = req.user.role !== 'employer' && req.user.activeRoles?.includes('stock') && !req.user.isMainStock && !req.user.activeRoles?.includes('main_stock');
    if (req.query.operations === 'true' && ordinaryStock) {
        const assigned = (req.user.assignedWarehouses || []).map(String);
        query.warehouse = { $in: assigned };
    }

    const viewerRole = getViewerRole(req.user);

    const shouldGroup = !warehouseId && !storeId && req.query.forSale !== 'true' && req.query.export !== 'true';
    const itemQuery = Inventory.find(query)
        .populate('warehouse', 'name code branch isCentral servedBranches')
        .populate('store', 'name code')
        .populate('branch', 'name code')
        .sort({ name: 1, itemCode: 1 });
    if (!shouldGroup) itemQuery.skip(skip).limit(parseInt(limit));
    const items = await itemQuery;

    const total = await Inventory.countDocuments(query);

    if (shouldGroup) {
        const grouped = new Map();
        items.forEach(item => {
            const row = item.toPublicJSON(viewerRole);
            const key = String(item.name || item.itemCode).trim().toUpperCase();
            if (!grouped.has(key)) grouped.set(key, { ...row, quantity: 0, locations: [], branchQuantities: {} });
            const group = grouped.get(key);
            group.quantity += Number(row.quantity || 0);
            const branchName = item.branch?.name || 'Branch';
            group.branchQuantities[branchName] = (group.branchQuantities[branchName] || 0) + Number(row.quantity || 0);
            group.locations.push({ _id: row._id, quantity: row.quantity, quantityPerCarton: row.quantityPerCarton, cartons: row.quantityPerCarton ? Number(row.quantity || 0) / Number(row.quantityPerCarton) : null, locationType: row.locationType, warehouse: row.warehouse, store: row.store, branch: row.branch });
        });
        const groupedItems = [...grouped.values()].sort((a, b) => String(a.name).localeCompare(String(b.name)) || String(a.itemCode).localeCompare(String(b.itemCode)));
        return { items: groupedItems, total: groupedItems.length, page: 1, pages: 1, grouped: true };
    }

    return {
        items: items.map(i => i.toPublicJSON(viewerRole)),
        total,
        page: parseInt(page),
        pages: Math.ceil(total / parseInt(limit))
    };
}

// ============================================================
// Get low stock
// ============================================================
async function getLowStock(req) {
    const query = {
        company: req.user.company,
        isActive: true,
        $expr: { $lte: ['$quantity', '$reorderPoint'] }
    };

    const scopedBranch = req.user.role !== 'employer' ? req.user.branch : req.branch;
    if (scopedBranch) {
        const centralWarehouses = await Warehouse.find({ company: req.user.company, isActive: true, isCentral: true, servedBranches: scopedBranch }).select('_id').lean();
        const centralIds = centralWarehouses.map(warehouse => warehouse._id);
        query.$or = centralIds.length ? [{ branch: scopedBranch }, { warehouse: { $in: centralIds } }] : [{ branch: scopedBranch }];
    }

    const viewerRole = getViewerRole(req.user);
    const items = await Inventory.find(query)
        .populate('warehouse', 'name code branch isCentral servedBranches')
        .populate('store', 'name code')
        .sort({ quantity: 1 });

    return { items: items.map(i => i.toPublicJSON(viewerRole)), count: items.length };
}

async function exportInventory(req) {
    return (await listInventory({ ...req, query: { ...req.query, page: 1, limit: 3000, export: 'true' } })).items || [];
}

// ============================================================
// Get single item
// ============================================================
async function getItem(req, id) {
    const item = await Inventory.findOne({ _id: id, company: req.user.company })
        .populate('warehouse', 'name code branch isCentral servedBranches')
        .populate('store', 'name code')
        .populate('branch', 'name code');

    if (!item) throw { status: 404, message: 'Item not found' };

    const centralAccess = item.warehouse?.isCentral && (item.warehouse.servedBranches || []).some(branch => String(branch?._id || branch) === String(req.user.branch));
    if (req.user.role !== 'employer' && String(item.branch?._id || item.branch) !== String(req.user.branch) && !centralAccess) {
        throw { status: 403, message: 'Not authorized for this branch' };
    }

    return item.toPublicJSON(getViewerRole(req.user));
}

async function getTransferDetails(req, id) {
    const item = await Inventory.findOne({ _id: id, company: req.user.company, isActive: true }).select('name itemCode branch warehouse movements quantityPerCarton cartonPrice').lean();
    if (!item) throw { status: 404, message: 'Inventory item not found' };
    let centralAccess = false;
    if (item.warehouse) {
        const warehouse = await Warehouse.findOne({ _id: item.warehouse, company: req.user.company }).select('isCentral servedBranches').lean();
        centralAccess = warehouse?.isCentral && (warehouse.servedBranches || []).some(branch => String(branch) === String(req.user.branch));
    }
    if (req.user.role !== 'employer' && String(item.branch) !== String(req.user.branch) && !centralAccess) throw { status: 403, message: 'Not authorized for this branch' };
    return { item: { name: item.name, itemCode: item.itemCode, quantityPerCarton: item.quantityPerCarton, cartonPrice: item.cartonPrice }, movements: (item.movements || []).filter(m => ['in','out','transfer','return'].includes(m.type)).sort((a,b) => new Date(b.timestamp || b.performedAt || b.createdAt || 0) - new Date(a.timestamp || a.performedAt || a.createdAt || 0)).slice(0, 9) };
}

// ============================================================
// Create item
// ============================================================
async function createItem(req, data) {
    const { warehouseId, storeId, name, description, category, unit, quantity, unitCost, sellingPrice, minStockLevel, reorderPoint, images, barcode, sku, supplier, expiryDate, leadTimeDays, safetyStock } = data;

    if (Boolean(warehouseId) === Boolean(storeId)) throw { status: 400, message: 'Choose exactly one stock location: store or warehouse' };
    validateItemImages(images);

    let warehouse = null;
    let store = null;
    if (warehouseId) {
        warehouse = await Warehouse.findOne({ _id: warehouseId, company: req.user.company, isActive: true });
        if (!warehouse) throw { status: 404, message: 'Warehouse not found or inactive' };
    } else {
        const Store = require('../models/Store');
        store = await Store.findOne({ _id: storeId, company: req.user.company, isActive: true });
        if (!store) throw { status: 404, message: 'Store not found or inactive' };
    }
    const locationBranch = warehouse?.branch || store.branch;

    if (req.user.role !== 'employer' && String(locationBranch) !== String(req.user.branch)) {
        throw { status: 403, message: 'Cannot add items to another branch\'s stock location' };
    }

    // Generate a stable, editable code from the item name when omitted.
    let resolvedCode = String(data.itemCode || '').trim().toUpperCase();
    if (!resolvedCode) {
        resolvedCode = await nextNamedCode(Inventory, 'itemCode', req.user.company, 'inventory', name, 'ITM');
    }

    // Check duplicate item code in warehouse
    const existing = await Inventory.findOne({
        ...(warehouse ? { warehouse: warehouse._id } : { store: store._id }),
        itemCode: resolvedCode
    });
    if (existing) throw { status: 400, message: `Item code '${resolvedCode}' already exists in this stock location` };
    
    const Customization = require('../models/Customization');
    const custom = await Customization.getForCompany(req.user.company);
    const catSlug = category.toLowerCase();
    const validCategory = custom.categories.find(c => c.slug === catSlug || c.name.toLowerCase() === catSlug);
    if (!validCategory) {
        throw { status: 400, message: `Category '${category}' not defined. Add it in Settings.` };
    }
    const unitName = unit.toLowerCase();
    const validUnit = custom.units.find(u => u.name.toLowerCase() === unitName || (u.abbreviation || '').toLowerCase() === unitName);
    if (!validUnit) {
        throw { status: 400, message: `Unit '${unit}' not defined. Add it in Settings.` };
    }
    const cartons = data.cartons !== undefined && data.cartons !== '' ? Number(data.cartons) : null;
    const quantityPerCarton = Number(data.quantityPerCarton);
    const cartonPrice = Number(data.cartonPrice);
    if (cartons !== null && (!Number.isFinite(cartons) || cartons <= 0 || !Number.isFinite(quantityPerCarton) || quantityPerCarton <= 0 || !Number.isFinite(cartonPrice) || cartonPrice < 0)) {
        throw { status: 400, message: 'Carton quantity, pieces per carton, and carton price must be valid' };
    }
    const itemUnitCost = cartons !== null
        ? cartonPrice / quantityPerCarton
        : (Number.isFinite(quantityPerCarton) && quantityPerCarton > 0 && Number.isFinite(cartonPrice) && cartonPrice >= 0
            ? cartonPrice / quantityPerCarton
            : Number(unitCost));
    const initQty = cartons !== null ? cartons * quantityPerCarton : (parseFloat(quantity) || 0);
    if (!Number.isFinite(itemUnitCost) || itemUnitCost < 0 || !Number.isFinite(initQty) || initQty < 0) {
        throw { status: 400, message: 'A valid quantity and cost per piece are required' };
    }
    const item = new Inventory({
        company: req.user.company,
        branch: locationBranch,
        warehouse: warehouse?._id || null,
        store: store?._id || null,
        locationType: store ? 'store' : 'warehouse',
        itemCode: resolvedCode,
        name,
        description: description || '',
        category: category.toLowerCase(),
        unit: unit.toLowerCase(),
        quantity: 0,  // always 0 — movements add stock
        unitCost: itemUnitCost,
        quantityPerCarton: data.quantityPerCarton ? parseFloat(data.quantityPerCarton) : null,
        cartonPrice: data.cartonPrice !== undefined && data.cartonPrice !== '' ? parseFloat(data.cartonPrice) : null,
        sellingPrice: (req.user.role === 'employer' || req.user.activeRoles?.includes('manager')) ? (parseFloat(sellingPrice) || 0) : 0,
        minStockLevel: parseInt(minStockLevel) || 10,
        reorderPoint: safetyStock === undefined || safetyStock === '' ? 20 : Math.max(0, Number(safetyStock) || 0),
        images: images || [],
        barcode: barcode || null,
        sku: sku ? sku.toUpperCase() : null,
        supplier: supplier || {},
        expiryDate: expiryDate ? new Date(expiryDate) : null,
        leadTimeDays: Number(leadTimeDays) || 0,
        safetyStock: safetyStock === undefined || safetyStock === '' ? 20 : Math.max(0, Number(safetyStock) || 0),
        createdBy: req.user._id
    });

    // If initial quantity specified, record it as a movement
    if (initQty > 0) {
        item.recordMovement({
            type: 'in',
            quantity: initQty,
            reason: 'Initial stock',
            performedBy: req.user._id,
            performedByName: `${req.user.firstName} ${req.user.lastName}`
        });
    }

    await item.save();

    await auditHelper.log(req, {
        action: 'CREATE',
        entityType: 'Inventory',
        entityId: item._id,
        entityName: item.name,
        changes: { after: { itemCode: resolvedCode, name, initialQty: initQty } }
    });

    return item.toPublicJSON(getViewerRole(req.user));
}

async function importItems(req, data) {
    if (!Array.isArray(data.items) || !data.items.length) throw { status: 400, message: 'At least one inventory row is required' };
    const { getCompanyPlan } = require('./subscriptionFeatureService');
    const subscription = await getCompanyPlan(req.user.company);
    const configuredLimit = Number(subscription.plan.limits?.get ? subscription.plan.limits.get('inventoryImportRows') : subscription.plan.limits?.inventoryImportRows);
    const importLimit = Math.min(3000, Math.max(1, Number.isFinite(configuredLimit) ? configuredLimit : 100));
    if (data.items.length > importLimit) throw { status: 400, message: `Your ${subscription.plan.name} plan allows ${importLimit} inventory rows per import`, limit: importLimit, code: 'PLAN_IMPORT_LIMIT_REACHED' };
    const created = [], updated = [], pendingApprovals = [], errors = [];
    for (let index = 0; index < data.items.length; index += 1) {
        try {
            const row = data.items[index];
            const hasWarehouse = Boolean(row.warehouseId);
            const hasStore = Boolean(row.storeId);
            if (hasWarehouse === hasStore) throw { status: 400, message: 'Choose exactly one stock location: store or warehouse' };

            const location = hasWarehouse
                ? await Warehouse.findOne({ _id: row.warehouseId, company: req.user.company, isActive: true }).select('_id branch').lean()
                : await require('../models/Store').findOne({ _id: row.storeId, company: req.user.company, isActive: true }).select('_id branch').lean();
            if (!location) throw { status: 404, message: hasWarehouse ? 'Warehouse not found or inactive' : 'Store not found or inactive' };
            if (req.user.role !== 'employer' && String(location.branch) !== String(req.user.branch)) throw { status: 403, message: 'Cannot import items into another branch\'s stock location' };

            const locationFilter = hasWarehouse ? { warehouse: location._id } : { store: location._id };
            const code = String(row.itemCode || '').trim().toUpperCase();
            let existing = code
                ? await Inventory.findOne({ company: req.user.company, ...locationFilter, itemCode: code })
                : null;
            if (!existing && !code) {
                const name = String(row.name || '').trim();
                const unit = String(row.unit || '').trim().toLowerCase();
                if (!name) throw { status: 400, message: 'Item name is required when item code is omitted' };
                const escapedName = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
                const matches = await Inventory.find({ company: req.user.company, ...locationFilter, name: { $regex: `^${escapedName}$`, $options: 'i' }, unit }).limit(2);
                if (matches.length > 1) throw { status: 409, message: 'More than one item matches this name and unit; add its itemCode to the CSV' };
                existing = matches[0] || null;
            }

            if (!existing) {
                const requestedQty = row.cartons !== undefined && row.cartons !== ''
                    ? Number(row.cartons) * Number(row.quantityPerCarton)
                    : (row.quantity !== undefined ? Number(row.quantity) : 0);
                if (!Number.isFinite(requestedQty) || requestedQty < 0) throw { status: 400, message: 'Imported quantity must be a valid non-negative number' };
                const item = await createItem(req, { ...row, quantity: req.user.role === 'employer' ? requestedQty : 0, cartons: req.user.role === 'employer' ? row.cartons : undefined });
                created.push(item);
                if (req.user.role !== 'employer' && requestedQty > 0) {
                    const ManagementApproval = require('../models/ManagementApproval');
                    const approval = await ManagementApproval.create({ company: req.user.company, branch: location.branch, type: 'stock_adjustment', targetUser: req.user._id, requestedBy: req.user._id, payload: { inventoryId: item._id, adjustment: requestedQty, type: 'in', reason: 'Initial stock from inventory CSV import', reference: `CSV import row ${index + 2}` } });
                    pendingApprovals.push({ row: index + 2, itemId: item._id, approvalId: approval._id, quantityChange: requestedQty });
                }
                continue;
            }

            const itemData = {};
            for (const key of ['name', 'description', 'category', 'unit', 'unitCost', 'sellingPrice', 'quantityPerCarton', 'cartonPrice', 'minStockLevel', 'reorderPoint', 'expiryDate', 'leadTimeDays', 'safetyStock', 'barcode', 'sku', 'supplier', 'images']) {
                if (row[key] !== undefined && row[key] !== '' && (key !== 'sellingPrice' || req.user.role === 'employer' || req.user.activeRoles?.includes('manager'))) itemData[key] = row[key];
            }
            await updateItem(req, existing._id, itemData);

            const importedQty = row.cartons !== undefined && row.cartons !== ''
                ? Number(row.cartons) * Number(row.quantityPerCarton || existing.quantityPerCarton)
                : (row.quantity !== undefined ? Number(row.quantity) : null);
            if (importedQty !== null) {
                if (!Number.isFinite(importedQty) || importedQty < 0) throw { status: 400, message: 'Imported quantity must be a valid non-negative number' };
                const delta = importedQty - Number(existing.quantity || 0);
                if (delta !== 0) {
                    const adjustment = { adjustment: delta, type: 'adjustment', reason: 'Inventory CSV import quantity reconciliation', reference: `CSV import row ${index + 2}` };
                    if (req.user.role !== 'employer') {
                        const ManagementApproval = require('../models/ManagementApproval');
                        const approval = await ManagementApproval.create({ company: req.user.company, branch: existing.branch, type: 'stock_adjustment', targetUser: req.user._id, requestedBy: req.user._id, payload: { inventoryId: existing._id, ...adjustment } });
                        pendingApprovals.push({ row: index + 2, itemId: existing._id, approvalId: approval._id, quantityChange: delta });
                    } else {
                        await adjustStock(req, existing._id, adjustment);
                    }
                }
            }
            updated.push({ itemId: existing._id, itemCode: existing.itemCode, name: row.name || existing.name });
        } catch (error) {
            errors.push({ row: index + 2, error: error.message || 'Could not import row' });
        }
    }
    return { created, updated, pendingApprovals, errors, imported: created.length + updated.length, createdCount: created.length, updatedCount: updated.length, pendingApprovalCount: pendingApprovals.length, failed: errors.length };
}

// ============================================================
// Update item
// ============================================================
async function updateItem(req, id, data) {
    validateItemImages(data.images);
    const canSetSellingPrice = req.user.role === 'employer' || req.user.activeRoles?.includes('manager');
    if (data.sellingPrice !== undefined && !canSetSellingPrice) {
        throw { status: 403, message: 'Only an employer or manager can set the selling price' };
    }
    const item = await Inventory.findOne({ _id: id, company: req.user.company });
    if (!item) throw { status: 404, message: 'Item not found' };

    if (req.user.role !== 'employer' && item.branch.toString() !== req.user.branch.toString()) {
        throw { status: 403, message: 'Not authorized' };
    }

    const before = {
        name: item.name,
        description: item.description,
        category: item.category,
        unit: item.unit,
        unitCost: item.unitCost,
        quantityPerCarton: item.quantityPerCarton,
        cartonPrice: item.cartonPrice,
        sellingPrice: item.sellingPrice,
        minStockLevel: item.minStockLevel,
        reorderPoint: item.reorderPoint
        ,expiryDate: item.expiryDate, leadTimeDays: item.leadTimeDays, safetyStock: item.safetyStock
    };

    if (data.name !== undefined) item.name = data.name;
    if (data.description !== undefined) item.description = data.description;
    if (data.itemCode !== undefined && String(data.itemCode).trim().toUpperCase() !== item.itemCode) {
        const duplicate = await Inventory.findOne({ company: req.user.company, itemCode: String(data.itemCode).trim().toUpperCase(), ...(item.warehouse ? { warehouse: item.warehouse } : { store: item.store }), _id: { $ne: item._id } });
        if (duplicate) throw { status: 409, message: 'Another item at this location already uses that item code' };
        item.itemCode = String(data.itemCode).trim().toUpperCase();
    }
       // Validate category/unit changes
    if (data.category !== undefined || data.unit !== undefined) {
        const Customization = require('../models/Customization');
        const custom = await Customization.getForCompany(req.user.company);

        if (data.category !== undefined) {
            const catSlug = data.category.toLowerCase();
            const validCategory = custom.categories.find(c =>
                c.slug === catSlug || c.name.toLowerCase() === catSlug
            );
            if (!validCategory) {
                throw { status: 400, message: `Category '${data.category}' not defined.` };
            }
            item.category = catSlug;
        }

        if (data.unit !== undefined) {
            const unitName = data.unit.toLowerCase();
            const validUnit = custom.units.find(u =>
                u.name.toLowerCase() === unitName || (u.abbreviation || '').toLowerCase() === unitName
            );
            if (!validUnit) {
                throw { status: 400, message: `Unit '${data.unit}' not defined.` };
            }
            item.unit = unitName;
        }
    }
    if (data.quantityPerCarton !== undefined) item.quantityPerCarton = data.quantityPerCarton === '' ? null : parseFloat(data.quantityPerCarton);
    if (data.cartonPrice !== undefined) item.cartonPrice = data.cartonPrice === '' ? null : parseFloat(data.cartonPrice);
    if (data.unitCost !== undefined) item.unitCost = parseFloat(data.unitCost);
    if (data.unitCost === undefined && item.quantityPerCarton && item.cartonPrice !== null && item.cartonPrice !== undefined) {
        item.unitCost = item.cartonPrice / item.quantityPerCarton;
    }
    if (data.sellingPrice !== undefined) item.sellingPrice = parseFloat(data.sellingPrice);
    if (data.minStockLevel !== undefined) item.minStockLevel = parseInt(data.minStockLevel);
    if (data.reorderPoint !== undefined) item.reorderPoint = parseInt(data.reorderPoint);
    if (data.expiryDate !== undefined) item.expiryDate = data.expiryDate ? new Date(data.expiryDate) : null;
    if (data.leadTimeDays !== undefined) item.leadTimeDays = Math.max(0, Number(data.leadTimeDays) || 0);
    if (data.safetyStock !== undefined) {
        item.safetyStock = Math.max(0, Number(data.safetyStock) || 0);
        item.reorderPoint = item.safetyStock;
    }
    if (data.images !== undefined) item.images = data.images;
    if (data.supplier !== undefined) item.supplier = data.supplier;
    if (data.barcode !== undefined) item.barcode = data.barcode || null;
    if (data.sku !== undefined) item.sku = data.sku ? String(data.sku).trim().toUpperCase() : null;

    await item.save();

    await auditHelper.log(req, {
        action: 'UPDATE',
        entityType: 'Inventory',
        entityId: item._id,
        entityName: item.name,
        changes: { before, after: data }
    });

    return item.toPublicJSON(getViewerRole(req.user));
}

async function setSellingPrice(req, id, sellingPrice) {
    const price = Number(sellingPrice);
    if (!Number.isFinite(price) || price < 0) throw { status: 400, message: 'Selling price must be a valid amount of zero or more' };
    if (req.user.role !== 'employer' && !req.user.activeRoles?.includes('manager')) throw { status: 403, message: 'Only an employer or manager can set the selling price' };
    const item = await Inventory.findOne({ _id: id, company: req.user.company });
    if (!item) throw { status: 404, message: 'Item not found' };
    if (req.user.role !== 'employer' && String(item.branch) !== String(req.user.branch)) throw { status: 403, message: 'Not authorized for this branch' };
    const previous = item.sellingPrice;
    item.sellingPrice = price;
    await item.save();
    await auditHelper.log(req, { action: 'INVENTORY_SELLING_PRICE_UPDATE', entityType: 'Inventory', entityId: item._id, entityName: item.name, changes: { before: { sellingPrice: previous }, after: { sellingPrice: price } } });
    return item.toPublicJSON(getViewerRole(req.user));
}

// ============================================================
// Adjust stock (in / out / adjustment)
// ============================================================
async function adjustStock(req, id, data) {
    const { adjustment, reason, type = 'adjustment', reference } = data;

    if (!adjustment || !reason) throw { status: 400, message: 'Adjustment and reason required' };

    const item = await Inventory.findOne({ _id: id, company: req.user.company });
    if (!item) throw { status: 404, message: 'Item not found' };

    if (req.user.role !== 'employer' && item.branch.toString() !== req.user.branch.toString()) {
        throw { status: 403, message: 'Not authorized' };
    }

    const previousQty = item.quantity;

    try {
        item.recordMovement({
            type,
            quantity: parseFloat(adjustment),
            reason,
            reference: reference || null,
            performedBy: req.user._id,
            performedByName: `${req.user.firstName} ${req.user.lastName}`
        });
    } catch (err) {
        throw { status: 400, message: err.message };
    }

    await item.save();

    await auditHelper.log(req, {
        action: 'STOCK_ADJUST',
        entityType: 'Inventory',
        entityId: item._id,
        entityName: item.name,
        changes: {
            before: { quantity: previousQty },
            after: { quantity: item.quantity }
        }
    });

    return {
        item: item.toPublicJSON(getViewerRole(req.user)),
        adjustment: {
            previousQuantity: previousQty,
            adjustment: parseFloat(adjustment),
            newQuantity: item.quantity
        }
    };
}

// ============================================================
// Deactivate item
// ============================================================
async function deactivateItem(req, id) {
    const item = await Inventory.findOne({ _id: id, company: req.user.company });
    if (!item) throw { status: 404, message: 'Item not found' };

    if (req.user.role !== 'employer' && item.branch.toString() !== req.user.branch.toString()) {
        throw { status: 403, message: 'Not authorized' };
    }

    if (item.quantity > 0) {
        throw { status: 400, message: `Cannot deactivate: ${item.quantity} units still in stock. Adjust to 0 first.` };
    }

    item.isActive = false;
    await item.save();

    await auditHelper.log(req, {
        action: 'DELETE',
        entityType: 'Inventory',
        entityId: item._id,
        entityName: item.name
    });

    return { message: 'Item deactivated' };
}

module.exports = { listInventory, exportInventory, getLowStock, getItem, getTransferDetails, createItem, importItems, updateItem, setSellingPrice, adjustStock, deactivateItem, getViewerRole };
