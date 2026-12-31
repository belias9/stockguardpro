/* Import one company export into an empty, isolated local MongoDB database. */
const fs = require('fs');
const path = require('path');
const { MongoClient, BSON } = require('mongodb');
require('dotenv').config({ path: process.env.STOCKGUARD_ENV_FILE || undefined });

const args = process.argv.slice(2);
const value = name => { const index = args.indexOf(name); return index >= 0 ? args[index + 1] : ''; };
const input = value('--input');
const targetUri = value('--target-uri') || process.env.MONGODB_URI_LOCAL;
const expectedCompanyId = value('--company-id');
if (!input || !targetUri || !expectedCompanyId || !BSON.ObjectId.isValid(expectedCompanyId)) {
    throw new Error('Usage: node scripts/import-company.js --input <file> --company-id <24-char-id> [--target-uri <uri>]');
}

(async () => {
    const file = path.resolve(input);
    const data = BSON.EJSON.parse(fs.readFileSync(file, 'utf8'));
    if (data.format !== 'stockguardpro-company-export-v1' || data.companyId !== expectedCompanyId) throw new Error('Export format or Company ID does not match');
    const client = new MongoClient(targetUri);
    await client.connect();
    try {
        const db = client.db();
        const id = new BSON.ObjectId(expectedCompanyId);
        const existing = [];
        for (const item of await db.listCollections({}, { nameOnly: true }).toArray()) {
            if (item.name.startsWith('system.')) continue;
            const count = await db.collection(item.name).countDocuments({}, { limit: 1 });
            const collectionName = String(item.name).toLowerCase();
            if (!count || ['healthsnapshots', 'subscriptionplans', 'softwarereleases', 'refreshtokens'].includes(collectionName)) continue;
            if (item.name === 'companies') {
                const foreign = await db.collection(item.name).find({ _id: { $ne: id } }).limit(1).toArray();
                if (foreign.length) throw new Error(`Refusing import: target contains another company (${item.name})`);
                continue;
            }
            const foreign = await db.collection(item.name).find({ company: { $exists: true, $nin: [id, expectedCompanyId] } }).limit(1).toArray();
            if (foreign.length) throw new Error(`Refusing import: target contains another company in ${item.name}`);
            const companyRecords = await db.collection(item.name).countDocuments({ company: { $exists: true } }, { limit: 1 });
            if (!companyRecords) existing.push(item.name);
        }
        if (existing.length) throw new Error(`Refusing import: target contains unrelated records (${existing.join(', ')})`);

        const names = Object.keys(data.collections).sort((a, b) => (a === 'companies' ? -1 : b === 'companies' ? 1 : a.localeCompare(b)));
        for (const name of names) {
            const docs = data.collections[name];
            if (!docs.length) continue;
            const collectionName = String(name).toLowerCase();
            if (collectionName === 'healthsnapshots') { console.log(`Skipped local operational collection ${name}`); continue; }
            if (collectionName === 'subscriptionplans') {
                await db.collection(name).deleteMany({});
                await db.collection(name).insertMany(docs, { ordered: true });
                console.log(`Replaced local ${name} with ${docs.length} online records`);
                continue;
            }
            let inserted = 0;
            let alreadyPresent = 0;
            for (const doc of docs) {
                try {
                    await db.collection(name).insertOne(doc);
                    inserted++;
                } catch (error) {
                    if (error && error.code === 11000 && await db.collection(name).countDocuments({ _id: doc._id }, { limit: 1 })) alreadyPresent++;
                    else throw error;
                }
            }
            console.log(`Imported ${inserted} ${name}; preserved ${alreadyPresent} existing records`);
        }
        console.log(`Company ${expectedCompanyId} imported into ${db.databaseName}`);
    } finally {
        await client.close();
    }
})().catch(error => { console.error(error.message); process.exitCode = 1; });
