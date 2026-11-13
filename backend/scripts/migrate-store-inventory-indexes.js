require('dotenv').config({ path: require('path').resolve(__dirname, '../.env') });
const mongoose = require('mongoose');

async function main() {
    const uri = process.env.APP_MODE === 'local' ? process.env.MONGODB_URI_LOCAL : process.env.MONGODB_URI;
    if (!uri) throw new Error('Set the target database URI in backend/.env');
    await mongoose.connect(uri);
    const collection = mongoose.connection.collection('inventories');
    const indexes = await collection.indexes();
    const old = indexes.find(index => index.key?.warehouse === 1 && index.key?.itemCode === 1 && index.unique && !index.partialFilterExpression);
    if (old) {
        const duplicates = await collection.aggregate([
            { $match: { warehouse: { $type: 'objectId' } } },
            { $group: { _id: { warehouse: '$warehouse', itemCode: '$itemCode' }, count: { $sum: 1 } } },
            { $match: { count: { $gt: 1 } } }, { $limit: 1 }
        ]).toArray();
        if (duplicates.length) throw new Error('Duplicate warehouse item codes exist; resolve them before changing inventory indexes');
        await collection.dropIndex(old.name);
    }
    await collection.createIndex(
        { warehouse: 1, itemCode: 1 },
        { unique: true, partialFilterExpression: { warehouse: { $type: 'objectId' } }, name: 'uniq_warehouse_itemcode' }
    );
    await collection.createIndex(
        { store: 1, itemCode: 1 },
        { unique: true, partialFilterExpression: { store: { $type: 'objectId' } }, name: 'uniq_store_itemcode' }
    );
    console.log('Store inventory indexes are ready. No inventory records were modified.');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; }).finally(() => mongoose.disconnect());
