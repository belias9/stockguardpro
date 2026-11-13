// Lightweight UI language support. Labels can opt in with data-i18n; the
// selected language is remembered per browser and receipts use the same choice.
const i18n = {
    language: localStorage.getItem('sgp-language') || 'en',
    dictionaries: {
        en: { translate: 'Translate', english: 'English', french: 'French', printReceipt: 'Print Receipt' },
        fr: { translate: 'Traduire', english: 'Anglais', french: 'Français', printReceipt: 'Imprimer le reçu' }
    },
    t(key) { return this.dictionaries[this.language]?.[key] || this.dictionaries.en[key] || key; },
    setLanguage(language) {
        this.language = this.dictionaries[language] ? language : 'en';
        localStorage.setItem('sgp-language', this.language);
        document.documentElement.lang = this.language;
        document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = this.t(el.dataset.i18n); });
        const select = document.getElementById('language-switcher'); if (select) select.value = this.language;
    },
    init() { this.setLanguage(this.language); }
};
window.i18n = i18n;
