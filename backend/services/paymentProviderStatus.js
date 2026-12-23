const mtnMomoService = require('./mtnMomoService');
const orangeMoneyService = require('./orangeMoneyService');

function getPaymentProviderStatus() {
    return {
        mtn_momo: { configured: mtnMomoService.configured(), label: 'MTN Mobile Money' },
        orange_money: { configured: orangeMoneyService.configured(), label: 'Orange Money' }
    };
}

function hasConfiguredProvider() {
    return Object.values(getPaymentProviderStatus()).some(provider => provider.configured);
}

module.exports = { getPaymentProviderStatus, hasConfiguredProvider };
