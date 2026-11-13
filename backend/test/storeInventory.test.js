const Store = require('../models/Store');
const Inventory = require('../models/Inventory');
const Receipt = require('../models/Receipt');
const PriceApproval = require('../models/PriceApproval');

describe('separate Store inventory locations', () => {
    test('Store is a separate company and branch scoped entity', () => {
        expect(Store.schema.path('company').options.required).toBe(true);
        expect(Store.schema.path('branch').options.required).toBe(true);
        expect(Store.schema.path('code').options.unique).not.toBe(true);
        expect(Store.schema.indexes().some(([keys, options]) => keys.company === 1 && keys.code === 1 && options.unique)).toBe(true);
    });

    test('inventory distinguishes Store stock from Warehouse stock', () => {
        expect(Inventory.schema.path('warehouse').options.ref).toBe('Warehouse');
        expect(Inventory.schema.path('store').options.ref).toBe('Store');
        expect(Inventory.schema.path('locationType').enumValues).toEqual(['warehouse', 'store']);
        const names = Inventory.schema.indexes().map(([, options]) => options.name);
        expect(names).toContain('uniq_warehouse_itemcode');
        expect(names).toContain('uniq_store_itemcode');
    });

    test('receipts retain the sale Store and original item location; cross-branch approval is supported', () => {
        expect(Receipt.schema.path('store').options.ref).toBe('Store');
        expect(Receipt.schema.path('stockDeducted').options.default).toBe(false);
        expect(Receipt.schema.path('items').schema.path('originStore').options.ref).toBe('Store');
        expect(PriceApproval.schema.path('type').enumValues).toContain('cross_branch_sale');
    });
});
