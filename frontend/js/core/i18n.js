/* StockGuardPro UI internationalization. Business logic remains language-neutral. */
const i18n = {
    language: 'en', supportedLanguages: ['en', 'fr'], _observer: null,
    dictionaries: {
        en: { translate: 'Translate', english: 'English', french: 'French', printReceipt: 'Print Receipt', 'menu.ai_employer': 'AI General Manager', 'menu.ai_employee': 'AI Assistant' },
        fr: { translate: 'Traduire', english: 'Anglais', french: 'Français', printReceipt: 'Imprimer le reçu', 'menu.ai_employer': 'Directeur général IA', 'menu.ai_employee': 'Assistant IA' }
    },
    phrases: { fr: {
        'Dashboard':'Tableau de bord','Workflow Tutorial':'Guide de travail','Inventory':'Inventaire','New Receipt':'Nouveau reçu','Create receipt':'Créer le reçu','Cancel':'Annuler','Save':'Enregistrer','Create':'Créer','Edit':'Modifier','Delete':'Supprimer','Restore':'Restaurer','Search':'Rechercher','Refresh':'Actualiser','Filter':'Filtrer','Clear':'Effacer','Close':'Fermer','Back':'Retour','Next':'Suivant','Previous':'Précédent','Submit':'Envoyer','Confirm':'Confirmer','Approve':'Approuver','Reject':'Refuser','Complete':'Terminer','Pending':'En attente','Active':'Actif','Inactive':'Inactif','Status':'Statut','Actions':'Actions','Details':'Détails','Name':'Nom','Email':'E-mail','Phone':'Téléphone','Address':'Adresse','Date':'Date','Time':'Heure','Description':'Description','Employee':'Employé','Employees':'Employés','Employer':'Employeur','Branch':'Agence','Branches':'Agences','Warehouse':'Entrepôt','Warehouses':'Entrepôts','Store':'Magasin','Quantity':'Quantité','Price':'Prix','Price per piece':'Prix par pièce','Price per carton':'Prix par carton','Total':'Total','Subtotal':'Sous-total','Discount':'Remise','Tax':'Taxe','Payment':'Paiement','Cash':'Espèces','Credit':'Crédit','Bank':'Banque','Mobile Money':'Mobile Money','Sales':'Ventes','Sale':'Vente','Purchases':'Achats','Purchase':'Achat','Receipts':'Reçus','Accounting':'Comptabilité','Attendance':'Présence','Leave':'Congés','Salary':'Salaires','Generate salaries':'Générer les salaires','Pay all outstanding':'Payer tous les soldes','Users':'Utilisateurs','Roles':'Rôles','Permissions':'Permissions','Settings':'Paramètres','Support Centre':'Centre d’assistance','Policies & Certificates':'Politiques et certificats','Low Stock':'Stock faible','Stock Operations':'Opérations de stock','Browse Items':'Parcourir les articles','Branches & Warehouses':'Agences et entrepôts','Employees by Branch':'Employés par agence','Leave & Late Requests':'Congés et retards','Manager Approvals':'Approbations du responsable','Subscription':'Abonnement','Withdrawals':'Transferts','No data found':'Aucune donnée trouvée','No records found':'Aucun enregistrement trouvé','Loading…':'Chargement…','Loading...':'Chargement…','Something went wrong':'Une erreur est survenue','Access Denied':'Accès refusé','No permission':'Permission insuffisante','Page Not Found':'Page introuvable','Required':'Obligatoire','Yes':'Oui','No':'Non','Print':'Imprimer','Download':'Télécharger','Export':'Exporter','Import':'Importer','Language':'Langue','English':'Anglais','French':'Français'
    } },
    menuLabels: {
        en: { dashboard:'Dashboard', tutorial:'Workflow Tutorial', ai_employer:'AI General Manager', ai_employee:'AI Assistant', 'branch-detail':'Branches & Warehouses', 'employees-by-branch':'Employees by Branch', branches:'Branches', warehouses:'Warehouses', subscription:'Subscription', inventory:'Inventory', withdrawals:'Withdrawals', 'manager-approvals':'Approvals', receipts:'Receipts', 'low-stock':'Low Stock', accounting:'Accounting', attendance:'Attendance', leave:'Leave & Late Requests', salary:'Salary', users:'Users & Roles', permissions:'Permissions', support:'Support Centre', settings:'Settings', policies:'Policies & Certificates' },
        fr: { dashboard:'Tableau de bord', tutorial:'Guide de travail', ai_employer:'Directeur général IA', ai_employee:'Assistant IA', 'branch-detail':'Agences et entrepôts', 'employees-by-branch':'Employés par agence', branches:'Agences', warehouses:'Entrepôts', subscription:'Abonnement', inventory:'Inventaire', withdrawals:'Transferts', 'manager-approvals':'Approbations', receipts:'Reçus', 'low-stock':'Stock faible', accounting:'Comptabilité', attendance:'Présence', leave:'Congés et retards', salary:'Salaires', users:'Utilisateurs et rôles', permissions:'Permissions', support:'Assistance', settings:'Paramètres', policies:'Politiques et certificats' }
    },
    _normalise(value) { return String(value ?? '').replace(/\s+/g, ' ').trim(); },
    _lookup(dictionary, key) { if (!dictionary) return undefined; if (typeof dictionary[key] === 'string') return dictionary[key]; return String(key).split('.').reduce((value, part) => value && typeof value === 'object' ? value[part] : undefined, dictionary); },
    t(key, variables = {}) {
        const raw = String(key ?? ''), page = raw.startsWith('menu.') ? raw.slice(5) : raw;
        const value = this._lookup(this.dictionaries[this.language], raw) ?? this._lookup(this.dictionaries[this.language], page) ?? this._lookup(this.menuLabels[this.language], page) ?? this._lookup(this.dictionaries.en, raw) ?? this._lookup(this.dictionaries.en, page) ?? this._lookup(this.menuLabels.en, page) ?? raw;
        return String(value).replace(/\{(\w+)\}/g, (_, name) => variables[name] === undefined ? `{${name}}` : String(variables[name]));
    },
    _phraseMap() { const map = {}; Object.assign(map, this.phrases[this.language] || {}); return map; },
    _remember(element, attribute) { const marker = `data-i18n-original-${attribute}`; if (!element.hasAttribute(marker)) element.setAttribute(marker, element.getAttribute(attribute) || ''); return element.getAttribute(marker); },
    _translateElement(element) {
        if (!(element instanceof Element) || element.closest('[data-i18n-ignore]')) return;
        const key = element.getAttribute('data-i18n'); if (key) element.textContent = this.t(key);
        const htmlKey = element.getAttribute('data-i18n-html'); if (htmlKey) element.innerHTML = this.t(htmlKey);
        for (const attribute of ['placeholder', 'title', 'aria-label']) { const attributeKey = element.getAttribute(`data-i18n-${attribute}`); if (attributeKey) element.setAttribute(attribute, this.t(attributeKey)); }
    },
    translateVisibleText() {
        if (typeof document === 'undefined' || !document.body) return;
        const phraseMap = this._phraseMap();
        document.querySelectorAll('[data-i18n], [data-i18n-html], [data-i18n-placeholder], [data-i18n-title], [data-i18n-aria-label]').forEach(element => this._translateElement(element));
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT), nodes = []; while (walker.nextNode()) nodes.push(walker.currentNode);
        nodes.forEach(node => {
            const parent = node.parentElement; if (!parent || ['SCRIPT','STYLE','TEXTAREA','OPTION'].includes(parent.tagName) || parent.closest('[data-i18n-ignore], [data-i18n]')) return;
            const original = node.hasAttribute('data-i18n-original-text') ? node.getAttribute('data-i18n-original-text') : node.nodeValue; if (!node.hasAttribute('data-i18n-original-text')) node.setAttribute('data-i18n-original-text', original);
            const trimmed = this._normalise(original); if (!trimmed) return;
            const translated = phraseMap[trimmed] || (this.language === 'en' ? trimmed : this.t(trimmed));
            if (translated !== trimmed) node.nodeValue = node.nodeValue.replace(this._normalise(node.nodeValue), translated); else if (this.language === 'en') node.nodeValue = original;
        });
        document.querySelectorAll('input, textarea, [title], [aria-label]').forEach(element => {
            if (element.closest('[data-i18n-ignore]')) return;
            for (const attribute of ['placeholder', 'title', 'aria-label']) { if (!element.hasAttribute(attribute)) continue; const original = this._remember(element, attribute); const translated = phraseMap[this._normalise(original)] || (this.language === 'en' ? original : this.t(original)); element.setAttribute(attribute, translated || original); }
        });
    },
    setLanguage(language, options = {}) {
        const requested = String(language || '').toLowerCase(); this.language = this.supportedLanguages.includes(requested) ? requested : 'en'; localStorage.setItem('sgp-language', this.language); document.documentElement.lang = this.language; this.translateVisibleText();
        const select = document.getElementById('language-switcher'); if (select) select.value = this.language; window.dispatchEvent(new CustomEvent('sgp:languageChanged', { detail: { language: this.language } }));
        if (options.persist !== false && window.auth?.token && auth.user) fetch(`${CONFIG.API_BASE_URL}/auth/profile`, { method:'PUT', credentials:'include', headers:auth.getAuthHeaders(), body:JSON.stringify({ firstName:auth.user.firstName,lastName:auth.user.lastName,email:auth.user.email,phone:auth.user.phone,preferredLanguage:this.language }) }).then(r => r.ok ? r.json() : null).then(result => { if (result?.user) { auth.user=result.user; localStorage.setItem(CONFIG.STORAGE_KEYS.USER, JSON.stringify(auth.user)); } }).catch(() => {});
    },
    async init() {
        try {
            const response = await fetch(`${CONFIG.API_BASE_URL}/company/languages`, { headers:window.auth?.getAuthHeaders?.() || {} }), result = await response.json(); this.supportedLanguages=[...new Set(result.supportedLanguages || ['en','fr'])]; this.language=String(window.auth?.user?.preferredLanguage || localStorage.getItem('sgp-language') || result.defaultLanguage || 'en').toLowerCase();
            for (const language of this.supportedLanguages) { if (!this.dictionaries[language]) this.dictionaries[language]={}; Object.assign(this.dictionaries[language], result.translations?.[language] || {}); }
            for (const [language, phrases] of Object.entries(this.phrases)) { if (!this.dictionaries[language]) this.dictionaries[language]={}; Object.assign(this.dictionaries[language], phrases); Object.assign(this.dictionaries[language], result.translations?.[language] || {}); }
        } catch (error) { console.warn('Language dictionary could not be loaded:', error.message); }
        const select=document.getElementById('language-switcher'); if (select) select.innerHTML=this.supportedLanguages.map(code => `<option value="${code}">${code.toUpperCase()}</option>`).join(''); this.setLanguage(this.language,{persist:false});
        if (!this._observer && typeof MutationObserver !== 'undefined' && document.body) { this._observer=new MutationObserver(() => this.translateVisibleText()); this._observer.observe(document.body,{childList:true,subtree:true}); }
    }
};
window.i18n = i18n;
