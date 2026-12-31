/* Export one company and its company-scoped records using MongoDB Extended JSON. */
const fs = require('fs');
const path = require('path');
const { MongoClient, BSON } = require('mongodb');
require('dotenv').config();

const args = process.argv.slice(2);
const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : ''; };
const companyId = value('--company-id');
const output = value('--output');
const sourceUri = value('--source-uri') || process.env.MONGODB_URI;

if (!BSON.ObjectId.isValid(companyId) || !output || !sourceUri) {
    throw new Error('Usage: node scripts/export-company.js --company-id <24-char-id> --output <folder> [--source-uri <uri>]');
}

(async () => {
    const client = new MongoClient(sourceUri);
    await client.connect();
    try {
        const db = client.db();
        const id = new BSON.ObjectId(companyId);
        const company = await db.collection('companies').findOne({ _id: id });
        if (!company) throw new Error(`Company not found: ${companyId}`);

        const exportData = { format: 'stockguardpro-company-export-v1', companyId, createdAt: new Date().toISOString(), collections: {} };
        exportData.collections.companies = [company];
        const collectionNames = (await db.listCollections({}, { nameOnly: true }).toArray()).map(item => item.name).filter(name => !name.startsWith('system.'));

        for (const name of collectionNames) {
            if (name === 'companies') continue;
            const docs = await db.collection(name).find({ $or: [{ company: id }, { company: companyId }] }).toArray();
            if (docs.length) exportData.collections[name] = docs;
        }

        const planIds = (exportData.collections.subscriptions || []).map(item => item.plan).filter(value => BSON.ObjectId.isValid(value)).map(value => new BSON.ObjectId(value));
        if (planIds.length) exportData.collections.subscriptionPlans = await db.collection('subscriptionplans').find({ _id: { $in: planIds } }).toArray();
        const releaseIds = (exportData.collections.releaseAssignments || []).map(item => item.release).filter(value => BSON.ObjectId.isValid(value)).map(value => new BSON.ObjectId(value));
        if (releaseIds.length) exportData.collections.softwareReleases = await db.collection('softwarereleases').find({ _id: { $in: releaseIds } }).toArray();
        exportData.collections.subscriptionPlans = await db.collection('subscriptionplans').find({}).toArray();

        fs.mkdirSync(path.resolve(output), { recursive: true });
        const file = path.join(path.resolve(output), `company-${companyId}.ejson`);
        fs.writeFileSync(file, BSON.EJSON.stringify(exportData, null, 2, { relaxed: false }), 'utf8');
        const summary = Object.fromEntries(Object.entries(exportData.collections).map(([name, docs]) => [name, docs.length]));
        console.log(`Company export written to ${file}`);
        console.log(JSON.stringify(summary, null, 2));
    } finally {
        await client.close();
    }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
