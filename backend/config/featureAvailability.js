/**
 * Runtime feature availability.
 *
 * AI and WhatsApp remain in the repository for later re-enablement, but are
 * disabled by default for the core ERP release. Set the corresponding
 * environment variable to "true" only after the integration is configured
 * and accepted in the target environment.
 */
function enabled(value) {
    return String(value || '').trim().toLowerCase() === 'true';
}

const features = Object.freeze({
    ai: enabled(process.env.ENABLE_AI_FEATURES),
    whatsapp: enabled(process.env.ENABLE_WHATSAPP_FEATURES),
    payment: enabled(process.env.ENABLE_PAYMENT_FEATURES)
});

function isEnabled(name) {
    return features[name] === true;
}

module.exports = { features, isEnabled };
