/**
 * Inventory Service
 * Per-warehouse stock management.
 */
const Inventory = require('../models/Inventory');
const Warehouse = require('../models/Warehouse');
const Branch = require('../models/Branch');
const auditHelper = require('../utils/auditHelper');
const { nextSequence, alphaCode } = require('./sequenceService');

function validateItemImages(images) {
    if (images === undefined) return;
    if (!Array.isArray(images) || images.length > 5 || images.some(image => typeof image !== 'string' || image.length > 1100000 ||
        (!/^https:\/\//i.test(image) && !/^data:image\/(jpeg|png|webp);base64,[A-Za-z0-9+/=]+$/i.test(image)))) {
        throw { status: 400, message: 'Item photos must be HTTPS links or JPEG/PNG/WebP images under 800 KB (maximum 5)' };
    }
}

// ============================================================
// Determine viewer role for serialization
// ============================================================
function getViewerRole(user) {
    if (user.role === 'employer') return 'employer';
    if (user.activeRoles?.includes('manager')) return 'manager';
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

    // Branch isolation
    if (req.user.role !== 'employer') {
        if (!companySaleBrowse) query.branch = req.user.branch;
    } else if (req.branch) {
        query.branch = req.branch;
    }

    if (warehouseId && storeId) throw { status: 400, message: 'Choose a warehouse or a store inventory, not both' };
    if (warehouseId) query.warehouse = warehouseId;
    if (storeId) query.store = storeId;
    if (category) query.category = category.toLowerCase();
    if (lowStock === 'true') {
        query.$expr = { $lte: ['$quantity', '$reorderPoint'] };
    }
    if (search) {
        query.$or = [
            { name: { $regex: search, $options: 'i' } },
            { itemCode: { $regex: search, $options: 'i' } },
            { barcode: search }
        ];
    }

    const viewerRole = getViewerRole(req.user);

    const items = await Inventory.find(query)
        .populate('warehouse', 'name code')
        .populate('store', 'name code')
        .populate('branch', 'name code')
        .sort({ createdAt: -1 })
        .skip(skip)
        .limit(parseInt(limit));

    const total = await Inventory.countDocuments(query);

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

    if (req.user.role !== 'employer') query.branch = req.user.branch;
    else if (req.branch) query.branch = req.branch;

    const viewerRole = getViewerRole(req.user);
    const items = await Inventory.find(query)
        .populate('warehouse', 'name code')
        .populate('store', 'name code')
        .sort({ quantity: 1 });

    return { items: items.map(i => i.toPublicJSON(viewerRole)), count: items.length };
}

// ============================================================
// Get single item
// ============================================================
async function getItem(req, id) {
    const item = await Inventory.findOne({ _id: id, company: req.user.company })
        .populate('warehouse', 'name code')
        .populate('store', 'name code')
        .populate('branch', 'name code');

    if (!item) throw { status: 404, message: 'Item not found' };

    if (req.user.role !== 'employer' && item.branch.toString() !== req.user.branch.toString()) {
        throw { status: 403, message: 'Not authorized for this branch' };
    }

    return item.toPublicJSON(getViewerRole(req.user));
}

// ============================================================
// Create item
// ============================================================
async function createItem(req, data) {
    const { warehouseId, storeId, name, description, category, unit, quantity, unitCost, sellingPrice, minStockLevel, reorderPoint, images, barcode, sku, supplier } = data;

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
        const initial = String(name || 'I').trim().charAt(0).toUpperCase().replace(/[^A-Z0-9]/, '') || 'I';
        resolvedCode = `${initial}${alphaCode(await nextSequence(req.user.company, `inventory:${initial}`), 4)}`;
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
    const itemUnitCost = cartons !== null ? cartonPrice / quantityPerCarton : Number(unitCost);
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
        reorderPoint: parseInt(reorderPoint) || 20,
        images: images || [],
        barcode: barcode || null,
        sku: sku ? sku.toUpperCase() : null,
        supplier: supplier || {},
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
    };

    if (data.name !== undefined) item.name = data.name;
    if (data.description !== undefined) item.description = data.description;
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
    if (data.sellingPrice !== undefined) item.sellingPrice = parseFloat(data.sellingPrice);
    if (data.minStockLevel !== undefined) item.minStockLevel = parseInt(data.minStockLevel);
    if (data.reorderPoint !== undefined) item.reorderPoint = parseInt(data.reorderPoint);
    if (data.images !== undefined) item.images = data.images;
    if (data.supplier !== undefined) item.supplier = data.supplier;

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

module.exports = { listInventory, getLowStock, getItem, createItem, updateItem, adjustStock, deactivateItem, getViewerRole };
