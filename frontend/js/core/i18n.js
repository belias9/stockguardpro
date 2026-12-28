// Local, offline-capable UI translations. English source text remains the fallback.
const i18n = {
    language: 'en',
    supportedLanguages: ['en', 'fr'],
    dictionaries: {
        en: { translate: 'Translate', english: 'English', french: 'French', printReceipt: 'Print Receipt', 'menu.ai_employer': 'AI General Manager', 'menu.ai_employee': 'AI Assistant' },
        fr: { translate: 'Traduire', english: 'Anglais', french: 'Français', printReceipt: 'Imprimer le reçu' }
    },
    menuLabels: {
        en: { dashboard:'Dashboard', tutorial:'Workflow Tutorial', ai_employer:'AI General Manager', ai_employee:'AI Assistant', 'branch-detail':'Branches & Warehouses', 'employees-by-branch':'Employees by Branch', branches:'Branches', warehouses:'Warehouses', subscription:'Subscription', inventory:'Inventory', withdrawals:'Withdrawals', 'manager-approvals':'Approvals', receipts:'Receipts', 'receipt-service':'Receipt Serving', 'unserved-receipts':'Unserved Receipts', 'low-stock':'Low Stock', accounting:'Accounting', attendance:'Attendance', leave:'Leave & Late Requests', salary:'Salary', users:'Users & Roles', permissions:'Permissions', support:'Support Centre', settings:'Settings', policies:'Policies & Certificates' },
        fr: { dashboard:'Tableau de bord', tutorial:'Guide des procédures', ai_employer:'Directeur général IA', ai_employee:'Assistant IA', 'branch-detail':'Agences et entrepôts', 'employees-by-branch':'Employés par agence', branches:'Agences', warehouses:'Entrepôts', subscription:'Abonnement', inventory:'Stock', withdrawals:'Sorties de stock', 'manager-approvals':'Approbations', receipts:'Reçus', 'receipt-service':'Traitement des reçus', 'unserved-receipts':'Reçus non servis', 'low-stock':'Stock faible', accounting:'Comptabilité', attendance:'Présence', leave:'Congés et retards', salary:'Salaires', users:'Utilisateurs et rôles', permissions:'Autorisations', support:'Assistance', settings:'Paramètres', policies:'Règles et certificats' }
    },
    _textSources: new WeakMap(),
    _attributeSources: new WeakMap(),
    _observer: null,
    _dialogTranslationInstalled: false,

    t(key) {
        const raw = String(key ?? '');
        const page = raw.startsWith('menu.') ? raw.slice(5) : raw;
        return this.dictionaries[this.language]?.[raw]
            || this.dictionaries[this.language]?.[page]
            || this.menuLabels[this.language]?.[page]
            || this.dictionaries.en?.[raw]
            || this.dictionaries.en?.[page]
            || this.menuLabels.en?.[page]
            || page;
    },

    translateText(value) {
        const source = String(value ?? '');
        if (!source || this.language === 'en') return source;
        const trimmed = source.trim();
        if (!trimmed) return source;
        let translated = this.dictionaries[this.language]?.[trimmed];
        if (!translated) {
            const menuEntry = Object.entries(this.menuLabels.en || {}).find(([, label]) => label === trimmed);
            if (menuEntry) translated = this.menuLabels[this.language]?.[menuEntry[0]];
        }
        if (!translated) translated = this._translateTemplate(trimmed);
        if (!translated) return source;
        const start = source.indexOf(trimmed);
        return start < 0 ? translated : source.slice(0, start) + translated + source.slice(start + trimmed.length);
    },

    _translateTemplate(text) {
        if (this.language !== 'fr') return null;
        const roleWorkflow = text.match(/^(.+?) workflow$/i);
        if (roleWorkflow) return `${this.translateText(roleWorkflow[1])} — procédure`;
        const slide = text.match(/^Slide (\d+) of (\d+)$/i);
        if (slide) return `Diapositive ${slide[1]} sur ${slide[2]}`;
        const openPage = text.match(/^Open (.+)$/i);
        if (openPage) {
            const pageName = openPage[1].replace(/\s*\(if authorized\)$/i, '');
            const translated = this.translateText(pageName);
            if (translated !== pageName) return `Ouvrir ${translated}${/\(if authorized\)$/i.test(openPage[1]) ? ' (si autorisé)' : ''}`;
        }
        const assigned = text.match(/^Assigned to (.+)$/i);
        if (assigned) return `Attribué à ${assigned[1]}`;
        const served = text.match(/^Served by (.+)$/i);
        if (served) return `Servi par ${served[1]}`;
        const collected = text.match(/^Collected by (.+)$/i);
        if (collected) return `Récupéré par ${collected[1]}`;
        const receiptAssigned = text.match(/^Receipt (.+) was assigned to you to serve\.$/i);
        if (receiptAssigned) return `Le reçu ${receiptAssigned[1]} vous a été attribué pour le service.`;
        const receiptServed = text.match(/^Confirm that (.+) has been served\?$/i);
        if (receiptServed) return `Confirmez que le reçu ${receiptServed[1]} a été servi ?`;
        const receiptDone = text.match(/^(.+) is now marked served\.$/i);
        if (receiptDone) return `Le reçu ${receiptDone[1]} est maintenant marqué comme servi.`;
        const pickedUp = text.match(/^Collected by (.+)\.$/i);
        if (pickedUp) return `Retiré par ${pickedUp[1]}.`;
        const noResults = text.match(/^No (.+) for this date\.?$/i);
        if (noResults) return `Aucun(e) ${noResults[1]} à cette date.`;
        return null;
    },

    _translateNode(node) {
        const previous = this._textSources.get(node);
        const current = node.nodeValue;
        const source = previous && current === previous.translated ? previous.source : current;
        const translated = this.translateText(source);
        this._textSources.set(node, { source, translated });
        if (current !== translated) node.nodeValue = translated;
    },

    _translateAttributes(element) {
        if (!(element instanceof Element)) return;
        const names = ['placeholder', 'title', 'aria-label', 'alt'];
        if (['BUTTON', 'INPUT'].includes(element.tagName) && ['button', 'submit', 'reset'].includes(String(element.type || '').toLowerCase())) names.push('value');
        let sources = this._attributeSources.get(element);
        if (!sources) { sources = new Map(); this._attributeSources.set(element, sources); }
        names.forEach(name => {
            if (!element.hasAttribute(name)) return;
            const current = element.getAttribute(name);
            const previous = sources.get(name);
            const source = previous && current === previous.translated ? previous.source : current;
            const translated = this.translateText(source);
            sources.set(name, { source, translated });
            if (current !== translated) element.setAttribute(name, translated);
        });
    },

    translateVisibleText(root = document.body) {
        if (!root || typeof document === 'undefined') return;
        if (root.nodeType === Node.TEXT_NODE) {
            const parent = root.parentElement;
            if (parent && !parent.closest('[data-i18n-ignore], [contenteditable="true"]') && !['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE'].includes(parent.tagName)) this._translateNode(root);
            return;
        }
        const elements = root.nodeType === Node.ELEMENT_NODE ? [root, ...root.querySelectorAll('*')] : [...root.querySelectorAll('*')];
        elements.forEach(element => this._translateAttributes(element));
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        const nodes = [];
        while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(node => {
            const parent = node.parentElement;
            if (!parent || parent.closest('[data-i18n-ignore], [contenteditable="true"]') || ['SCRIPT', 'STYLE', 'TEXTAREA', 'CODE', 'PRE'].includes(parent.tagName)) return;
            this._translateNode(node);
        });
    },

    _watchDynamicContent() {
        if (this._observer || typeof MutationObserver === 'undefined' || !document.body) return;
        this._observer = new MutationObserver(records => {
            if (this.language === 'en') return;
            records.forEach(record => {
                if (record.type === 'characterData') this._translateNode(record.target);
                if (record.type === 'attributes') this._translateAttributes(record.target);
                record.addedNodes?.forEach(node => {
                    if (node.nodeType === Node.ELEMENT_NODE || node.nodeType === Node.TEXT_NODE) this.translateVisibleText(node);
                });
            });
        });
        this._observer.observe(document.body, { childList: true, subtree: true, characterData: true, attributes: true, attributeFilter: ['placeholder', 'title', 'aria-label', 'alt', 'value'] });
    },

    _installDialogTranslations() {
        if (this._dialogTranslationInstalled || typeof window === 'undefined') return;
        const nativeAlert = window.alert.bind(window);
        const nativeConfirm = window.confirm.bind(window);
        const nativePrompt = window.prompt.bind(window);
        window.alert = message => nativeAlert(this.translateText(message));
        window.confirm = message => nativeConfirm(this.translateText(message));
        window.prompt = (message, value) => nativePrompt(this.translateText(message), value);
        this._dialogTranslationInstalled = true;
    },

    setLanguage(language, options = {}) {
        this.language = this.supportedLanguages.includes(language) ? language : 'en';
        localStorage.setItem('sgp-language', this.language);
        document.documentElement.lang = this.language;
        document.querySelectorAll('[data-i18n]').forEach(element => { element.textContent = this.t(element.dataset.i18n); });
        const select = document.getElementById('language-switcher');
        if (select) select.value = this.language;
        const loginSelect = document.getElementById('login-language-switcher');
        if (loginSelect) loginSelect.value = this.language;
        const platformLoginSelect = document.getElementById('platform-login-language-switcher');
        if (platformLoginSelect) platformLoginSelect.value = this.language;
        this.translateVisibleText();
        this._watchDynamicContent();
        this._installDialogTranslations();
        window.dispatchEvent(new CustomEvent('sgp:languageChanged', { detail: { language: this.language } }));
        if (options.persist !== false && auth.token && auth.user) {
            fetch(`${CONFIG.API_BASE_URL}/auth/profile`, { method: 'PUT', credentials: 'include', headers: auth.getAuthHeaders(), body: JSON.stringify({ firstName: auth.user.firstName, lastName: auth.user.lastName, email: auth.user.email, phone: auth.user.phone, preferredLanguage: this.language }) })
                .then(response => response.ok ? response.json() : null)
                .then(result => { if (result?.user) { auth.user = result.user; localStorage.setItem(CONFIG.STORAGE_KEYS.USER, JSON.stringify(auth.user)); } }).catch(() => {});
        }
    },

    async init() {
        // Install the bundled catalog before asking the server for optional overrides.
        Object.assign(this.dictionaries.fr, window.STOCKGUARD_FR || {});
        try {
            const response = await fetch(`${CONFIG.API_BASE_URL}/company/languages`, { headers: auth.getAuthHeaders() });
            if (!response.ok) throw new Error(`HTTP ${response.status}`);
            const result = await response.json();
            this.supportedLanguages = [...new Set(['en', 'fr', ...(result.supportedLanguages || [])])];
            this.language = auth.user?.preferredLanguage || localStorage.getItem('sgp-language') || result.defaultLanguage || 'en';
            for (const language of this.supportedLanguages) {
                if (!this.dictionaries[language]) this.dictionaries[language] = {};
                Object.assign(this.dictionaries[language], result.translations?.[language] || {});
            }
            const select = document.getElementById('language-switcher');
            if (select) select.innerHTML = this.supportedLanguages.map(code => `<option value="${code}">${code.toUpperCase()}</option>`).join('');
        } catch (error) {
            console.warn('Using bundled offline language translations:', error.message);
            this.language = auth.user?.preferredLanguage || localStorage.getItem('sgp-language') || 'en';
        }
        this.setLanguage(this.language, { persist: false });
    }
};
window.i18n = i18n;
