/**
 * Receipt Model
 * A sale transaction. May span multiple warehouses.
 * Triggers withdrawal if items come from different warehouse than store.
 */
const mongoose = require('mongoose');
const crypto = require('crypto');

const PAYMENT_STATUS = ['pending', 'confirmed', 'disputed'];
const PAYMENT_METHODS = ['cash', 'card', 'bank_transfer', 'mobile_money', 'credit', 'mixed'];
const RECEIPT_STATUS = ['draft', 'finalized', 'cancelled', 'refunded'];
const WITHDRAWAL_STATUS = ['not_required', 'pending', 'approved', 'dispatched', 'completed', 'failed'];
const CREDIT_STATUS = ['not_applicable', 'pending_confirmation', 'cleared'];

const receiptSchema = new mongoose.Schema({
    // ============ Tenant ============
    company: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Company',
        required: true,
        index: true
    },
    branch: {
        type: mongoose.Schema.Types.ObjectId,
        ref: 'Branch',
        required: true,
        index: true
    },

    // ============ Identity ============
    receiptId: {
        type: String,
        unique: true,
        required: true
        // Format: RCP-YYMMDD-XXXX
    },

    // ============ Items ============
    items: [{
        inventoryItem: { type: mongoose.Schema.Types.ObjectId, ref: 'Inventory', required: true },
        itemCode: { type: String, required: true },
        itemName: { type: String, required: true },
        quantity: { type: Number, required: true, min: 1 },
        cartons: { type: Number, default: null, min: 0.01 },
        quantityPerCarton: { type: Number, default: null, min: 0.01 },
        cartonPrice: { type: Number, default: null, min: 0 },
        unit: { type: String, required: true },
        unitPrice: { type: Number, required: true, min: 0 },
        unitCost: { type: Number, required: true, min: 0 },  // hidden from non-privileged
        totalPrice: { type: Number, required: true, min: 0 },
        discount: { type: Number, default: 0, min: 0 },
        tax: { type: Number, default: 0, min: 0 },
        taxCode: { type: String, trim: true, uppercase: true, default: '' },
        taxInclusive: { type: Boolean, default: false },
        taxAccountCode: { type: String, trim: true, uppercase: true, default: '2100' },
        // Origin tracking
        originWarehouse: { type: mongoose.Schema.Types.ObjectId, ref: 'Warehouse', default: null },
        originWarehouseName: { type: String, default: '' },
        originStore: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
        originStoreName: { type: String, default: '' },
        originLocationType: { type: String, enum: ['warehouse', 'store'], default: 'warehouse' }
    }],

    // ============ Financial summary ============
    subtotal: { type: Number, required: true, min: 0 },
    totalDiscount: { type: Number, default: 0, min: 0 },
    totalTax: { type: Number, default: 0, min: 0 },
    totalAmount: { type: Number, required: true, min: 0 },
    totalCost: { type: Number, default: 0, min: 0 },        // employer-only
    totalProfit: { type: Number, default: 0 },              // employer-only

    // ============ Payment ============
    paymentMethod: {
        type: String,
        enum: PAYMENT_METHODS,
        required: true
    },
    paymentStatus: {
        type: String,
        enum: PAYMENT_STATUS,
        default: 'pending',
        index: true
    },
    paymentDetails: {
        transactionId: String,
        bankName: String,
        cardLast4: String,
        mobileMoneyProvider: String,
        mobileMoneyNumber: String
    },
    cashierConfirmation: {
        confirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        confirmedByName: { type: String, default: null },
        confirmedAt: { type: Date, default: null },
        notes: { type: String, default: '' },
        disputedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        disputedAt: { type: Date, default: null },
        disputeReason: { type: String, default: null }
    },
    requiresCashierReconfirmation: { type: Boolean, default: false, index: true },
    // Credit sales remain pending on the customer's account until the cashier
    // confirms the receipt. The accounting history is never removed.
    creditStatus: { type: String, enum: CREDIT_STATUS, default: 'not_applicable', index: true },
    creditClearedAt: { type: Date, default: null },
    creditClearedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
    previousConfirmation: {
        confirmedByName: { type: String, default: null },
        confirmedAt: { type: Date, default: null },
        notes: { type: String, default: '' }
    },

    // ============ Customer ============
    customer: {
        name: { type: String, default: 'Walk-in Customer' },
        phone: { type: String, default: '' },
        email: { type: String, default: '' },
        customerId: { type: mongoose.Schema.Types.ObjectId, ref: 'Customer', default: null }
    },
    receiptImage: { type: String, default: null, maxlength: 8000000 },

    // ============ Seller ============
    soldBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    soldByName: { type: String, required: true },
    storeLocation: { type: String, required: true },
    store: { type: mongoose.Schema.Types.ObjectId, ref: 'Store', default: null },
    stockDeducted: { type: Boolean, default: false },

    // ============ Withdrawal link ============
    withdrawalRequest: { type: mongoose.Schema.Types.ObjectId, ref: 'Withdrawal', default: null },
    withdrawalStatus: { type: String, enum: WITHDRAWAL_STATUS, default: 'not_required' },
    isInterBranch: { type: Boolean, default: false },
    isInterWarehouse: { type: Boolean, default: false },

    // ============ Below-price approval ============
    priceApprovalId: { type: mongoose.Schema.Types.ObjectId, ref: 'PriceApproval', default: null },
    hasBelowPriceItems: { type: Boolean, default: false },

    // ============ Status ============
    status: { type: String, enum: RECEIPT_STATUS, default: 'draft' },
    serviceWorkflow: {
        status: { type: String, enum: ['pending', 'assigned', 'served'], default: 'pending', index: true },
        startedAt: { type: Date, default: null },
        assignedTo: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        assignedToName: { type: String, default: '' },
        assignedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        assignedByName: { type: String, default: '' },
        assignedAt: { type: Date, default: null },
        servedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        servedByName: { type: String, default: '' },
        servedAt: { type: Date, default: null }
    },
    pickupWorkflow: {
        status: { type: String, enum: ['not_required', 'pending', 'collected'], default: 'not_required', index: true },
        collectedByName: { type: String, default: '' },
        recordedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        recordedByName: { type: String, default: '' },
        collectedAt: { type: Date, default: null }
    },
    receiptType: { type: String, enum: ['sale', 'refund'], default: 'sale', index: true },
    originalReceipt: { type: mongoose.Schema.Types.ObjectId, ref: 'Receipt', default: null, index: true },
    refundWorkflow: {
        state: { type: String, enum: [null, 'pending_approval', 'approved', 'return_confirmed', 'rejected'], default: null },
        requestedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        requestedAt: { type: Date, default: null },
        approvedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        approvedAt: { type: Date, default: null },
        sourceConfirmedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', default: null },
        sourceConfirmedAt: { type: Date, default: null },
        reason: { type: String, default: '', maxlength: 500 }
    },

    // ============ WhatsApp ============
    whatsapp: {
        sent: { type: Boolean, default: false },
        sentAt: { type: Date, default: null },
        messageId: { type: String, default: null },
        error: { type: String, default: null }
    },

    // ============ Refund ============
    refund: {
        refundedAt: Date,
        refundedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        reason: String,
        refundAmount: Number,
        itemsRefunded: [{
            item: { type: mongoose.Schema.Types.ObjectId, ref: 'Inventory' },
            quantity: Number,
            refundAmount: Number
        }]
    },

    // ============ Cancellation ============
    cancellation: {
        cancelledAt: Date,
        cancelledBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
        reason: String
    },

    // ============ Security ============
    securityHash: {
        type: String,
        required: true
        // SHA256 of critical fields â€” for tamper detection
    },

    // ============ Metadata ============
    createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
    createdAt: { type: Date, default: Date.now },
    updatedAt: { type: Date, default: Date.now }
});

// ============================================================
// Indexes
// ============================================================
receiptSchema.index({ company: 1, branch: 1, createdAt: -1 });
receiptSchema.index({ company: 1, paymentStatus: 1, createdAt: -1 });
receiptSchema.index({ company: 1, status: 1, createdAt: -1 });
receiptSchema.index({ company: 1, status: 1, paymentStatus: 1, branch: 1, createdAt: -1 });
receiptSchema.index({ company: 1, status: 1, paymentStatus: 1, 'customer.customerId': 1, createdAt: 1 });
receiptSchema.index({ soldBy: 1, createdAt: -1 });
receiptSchema.index({ withdrawalRequest: 1 });
receiptSchema.index({ 'customer.phone': 1 });

// ============================================================
// Pre-validate: generate receiptId + security hash
// ============================================================
receiptSchema.pre('validate', function (next) {
    if (!this.receiptId) {
        // The route/service assigns a company-scoped sequential ID before save.
        // Keep validation permissive for legacy imports.
        this.receiptId = `RCP${String(Date.now()).slice(-6)}`;
    }

    // Calculate totals
    this.subtotal = this.items.reduce((s, i) => s + (i.quantity * i.unitPrice), 0);
    this.totalDiscount = this.items.reduce((s, i) => s + (i.discount || 0), 0);
    this.totalTax = this.items.reduce((s, i) => s + (i.tax || 0), 0);
    const exclusiveTax = this.items.reduce((sum, item) => sum + (item.taxInclusive ? 0 : Number(item.tax || 0)), 0);
    this.totalAmount = this.subtotal - this.totalDiscount + exclusiveTax;
    this.totalCost = this.items.reduce((s, i) => s + (i.quantity * i.unitCost), 0);
    this.totalProfit = this.subtotal - this.totalDiscount - this.totalTax - this.totalCost;

    // Security hash
    const payload = {
        receiptId: this.receiptId,
        receiptType: this.receiptType,
        originalReceipt: this.originalReceipt,
        store: this.store,
        items: this.items.map(i => ({ id: i.inventoryItem, qty: i.quantity, cartons: i.cartons, quantityPerCarton: i.quantityPerCarton, cartonPrice: i.cartonPrice, price: i.unitPrice, discount: i.discount, tax: i.tax, taxCode: i.taxCode, warehouse: i.originWarehouse, store: i.originStore, locationType: i.originLocationType })),
        totalAmount: this.totalAmount,
        soldBy: this.soldBy,
        createdAt: this.createdAt
    };
    this.securityHash = crypto.createHash('sha256').update(JSON.stringify(payload)).digest('hex');

    this.updatedAt = Date.now();
    next();
});

// ============================================================
// Method: cashier confirms payment
// ============================================================
receiptSchema.methods.confirmPayment = function (user, notes = '') {
    if (this.paymentStatus === 'confirmed') {
        throw new Error('Payment already confirmed');
    }
    if (this.paymentStatus === 'disputed') {
        throw new Error('Payment under dispute â€” cannot confirm');
    }
    this.paymentStatus = 'confirmed';
    this.cashierConfirmation.confirmedBy = user._id;
    this.cashierConfirmation.confirmedByName = `${user.firstName} ${user.lastName}`;
    this.cashierConfirmation.confirmedAt = new Date();
    this.cashierConfirmation.notes = notes;
};

// ============================================================
// Method: cashier disputes payment
// ============================================================
receiptSchema.methods.disputePayment = function (user, reason) {
    if (this.paymentStatus === 'confirmed') {
        throw new Error('Payment already confirmed â€” cannot dispute');
    }
    this.paymentStatus = 'disputed';
    this.cashierConfirmation.disputedBy = user._id;
    this.cashierConfirmation.disputedAt = new Date();
    this.cashierConfirmation.disputeReason = reason;
};

// ============================================================
// Method: role-aware serialization
// ============================================================
receiptSchema.methods.toPublicJSON = function (viewerRole = 'sales') {
    const base = {
        _id: this._id,
        id: this._id,
        receiptId: this.receiptId,
        receiptType: this.receiptType,
        originalReceipt: this.originalReceipt,
        status: this.status,
        receiptType: this.receiptType,
        originalReceipt: this.originalReceipt,
        refundWorkflow: this.refundWorkflow,
        paymentStatus: this.paymentStatus,
        paymentMethod: this.paymentMethod,
        creditStatus: this.creditStatus,
        creditClearedAt: this.creditClearedAt,
        subtotal: this.subtotal,
        totalDiscount: this.totalDiscount,
        totalTax: this.totalTax,
        totalAmount: this.totalAmount,
        customer: this.customer,
        receiptImage: this.receiptImage,
        soldBy: this.soldBy,
        soldByName: this.soldByName,
        serviceWorkflow: this.serviceWorkflow,
        pickupWorkflow: this.pickupWorkflow,
        storeLocation: this.storeLocation,
        store: this.store,
        withdrawalRequest: this.withdrawalRequest,
        withdrawalStatus: this.withdrawalStatus,
        isInterBranch: this.isInterBranch,
        isInterWarehouse: this.isInterWarehouse,
        hasBelowPriceItems: this.hasBelowPriceItems,
        whatsapp: this.whatsapp,
        createdAt: this.createdAt,
        items: this.items.map(i => ({
            itemCode: i.itemCode,
            itemName: i.itemName,
            quantity: i.quantity,
            cartons: i.cartons,
            quantityPerCarton: i.quantityPerCarton,
            cartonPrice: i.cartonPrice,
            unit: i.unit,
            unitPrice: i.unitPrice,
            totalPrice: i.totalPrice,
            discount: i.discount,
            tax: i.tax
            // NOTE: no unitCost, no originWarehouse in default view
        })),
        cashierConfirmation: {
            confirmedAt: this.cashierConfirmation.confirmedAt,
            confirmedByName: this.cashierConfirmation.confirmedByName,
            disputedAt: this.cashierConfirmation.disputedAt
        },
        requiresCashierReconfirmation: !!this.requiresCashierReconfirmation,
        previousConfirmation: this.previousConfirmation?.confirmedByName ? {
            confirmedByName: this.previousConfirmation.confirmedByName,
            confirmedAt: this.previousConfirmation.confirmedAt,
            notes: this.previousConfirmation.notes
        } : null
    };

    // Privileged roles see cost, profit, origin warehouse
    if (['employer', 'manager'].includes(viewerRole)) {
        base.totalCost = this.totalCost;
        base.totalProfit = this.totalProfit;
        base.items = this.items.map(i => ({
            ...i.toObject(),
            originWarehouseName: i.originWarehouseName
            ,originStoreName: i.originStoreName,
            originStore: i.originStore,
            originLocationType: i.originLocationType
        }));
    }

    // Main stock sees cost
    if (viewerRole === 'stock_main') {
        base.totalCost = this.totalCost;
    }

    // Cashier NEVER sees profit (explicitly strip)
    if (viewerRole === 'cashier') {
        delete base.totalCost;
        delete base.totalProfit;
    }

    return base;
};

receiptSchema.set('toJSON', { virtuals: true });
receiptSchema.set('toObject', { virtuals: true });

receiptSchema.index({ company: 1, branch: 1, 'serviceWorkflow.status': 1, createdAt: -1 });

receiptSchema.statics.PAYMENT_STATUS = PAYMENT_STATUS;
receiptSchema.statics.PAYMENT_METHODS = PAYMENT_METHODS;
receiptSchema.statics.RECEIPT_STATUS = RECEIPT_STATUS;

receiptSchema.plugin(require('../plugins/offlineSync'));
module.exports = mongoose.model('Receipt', receiptSchema);
