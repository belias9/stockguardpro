const Sequence = require('../models/Sequence');

async function nextSequence(companyId, key) {
    const sequence = await Sequence.findOneAndUpdate(
        { company: companyId, key },
        { $inc: { value: 1 } },
        { new: true, upsert: true, setDefaultsOnInsert: true }
    );
    return sequence.value;
}

function alphaCode(value, width = 3) {
    return Number(value).toString(36).toUpperCase().padStart(width, '0');
}

function namePrefix(name, fallback = 'ITM') {
    const letters = String(name || '').toUpperCase().replace(/[^A-Z0-9]/g, '');
    return (letters || fallback).padEnd(3, 'X').slice(0, 3);
}

async function nextNamedCode(Model, field, companyId, key, name, fallback = 'ITM') {
    const prefix = namePrefix(name, fallback);
    for (let attempts = 0; attempts < 1000; attempts += 1) {
        const candidate = `${prefix}${String(await nextSequence(companyId, `${key}:${prefix}`)).padStart(4, '0')}`;
        if (!await Model.exists({ company: companyId, [field]: candidate })) return candidate;
    }
    throw new Error(`Unable to allocate a unique ${key} code`);
}

async function nextSequentialCode(Model, field, companyId, key, prefix, width = 4) {
    for (let attempts = 0; attempts < 1000; attempts += 1) {
        const candidate = `${prefix}${String(await nextSequence(companyId, key)).padStart(width, '0')}`;
        if (!await Model.exists({ [field]: candidate })) return candidate;
    }
    throw new Error(`Unable to allocate a unique ${key} code`);
}

module.exports = { nextSequence, alphaCode, namePrefix, nextNamedCode, nextSequentialCode };
