class StockGuardProApp {
    async init() {
    if ('serviceWorker' in navigator && window.location.protocol === 'https:') navigator.serviceWorker.register('/sw.js').catch(err => console.warn('PWA registration unavailable:', err.message));
    if (window.i18n) window.i18n.setLanguage(localStorage.getItem('sgp-language') || 'en', { persist: false });
    // Handle special hash routes for auth
    const hash = window.location.hash;
    if (hash.startsWith('#reset-password/') || hash.startsWith('#verify-email/')) {
        await this.handleAuthHashRoute(hash);
        return;
    }
    
    const hasSession = auth.init();

        await partials.inject('loading-screen', 'loading');
        await partials.inject('login-screen', 'login/shell');
        await partials.inject('company-login-step', 'login/company-step');
        await partials.inject('user-login-step', 'login/user-step');
        await partials.inject('register-step', 'login/register-step');
    
        await partials.inject('forgot-password-step', 'login/forgot-password-step');
        await partials.inject('reset-password-step', 'login/reset-password-step');

        setTimeout(async () => {
            document.getElementById('loading-screen').classList.add('hidden');
            if (hasSession) await this.showDashboard();
            else this.showLogin();
        }, 800);

        this.setupLoginListeners();
    }

    async handleAuthHashRoute(hash) {
    await partials.inject('loading-screen', 'loading');
    await partials.inject('login-screen', 'login/shell');
    
    document.getElementById('loading-screen').classList.add('hidden');
    document.getElementById('login-screen').classList.remove('hidden');
    
    if (hash.startsWith('#reset-password/')) {
        await partials.inject('company-login-step', 'login/reset-password-step');
        document.getElementById('company-login-step').classList.remove('hidden');
        this.setupLoginListeners();
    } else if (hash.startsWith('#verify-email/')) {
        const token = hash.replace('#verify-email/', '');
        try {
            const res = await authApi.verifyEmail(token);
            ui.showToast('success', 'Verified', res.message);
        } catch (err) {
            ui.showToast('error', 'Error', err.message);
        }
        window.location.hash = '';
        setTimeout(() => window.location.reload(), 2000);
    }
    }
        
    

    setupLoginListeners() {
        document.getElementById('company-login-form')?.addEventListener('submit', e => {
            e.preventDefault(); this.handleCompanyLogin();
        });
        document.getElementById('user-login-form')?.addEventListener('submit', e => {
            e.preventDefault(); this.handleUserLogin();
        });
        document.getElementById('register-form')?.addEventListener('submit', e => {
            e.preventDefault(); this.handleRegister();
        });
        this.setupRegistrationPasswordControls();
        document.getElementById('back-to-company')?.addEventListener('click', () => {
            document.getElementById('user-login-step').classList.add('hidden');
            document.getElementById('company-login-step').classList.remove('hidden');
        });
        document.getElementById('show-register')?.addEventListener('click', e => {
            e.preventDefault();
            document.getElementById('company-login-step').classList.add('hidden');
            document.getElementById('register-step').classList.remove('hidden');
        });
        document.getElementById('back-to-login')?.addEventListener('click', () => {
            document.getElementById('register-step').classList.add('hidden');
            document.getElementById('company-login-step').classList.remove('hidden');
        });

        // Forgot password
        document.getElementById('forgot-form')?.addEventListener('submit', async (e) => {
        e.preventDefault();
        const email = document.getElementById('forgot-email').value;
        try {
            const res = await authApi.forgotPassword(email);
            ui.showToast('success', 'Sent', res.message);
            document.getElementById('forgot-password-step').classList.add('hidden');
            document.getElementById('user-login-step').classList.remove('hidden');
        } catch (err) {
            ui.showToast('error', 'Error', err.message);
        }
        });

        // Back from forgot to user login
        document.getElementById('back-to-user-login')?.addEventListener('click', () => {
            document.getElementById('forgot-password-step').classList.add('hidden');
            document.getElementById('user-login-step').classList.remove('hidden');
        });

        // Reset password form
        document.getElementById('reset-form')?.addEventListener('submit', async (e) => {
            e.preventDefault();
            const newPass = document.getElementById('reset-new-password').value;
            const confirmPass = document.getElementById('reset-confirm-password').value;
            const statusEl = document.getElementById('reset-status');
            
            if (newPass !== confirmPass) {
                statusEl.innerHTML = '<p class="text-danger">Passwords do not match</p>';
                return;
            }
            
            const token = window.location.hash.replace('#reset-password/', '');
            try {
                const res = await authApi.resetPassword(token, newPass);
                statusEl.innerHTML = '<p class="text-success">' + res.message + '</p>';
                setTimeout(() => {
                    window.location.hash = '';
                    window.location.reload();
                }, 2000);
            } catch (err) {
                statusEl.innerHTML = '<p class="text-danger">' + err.message + '</p>';
            }
        });
        document.getElementById('forgot-password-link')?.addEventListener('click', (e) => {
        e.preventDefault();
        document.getElementById('user-login-step').classList.add('hidden');
        document.getElementById('forgot-password-step').classList.remove('hidden');
        });
    }

    setupRegistrationPasswordControls() {
        const password = document.getElementById('reg-password');
        const confirmation = document.getElementById('reg-confirm-password');
        if (!password || !confirmation) return;
        const toggleVisibility = (input, button) => {
            const visible = input.type === 'text';
            input.type = visible ? 'password' : 'text';
            const label = input.id === 'reg-password' ? 'password' : 'confirmation password';
            button.setAttribute('aria-label', `${visible ? 'Show' : 'Hide'} ${label}`);
            button.setAttribute('aria-pressed', String(!visible));
            button.querySelector('i')?.classList.toggle('fa-eye', visible);
            button.querySelector('i')?.classList.toggle('fa-eye-slash', !visible);
        };
        document.getElementById('toggle-reg-password')?.addEventListener('click', event => toggleVisibility(password, event.currentTarget));
        document.getElementById('toggle-reg-confirm-password')?.addEventListener('click', event => toggleVisibility(confirmation, event.currentTarget));
        const updateStrength = () => {
            const value = password.value;
            const checks = [value.length >= 8, /[a-z]/.test(value), /[A-Z]/.test(value), /\d/.test(value), /[^A-Za-z0-9]/.test(value)];
            const score = checks.filter(Boolean).length;
            const strength = score <= 2 ? 'Weak' : score <= 3 ? 'Fair' : score === 4 ? 'Good' : 'Strong';
            const strengthEl = document.getElementById('reg-password-strength');
            strengthEl.textContent = value ? `Password strength: ${strength}` : '';
            strengthEl.className = `password-strength ${value ? `password-strength-${strength.toLowerCase()}` : ''}`;
        };
        const updateMatch = () => {
            const matchEl = document.getElementById('reg-password-match');
            if (!confirmation.value) { matchEl.textContent = ''; matchEl.className = 'password-match'; return; }
            const matches = password.value === confirmation.value;
            matchEl.textContent = matches ? 'Passwords match' : 'Passwords do not match';
            matchEl.className = `password-match ${matches ? 'password-match-success' : 'password-match-error'}`;
            confirmation.setCustomValidity(matches ? '' : 'Passwords do not match');
        };
        password.addEventListener('input', () => { updateStrength(); updateMatch(); });
        confirmation.addEventListener('input', updateMatch);
    }

    async handleCompanyLogin() {
        const name = document.getElementById('company-name').value;
        const password = document.getElementById('company-password').value;
        const res = await auth.companyLogin(name, password);
        if (res.success) {
            document.getElementById('company-login-step').classList.add('hidden');
            document.getElementById('user-login-step').classList.remove('hidden');
            document.querySelector('#selected-company-display span').textContent = res.company.name;
            const brandTitle = document.getElementById('login-brand-title');
            if (brandTitle) brandTitle.textContent = `${res.company.name} · StockGuardPro`;
        } else {
            ui.showToast('error', 'Login Failed', res.error);
        }
    }

    async handleUserLogin() {
        const email = document.getElementById('user-email').value;
        const password = document.getElementById('user-password').value;
        const res = await auth.userLogin(email, password);
        if (res.success) await this.showDashboard();
        else ui.showToast('error', 'Login Failed', res.error);
    }

    async handleRegister() {
        const password = document.getElementById('reg-password').value;
        const confirmation = document.getElementById('reg-confirm-password').value;
        if (password !== confirmation) {
            document.getElementById('reg-confirm-password').setCustomValidity('Passwords do not match');
            document.getElementById('reg-confirm-password').reportValidity();
            return;
        }
        document.getElementById('reg-confirm-password').setCustomValidity('');
        const data = {
            name: document.getElementById('reg-company-name').value,
            email: document.getElementById('reg-email').value,
            phone: document.getElementById('reg-phone').value,
            password,
            address: { street: document.getElementById('reg-address').value }
        };
        let captchaConfig;
        try { captchaConfig = await auth.captchaConfig(); } catch (error) { return ui.showToast('error', 'Registration unavailable', error.message); }
        if (captchaConfig.enabled) return this.showRegistrationCaptcha(data, captchaConfig.siteKey, captchaConfig.provider);
        await this.submitRegistration(data, '');
    }
    
    showRegistrationCaptcha(data, siteKey, provider = 'recaptcha') {
        if (!siteKey) return ui.showToast('error', 'CAPTCHA unavailable', 'The public CAPTCHA site key is not configured.');
        ui.showModal('Confirm you are human', '<p>Complete the CAPTCHA, then press OK to continue.</p><div id="registration-hcaptcha"></div>', '<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-primary" id="registration-captcha-ok" disabled>OK</button>');
        let captchaToken = '';
        const continueButton = () => document.getElementById('registration-captcha-ok');
        const render = () => { const captcha = provider === 'recaptcha' ? window.grecaptcha : window.hcaptcha; if (!captcha || !document.getElementById('registration-hcaptcha')) return; captcha.render('registration-hcaptcha', { sitekey: siteKey, callback: token => { captchaToken = token; if (continueButton()) continueButton().disabled = false; }, 'expired-callback': () => { captchaToken = ''; if (continueButton()) continueButton().disabled = true; ui.showToast('warning', 'CAPTCHA expired', 'Please complete the CAPTCHA again.'); }, 'error-callback': () => { captchaToken = ''; if (continueButton()) continueButton().disabled = true; ui.showToast('error', 'CAPTCHA error', 'Please try the CAPTCHA again.'); } }); };
        continueButton()?.addEventListener('click', () => { if (!captchaToken) return; continueButton().disabled = true; this.submitRegistration(data, captchaToken); });
        const api = provider === 'recaptcha' ? window.grecaptcha : window.hcaptcha;
        if (api) return render();
        const script = document.querySelector('script[data-captcha-sdk]');
        if (script) { script.addEventListener('load', render, { once: true }); return; }
        const newScript = document.createElement('script'); newScript.src = provider === 'recaptcha' ? 'https://www.google.com/recaptcha/api.js?render=explicit' : 'https://js.hcaptcha.com/1/api.js?render=explicit'; newScript.async = true; newScript.defer = true; newScript.dataset.captchaSdk = 'true'; newScript.onload = render; newScript.onerror = () => ui.showToast('error', 'CAPTCHA unavailable', `Could not load ${provider}.`); document.head.appendChild(newScript);
    }

    async submitRegistration(data, captchaToken) {
        const res = await auth.registerCompany({ ...data, captchaToken });
        if (res.success) {
            if (res.data?.verificationRequired) {
                ui.showToast('success', 'Confirm your email', res.data.message || 'Check your inbox before signing in.');
                const email = data.email;
                ui.showModal('Confirm your email', `<p>Enter the 6-digit code sent to <strong>${utils.escapeHtml(email)}</strong>.</p><div class="form-group"><label for="email-verification-code">Email confirmation code</label><input id="email-verification-code" inputmode="numeric" maxlength="6" autocomplete="one-time-code" required></div><p class="text-muted text-sm">The code expires in 15 minutes.</p>`, `<button class="btn btn-secondary" onclick="ui.closeModal()">Cancel</button><button class="btn btn-secondary" id="resend-email-code">Resend code</button><button class="btn btn-primary" id="confirm-email-code">Confirm email</button>`);
                document.getElementById('resend-email-code')?.addEventListener('click', async event => { const button = event.currentTarget; button.disabled = true; try { const resent = await auth.resendEmailCode(email); ui.showToast('success', 'Code requested', resent.message); } catch (error) { ui.showToast('error', 'Could not resend code', error.message); } finally { setTimeout(() => { button.disabled = false; }, 30000); } });
                document.getElementById('confirm-email-code')?.addEventListener('click', async () => { const code = document.getElementById('email-verification-code')?.value.trim(); if (!/^\d{6}$/.test(code)) return ui.showToast('warning', 'Invalid code', 'Enter the 6-digit code from your email.'); try { const verified = await auth.verifyEmailCode(email, code); if (verified.success) { ui.closeModal(); document.getElementById('register-step').classList.add('hidden'); document.getElementById('company-login-step').classList.remove('hidden'); ui.showToast('success', 'Email confirmed', 'You can now sign in.'); } } catch (error) { ui.showToast('error', 'Verification failed', error.message); } });
                return;
            }
            ui.showToast('success', 'Welcome', `${data.name} · StockGuardPro account created`);
            await this.showDashboard();
        } else ui.showToast('error', 'Registration Failed', res.error);
    }

    showLogin() {
        document.getElementById('login-screen').classList.remove('hidden');
        document.getElementById('main-dashboard').classList.add('hidden');
    }

    async showDashboard() {
        await this.loadRuntimeFeatures();
        // Refresh responsibility assignments so a user does not need to log
        // out and back in before the new branch/warehouse appears.
        try {
            const profile = await api.get('/auth/profile');
            if (profile.user) {
                auth.user = { ...auth.user, ...profile.user };
                localStorage.setItem(CONFIG.STORAGE_KEYS.USER, JSON.stringify(auth.user));
            }
        } catch (err) { console.warn('Profile responsibilities could not be refreshed:', err.message); }
        // Hide login, show dashboard
        document.getElementById('login-screen').classList.add('hidden');
        const dash = document.getElementById('main-dashboard');
        dash.classList.remove('hidden');

        // 1. Load shell partials FIRST (as strings)
        const sidebar = await partials.load('layout/sidebar');
        const topbar = await partials.load('layout/topbar');

        // 2. Build shell and INSERT into DOM
        dash.innerHTML = `
            ${sidebar}
            <main class="main-content">
                ${topbar}
                <div id="page-content" class="page-content"></div>
            </main>
        `;

        // 3. NOW all slots exist — safe to set branch switcher
        if (auth.user.role === 'employer') {
            try {
                const branchHtml = await partials.load('layout/branch-switcher');
                const slot = document.getElementById('branch-switcher-slot');
                if (slot) {
                    slot.innerHTML = branchHtml;
                    const switcher = document.getElementById('branch-switcher');
                    if (switcher) switcher.style.display = 'block';

                    const res = await branchesApi.list();
                    this.availableBranches = res.branches || [];
                    const sel = document.getElementById('branch-select');
                    if (sel) {
                        (this.availableBranches || []).forEach(b => {
                            const opt = document.createElement('option');
                            opt.value = b._id;
                            opt.textContent = `${b.name} (${b.code})`;
                            sel.appendChild(opt);
                        });
                        sel.value = auth.selectedBranch?.id || '';
                    }
                }
            } catch (err) {
                console.error('Branch switcher failed:', err);
                // Non-fatal — continue
            }
        }

        // 4. Set user info in sidebar
        document.getElementById('sidebar-user-name').textContent = `${auth.user.firstName} ${auth.user.lastName}`;
        const roleLabel = auth.user.role === 'employer' ? 'Employer' : (auth.user.activeRoles?.map(role => role === 'main_stock' ? 'Main Stock' : role.charAt(0).toUpperCase() + role.slice(1)).join(', ') || 'Employee');
        const responsibilities = [
            ...(auth.user.managedBranches || []).map(branch => `Manager of ${branch.name || branch.code}`),
            ...(auth.user.managedWarehouses || []).map(warehouse => `In charge of ${warehouse.code || warehouse.name}`),
            ...(auth.user.branchDetails?.name ? [`Branch: ${auth.user.branchDetails.name}`] : []),
            ...(auth.user.assignedWarehouses || []).map(warehouse => `Warehouse: ${warehouse.code || warehouse.name}`)
        ];
        document.getElementById('sidebar-user-role').textContent = [roleLabel, ...responsibilities].join(' · ');
        document.getElementById('company-name-display').textContent = auth.company.name;
        try {
            const accessSettings = await api.get('/company/access-settings');
            auth.company.settings = { ...(auth.company.settings || {}), managerAccess: accessSettings.managerAccess || {} };
            localStorage.setItem(CONFIG.STORAGE_KEYS.COMPANY, JSON.stringify(auth.company));
        } catch (err) { console.warn('Manager access settings could not be loaded:', err.message); }
        if (i18n) await i18n.init();
        await this.refreshCompanyBranding();

        // Load inventory-mode state before building navigation so Main Stock
        // cannot keep an already-rendered Inventory link during a live audit.
        if (typeof inventoryModeGuard !== 'undefined') await inventoryModeGuard.refresh();

        // 5. Render sidebar menu
        ui.renderSidebar(resolveMenu(auth.user));
        ui.initSidebar();
        refreshNotificationBadges();

        // 6. Bind shell listeners
        document.getElementById('logout-btn')?.addEventListener('click', () => auth.logout());
        document.getElementById('sidebar-toggle')?.addEventListener('click', () => ui.toggleSidebar());

        document.querySelectorAll('.nav-link').forEach(link => {
            link.addEventListener('click', (e) => {
                e.preventDefault();
                router.navigate(link.dataset.page);
            });
        });

        // 7. Init socket + sync
        initSocket();
        if (typeof syncManager !== 'undefined') syncManager.start();

        // 8. Register pages
        this.registerPages();
        window.addEventListener('sgp:languageChanged', () => {
            ui.renderSidebar(resolveMenu(auth.user));
            if (router.currentPage) router.navigate(router.currentPage);
            setTimeout(() => window.i18n?.translateVisibleText(), 0);
        });

        // 9. Restore the current route after a refresh.
        const requestedPage = window.location.hash.replace(/^#/, '');
        const initialPage = auth.user.mustAcknowledgePolicies ? 'policies' :
            (requestedPage && router.routes[requestedPage] && access.canAccess(requestedPage) ? requestedPage : 'dashboard');
        router.navigate(initialPage);
    }
    async loadRuntimeFeatures() {
        try {
            const response = await fetch(`${CONFIG.API_BASE_URL}/health`, { cache: 'no-store' });
            const result = await response.json();
            if (response.ok && result.features) {
                CONFIG.FEATURES.AI = result.features.ai === true;
                CONFIG.FEATURES.WHATSAPP = result.features.whatsapp === true;
                CONFIG.FEATURES.PAYMENT = result.features.payment === true;
            }
        } catch (err) {
            // Fail closed: disabled modules must not appear when availability
            // cannot be confirmed from the active backend.
            CONFIG.FEATURES.AI = false;
            CONFIG.FEATURES.WHATSAPP = false;
            CONFIG.FEATURES.PAYMENT = false;
            console.warn('Optional feature availability could not be loaded:', err.message);
        }
    }
    async refreshCompanyBranding() {
        const name = document.getElementById('company-name-display');
        const image = document.getElementById('company-logo-display');
        const fallback = document.getElementById('company-branding-icon');
        if (!name || !image || !fallback || !auth.token) return;
        try {
            const response = await api.get('/company/branding');
            const branding = response.branding || {};
            if (branding.companyName) name.textContent = branding.companyName;
            const logoSrc = utils.resolveAssetUrl(branding.logoUrl);
            if (!logoSrc) {
                image.removeAttribute('src');
                image.classList.add('hidden');
                fallback.classList.remove('hidden');
                return;
            }
            image.onload = () => {
                image.classList.remove('hidden');
                fallback.classList.add('hidden');
            };
            image.onerror = () => {
                image.classList.add('hidden');
                fallback.classList.remove('hidden');
            };
            image.src = logoSrc;
        } catch (err) {
            console.warn('Company branding could not be loaded:', err.message);
        }
    }

    async switchBranch(branchId) {
        try {
            if (!branchId) {
                auth.setSelectedBranch(null);
            } else {
                const branch = (this.availableBranches || []).find(b => String(b._id) === String(branchId));
                if (!branch) throw new Error('Selected branch is not available');
                auth.setSelectedBranch({ id: branch._id, name: branch.name, code: branch.code });
            }
            const select = document.getElementById('branch-select');
            if (select) select.value = auth.selectedBranch?.id || '';
            // Rebuild navigation immediately so branch-only pages and global
            // governance/subscription pages reflect the new context.
            ui.renderSidebar(resolveMenu(auth.user));
            ui.showToast('info', 'Branch switched', branchId ? 'Viewing ' + auth.selectedBranch?.name : 'Viewing all branches');
            await router.handle();
        } catch (err) {
            ui.showToast('error', 'Branch switch failed', err.message);
        }
}

   registerPages() {
    // Shared pages
    router.register('dashboard', pageDashboard);
    router.register('tutorial', pageTutorial);
    router.register('ai', pageAI);
    router.register('attendance', pageAttendance);
    router.register('leave', pageLeave);
    router.register('salary', pageSalary);
    router.register('accounting', pageAccounting);
    router.register('permissions', pagePermissions);
    router.register('policies', pagePolicies);
    router.register('applicants', pageApplicants);
    router.register('governance', pageGovernance);
    router.register('messages', pageMessages);
    router.register('support', pageSupport);
    router.register('settings', pageSettings);
    router.register('receipt-service', pageReceiptService);
    router.register('unserved-receipts', pageUnservedReceipts);
    router.register('cashier-log', pageCashierLog);
    router.register('stock-log', pageStockLog);
    router.register('counting', pageCounting);

    // Employer pages
    router.register('branch-detail', pageBranchDetail);
    router.register('employees-by-branch', pageEmployeesBranch);
    router.register('stores', pageStores);
    router.register('archive', pageArchive);
    router.register('subscription', pageSubscription);
    router.register('users', pageUsers);
    router.register('inventory', pageInventory);
    router.register('low-stock', pageLowStock);
    router.register('withdrawals', pageWithdrawals);
    router.register('receipts', pageReceipts);
    router.register('inventory-mode', pageInventoryMode);
    router.register('customers', pageCustomers);
    router.register('suppliers', pageSuppliers);
    router.register('audit', pageAudit);
    router.register('reports', pageReports);
    router.register('end-of-day', pageEndOfDay);
    
        // Employee function pages
    router.register('stock-ops', pageStockOps);
    router.register('manager-approvals', pageManagerApprovals);
    router.register('cashier', pageCashier);
    router.register('sales', pageSales);
    router.register('shop-buyer', pageShopBuyer);
    router.register('browse-inventory', pageInventoryBrowse);
}
}

async function refreshNotificationBadges() {
    try {
        const result = await api.get('/notifications/unread-count');
        const counts = result.byPage || {};
        document.querySelectorAll('[data-notification-page]').forEach(badge => {
            const count = Number(counts[badge.dataset.notificationPage] || 0);
            badge.textContent = count > 99 ? '99+' : String(count);
            badge.classList.toggle('hidden', count === 0);
        });
    } catch (err) { /* notification badges are non-blocking */ }
}

document.addEventListener('DOMContentLoaded', () => {
    window.app = new StockGuardProApp();
    window.app.init();
});
