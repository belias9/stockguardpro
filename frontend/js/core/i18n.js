// Lightweight UI language support. Labels can opt in with data-i18n; the
// selected language is remembered per browser and receipts use the same choice.
const i18n = {
    language: 'en',
    supportedLanguages: ['en', 'fr'],
    dictionaries: {
        en: { translate: 'Translate', english: 'English', french: 'French', printReceipt: 'Print Receipt', 'menu.ai_employer': 'AI General Manager', 'menu.ai_employee': 'AI Assistant' },
        fr: { translate: 'Traduire', english: 'Anglais', french: 'Français', printReceipt: 'Imprimer le reçu' }
    },
    phrases: {
        fr: { 'Dashboard':'Tableau de bord','Workflow Tutorial':'Guide de travail','Inventory':'Inventaire','New Receipt':'Nouveau reçu','Create receipt':'Créer le reçu','Cancel':'Annuler','Save':'Enregistrer','Create':'Créer','Search':'Rechercher','Refresh':'Actualiser','Salary':'Salaires','Generate salaries':'Générer les salaires','Pay all outstanding':'Payer les soldes','Attendance':'Présence','Employee':'Employé','Branch':'Agence','Warehouse':'Entrepôt','Store':'Magasin','Quantity':'Quantité','Price per piece':'Prix par pièce','Price per carton':'Prix par carton','Payment':'Paiement','Submit':'Envoyer','Approve':'Approuver','Reject':'Refuser','Complete':'Terminer' }
    },
    menuLabels: {
        en: { dashboard:'Dashboard', tutorial:'Workflow Tutorial', ai_employer:'AI General Manager', ai_employee:'AI Assistant', 'branch-detail':'Branches & Warehouses', 'employees-by-branch':'Employees by Branch', branches:'Branches', warehouses:'Warehouses', subscription:'Subscription', inventory:'Inventory', withdrawals:'Withdrawals', 'manager-approvals':'Approvals', receipts:'Receipts', 'receipt-service':'Receipt Serving', 'unserved-receipts':'Unserved Receipts', 'low-stock':'Low Stock', accounting:'Accounting', attendance:'Attendance', leave:'Leave & Late Requests', salary:'Salary', users:'Users & Roles', permissions:'Permissions', support:'Support Centre', settings:'Settings', policies:'Policies & Certificates' },
        fr: { dashboard:'Tableau de bord', tutorial:'Guide de travail', 'branch-detail':'Branches et entrepôts', 'employees-by-branch':'Employés par branche', branches:'Branches', warehouses:'Entrepôts', subscription:'Abonnement', inventory:'Inventaire', withdrawals:'Transferts', 'manager-approvals':'Approbations', receipts:'Reçus', 'receipt-service':'Service des reçus', 'unserved-receipts':'Reçus non servis', 'low-stock':'Stock faible', accounting:'Comptabilité', attendance:'Présence', leave:'Congés et retards', salary:'Salaires', users:'Utilisateurs et rôles', permissions:'Permissions', support:'Assistance', settings:'Paramètres', policies:'Politiques et certificats' }
    },
    t(key) {
        const raw = String(key || ''); const page = raw.startsWith('menu.') ? raw.slice(5) : raw;
        return this.dictionaries[this.language]?.[raw] || this.dictionaries[this.language]?.[page] || this.menuLabels[this.language]?.[page] || this.dictionaries.en[raw] || this.dictionaries.en[page] || this.menuLabels.en[page] || page;
    },
    setLanguage(language, options = {}) {
        this.language = this.supportedLanguages.includes(language) ? language : 'en';
        localStorage.setItem('sgp-language', this.language);
        document.documentElement.lang = this.language;
        document.querySelectorAll('[data-i18n]').forEach(el => { el.textContent = this.t(el.dataset.i18n); });
        const select = document.getElementById('language-switcher'); if (select) select.value = this.language;
        this.translateVisibleText();
        window.dispatchEvent(new CustomEvent('sgp:languageChanged', { detail: { language: this.language } }));
        if (options.persist !== false && auth.token && auth.user) {
            fetch(`${CONFIG.API_BASE_URL}/auth/profile`, { method: 'PUT', credentials: 'include', headers: auth.getAuthHeaders(), body: JSON.stringify({ firstName: auth.user.firstName, lastName: auth.user.lastName, email: auth.user.email, phone: auth.user.phone, preferredLanguage: this.language }) })
                .then(response => response.ok ? response.json() : null)
                .then(result => { if (result?.user) { auth.user = result.user; localStorage.setItem(CONFIG.STORAGE_KEYS.USER, JSON.stringify(auth.user)); } }).catch(() => {});
        }
    },
    translateVisibleText() {
        const translations = {};
        const current = this.dictionaries[this.language] || {};
        const fallback = this.dictionaries.en || {};
        Object.entries(current).forEach(([key, value]) => { if (!key.startsWith('menu.') && typeof value === 'string') translations[key] = value; });
        Object.entries(fallback).forEach(([key, value]) => { if (!key.startsWith('menu.') && typeof value === 'string' && translations[key] === undefined) translations[key] = value; });
        const labels = this.menuLabels[this.language] || {};
        Object.entries(labels).forEach(([key, value]) => { if (typeof value === 'string') translations[value] = value; });
        const menuFallback = this.menuLabels.en || {};
        Object.entries(menuFallback).forEach(([key, value]) => { if (typeof value === 'string') translations[value] = this.t(`menu.${key}`); });
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(node => {
            const parent = node.parentElement;
            if (!parent || ['SCRIPT', 'STYLE', 'TEXTAREA'].includes(parent.tagName) || parent.closest('[data-i18n-ignore]')) return;
            const trimmed = node.nodeValue.trim(); if (!trimmed) return;
            const translated = translations[trimmed];
            if (translated && translated !== trimmed) node.nodeValue = node.nodeValue.replace(trimmed, translated);
        });
    },
    async init() {
        try {
            const response = await fetch(`${CONFIG.API_BASE_URL}/company/languages`, { headers: auth.getAuthHeaders() });
            const result = await response.json();
            this.supportedLanguages = [...new Set(result.supportedLanguages || ['en', 'fr'])];
            this.language = auth.user?.preferredLanguage || localStorage.getItem('sgp-language') || result.defaultLanguage || 'en';
            for (const language of this.supportedLanguages) {
                if (!this.dictionaries[language]) this.dictionaries[language] = {};
                Object.assign(this.dictionaries[language], result.translations?.[language] || {});
            }
            const select = document.getElementById('language-switcher');
            if (select) select.innerHTML = this.supportedLanguages.map(code => `<option value="${code}">${code.toUpperCase()}</option>`).join('');
            for (const [language, phrases] of Object.entries(this.phrases)) {
                if (!this.dictionaries[language]) this.dictionaries[language] = {};
                Object.assign(this.dictionaries[language], phrases);
                Object.assign(this.dictionaries[language], result.translations?.[language] || {});
            }
        } catch (error) { console.warn('Language dictionary could not be loaded:', error.message); }
        this.setLanguage(this.language, { persist: false });
    }
};
window.i18n = i18n;
