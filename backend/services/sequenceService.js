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

async function nextSequentialCode(Model, field, companyId, key, prefix, width = 3) {
    for (let attempts = 0; attempts < 1000; attempts += 1) {
        const candidate = `${prefix}${alphaCode(await nextSequence(companyId, key), width)}`;
        if (!await Model.exists({ [field]: candidate })) return candidate;
    }
    throw new Error(`Unable to allocate a unique ${key} code`);
}

module.exports = { nextSequence, alphaCode, nextSequentialCode };
