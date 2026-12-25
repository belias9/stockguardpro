class AttendancePage {
    async render(container) {
        if (auth.user?.role === 'employer') {
            return this.renderEmployer(container);
        }
        return this.renderEmployee(container);
    }

    // ============ EMPLOYER VIEW ============
    async renderEmployer(container) {
        container.innerHTML = `
            <div class="card mb-4 attendance-command-card">
                <div class="card-header"><div><h3><i class="fas fa-location-dot"></i> Phone attendance command centre</h3><p class="text-secondary mb-0">Set where employees may clock in, how close they must be, and whether one device may be reused for another employee.</p></div><span class="badge badge-success">GPS controlled</span></div>
                <div class="card-body"><div class="grid-2 gap-3"><label>Phone attendance mode<select id="phone-attendance-method"><option value="phone">Employee phones</option><option value="both">Phones + biometric</option><option value="biometric">Biometric only</option></select></label><label>Allowed radius (metres)<input id="phone-attendance-radius" type="number" min="10" max="10000" value="150"></label><label>Exact latitude<input id="phone-attendance-lat" type="number" step="any" placeholder="3.8480"></label><label>Exact longitude<input id="phone-attendance-lng" type="number" step="any" placeholder="11.5021"></label></div><div class="flex gap-2 mt-3"><button class="btn btn-secondary" onclick="pageAttendance.useCurrentLocation()"><i class="fas fa-crosshairs"></i> Use current location</button><label class="flex items-center gap-2"><input id="phone-attendance-required" type="checkbox"> Require GPS location</label><label class="flex items-center gap-2"><input id="phone-attendance-block" type="checkbox" checked> Block shared-device reuse</label></div><button class="btn btn-primary mt-3" onclick="pageAttendance.savePhoneAttendanceSettings()"><i class="fas fa-save"></i> Save phone attendance rules</button><div id="phone-attendance-status" class="mt-3"></div></div>
            </div>
            <div class="card mb-4">
                <div class="card-header"><h3><i class="fas fa-mobile-alt"></i> Attendance Device Configuration</h3></div>
                <div class="card-body">
                    <p class="text-secondary">Employees can clock in from their own phones when the company uses phone attendance. The device configuration below is retained for shared phones and biometric terminals.</p>
                    <div id="active-attendance-device">${ui.loader()}</div>
                    <div class="flex gap-2 mt-3"><select id="attendance-device-employee"><option value="">Select a shared attendance phone</option></select><button class="btn btn-primary" onclick="pageAttendance.activateSelectedAttendanceDevice()">Activate shared phone</button><button class="btn btn-secondary" onclick="pageAttendance.deactivateAttendanceDevice()">Deactivate shared phone</button></div>
                    <div id="attendance-device-result" class="mt-3"></div>
                </div>
            </div>
            <div class="card mb-4">
                <div class="card-header"><h3><i class="fas fa-fingerprint"></i> Register employee biometrics</h3></div>
                <div class="card-body">
                    <p>Register a shared phone or terminal, then enroll the employer and employees. For a shared phone, open the Employer account on that same phone first. The employer can enroll their own attendance passkey here; each employee then enters their own ID at the kiosk and enrolls their own passkey.</p>
                    <p class="text-secondary">On a phone without a biometric terminal, StockGuardPro saves an employee-specific passkey credential. The phone requests its local fingerprint/face check but does not tell the browser whose biometric it verified. For person-specific matching, use a terminal with a vendor enrollment adapter.</p>
                    <div class="grid-2 gap-3"><label>Phone/device held by employee<select id="bio-device-owner"><option value="">No assigned employee</option></select></label><label>Device name<input id="bio-device-name" maxlength="100" placeholder="Front desk attendance phone"></label><label>Device ID<input id="bio-device-id" maxlength="100" placeholder="Unique device ID"></label><label>Device type<select id="bio-device-type"><option value="phone">Shared phone (passkey)</option><option value="biometric_reader">Biometric terminal</option></select></label></div>
                    <div class="mt-2"><strong>Branches this device may record attendance for</strong><div id="bio-branches" class="grid-2 mt-2">${ui.loader()}</div></div>
                    <button class="btn btn-primary mt-3" onclick="pageAttendance.registerBiometricDevice()">Register attendance device</button>
                    <div id="bio-device-result" class="mt-3"></div>
                    <hr>
                    <div class="grid-3 gap-3"><label>Attendance device<select id="bio-enroll-device"></select></label><label>Employee ID<input id="bio-enroll-employee-id" autocomplete="off" placeholder="EMP-0001"></label><label>Biometric type<select id="bio-modality"><option value="either">Fingerprint or face</option><option value="fingerprint">Fingerprint</option><option value="face">Face</option></select></label></div>
                    <button class="btn btn-primary mt-2" onclick="pageAttendance.enrollEmployerOnSharedPhone()">Register employer attendance on this phone</button>
                    <button class="btn btn-secondary mt-2" onclick="pageAttendance.requestBiometricEnrollment()">Register employee biometric</button>
                    <button class="btn btn-secondary mt-2" onclick="pageAttendance.loadBiometricEnrollments()">Refresh enrollment status</button>
                    <div id="bio-enrollments" class="mt-3">${ui.loader()}</div>
                </div>
            </div>
            <div class="card mb-4">
                <div class="card-header"><h3>Today's Attendance</h3></div>
                <div class="card-body"><div id="attendance-summary">${ui.loader()}</div></div>
            </div>`;
        await this.loadPhoneAttendanceSettings();
        await this.loadBiometricSetup();
        await this.loadToday();
    }

    async loadPhoneAttendanceSettings() {
        try {
            const result = await api.get('/company/profile');
            const settings = result.company?.settings?.attendance || {};
            const set = (id, value) => { const element = document.getElementById(id); if (element && value !== undefined && value !== null) element.value = value; };
            set('phone-attendance-method', settings.method || 'phone'); set('phone-attendance-radius', settings.radiusMeters || 150); set('phone-attendance-lat', settings.latitude); set('phone-attendance-lng', settings.longitude);
            const required = document.getElementById('phone-attendance-required'); if (required) required.checked = !!settings.requireLocation;
            const block = document.getElementById('phone-attendance-block'); if (block) block.checked = settings.blockSharedPhone !== false;
        } catch (error) { const status = document.getElementById('phone-attendance-status'); if (status) status.innerHTML = ui.errorState(error.message); }
    }

    useCurrentLocation() {
        if (!navigator.geolocation) return ui.showToast('error', 'GPS unavailable', 'This browser does not provide location services.');
        navigator.geolocation.getCurrentPosition(position => { document.getElementById('phone-attendance-lat').value = position.coords.latitude.toFixed(7); document.getElementById('phone-attendance-lng').value = position.coords.longitude.toFixed(7); ui.showToast('success', 'Location captured', 'Review the coordinates and save the attendance rules.'); }, () => ui.showToast('error', 'Location unavailable', 'Allow location access and try again.'), { enableHighAccuracy: true, timeout: 10000 });
    }

    async savePhoneAttendanceSettings() {
        const status = document.getElementById('phone-attendance-status');
        const settings = { attendance: { method: document.getElementById('phone-attendance-method').value, latitude: document.getElementById('phone-attendance-lat').value, longitude: document.getElementById('phone-attendance-lng').value, radiusMeters: Number(document.getElementById('phone-attendance-radius').value), requireLocation: document.getElementById('phone-attendance-required').checked, blockSharedPhone: document.getElementById('phone-attendance-block').checked } };
        try { await api.put('/company/settings', { settings }); if (status) status.innerHTML = '<div class="alert alert-success"><i class="fas fa-check-circle"></i> Phone attendance rules saved.</div>'; } catch (error) { if (status) status.innerHTML = `<div class="alert alert-danger">${utils.escapeHtml(error.message)}</div>`; }
    }

    async loadAttendanceDeviceConfig() {
        try {
            const result = await api.get('/attendance/device-config');
            const device = result.device;
            const area = document.getElementById('active-attendance-device');
            if (area) area.innerHTML = device
                ? `<div class="alert alert-success"><strong>Active attendance device:</strong> ${utils.escapeHtml(device.name)} · ${utils.escapeHtml(device.assignedTo ? `${device.assignedTo.firstName} ${device.assignedTo.lastName}` : '')}<br><span>Device ID: ${utils.escapeHtml(device.deviceId)} · Status: ${utils.escapeHtml(device.connectionStatus || 'not_configured')}</span><br><a href="/attendance-kiosk.html?device=${encodeURIComponent(device.deviceId)}" target="_blank" rel="noopener">Open attendance interface</a></div>`
                : '<div class="alert alert-warning">No attendance device is active.</div>';
        } catch (err) { const area = document.getElementById('active-attendance-device'); if (area) area.innerHTML = ui.errorState(err.message); }
    }

    async activateSelectedAttendanceDevice() {
        const employeeId = document.getElementById('attendance-device-employee')?.value;
        if (!employeeId) return ui.showToast('warning', 'Select an employee', 'Choose the employee whose registered phone will be the attendance station.');
        try { const result = await api.post('/attendance/device-config/activate', { employeeId }); ui.showToast('success', 'Attendance device activated', result.message); await this.loadAttendanceDeviceConfig(); await this.loadBiometricSetup(); }
        catch (err) { ui.showToast('error', 'Could not activate device', err.message); }
    }

    async deactivateAttendanceDevice() {
        if (!confirm('Deactivate the current attendance device?')) return;
        try { await api.post('/attendance/device-config/deactivate', {}); ui.showToast('success', 'Attendance device deactivated', 'The previous phone can no longer record attendance.'); await this.loadAttendanceDeviceConfig(); }
        catch (err) { ui.showToast('error', 'Could not deactivate device', err.message); }
    }

    async loadBiometricSetup() {
        try {
            const [branches, employees, devices] = await Promise.all([branchesApi.list(), usersApi.list({ limit: 200 }), api.get('/devices')]);
            const branchList = branches.branches || [];
            document.getElementById('bio-branches').innerHTML = branchList.map(b => `<label><input type="checkbox" class="bio-branch" value="${b._id}"> ${utils.escapeHtml(b.name)} (${utils.escapeHtml(b.code || '')})</label>`).join('') || '<p>No active branches. Create a branch first.</p>';
            const employeeList = (employees.users || []).filter(u => u.role === 'employee' && u.isActive !== false);
            document.getElementById('bio-device-owner').innerHTML = '<option value="">No assigned employee</option>' + employeeList.map(u => `<option value="${u.id}">${utils.escapeHtml(`${u.firstName} ${u.lastName}`)} · ${utils.escapeHtml(u.employeeId || '')}</option>`).join('');
            const stationEmployee = document.getElementById('attendance-device-employee');
            if (stationEmployee) stationEmployee.innerHTML = '<option value="">Select an employee phone</option>' + employeeList.map(u => `<option value="${u.id}">${utils.escapeHtml(`${u.firstName} ${u.lastName}`)} · ${utils.escapeHtml(u.employeeId || '')}</option>`).join('');
            this.biometricDevices = devices.devices || [];
            this.renderBiometricDeviceOptions();
            await this.loadBiometricEnrollments();
            await this.loadAttendanceDeviceConfig();
        } catch (err) { const area = document.getElementById('bio-enrollments'); if (area) area.innerHTML = ui.errorState(err.message); }
    }

    renderBiometricDeviceOptions() {
        const select = document.getElementById('bio-enroll-device'); if (!select) return;
        select.innerHTML = (this.biometricDevices || []).map(device => `<option value="${utils.escapeHtml(device.deviceId)}">${utils.escapeHtml(device.name)} · ${device.type === 'phone' ? 'Shared phone' : 'Biometric terminal'}</option>`).join('') || '<option value="">Register an attendance device first</option>';
    }

    async registerBiometricDevice() {
        const name = document.getElementById('bio-device-name').value.trim();
        const idInput = document.getElementById('bio-device-id');
        const requestedId = idInput.value.trim();
        const deviceId = requestedId || `ATT-${crypto.randomUUID()}`;
        const attendanceBranches = [...document.querySelectorAll('.bio-branch:checked')].map(el => el.value);
        if (!name || !deviceId || !attendanceBranches.length) { ui.showToast('warning', 'Device details required', 'Enter the device name and ID, then select at least one branch'); return; }
        try {
            const existingDevices = this.biometricDevices || [];
            if (existingDevices.some(device => String(device.deviceId).toLowerCase() === deviceId.toLowerCase())) {
                throw new Error('This device ID is already registered. Enter a different ID or clear the field to generate a new one.');
            }
            const type = document.getElementById('bio-device-type').value;
            const result = await deviceApi.register({ name, deviceId, type, isSharedAttendance: true, assignedTo: document.getElementById('bio-device-owner').value || undefined, attendanceBranches });
            const instructions = type === 'phone'
                ? `<p>Open the attendance kiosk on that phone: <a href="/attendance-kiosk.html?device=${encodeURIComponent(deviceId)}" target="_blank" rel="noopener">Open kiosk</a></p>`
                : `<strong>Save this terminal key now; it is shown once:</strong><p class="mt-2"><code>${utils.escapeHtml(result.apiKey)}</code></p><p>Event endpoint: <code>${utils.escapeHtml(CONFIG.API_BASE_URL)}/attendance/device-event</code><br>Enrollment polling: <code>${utils.escapeHtml(CONFIG.API_BASE_URL)}/attendance/terminal/enrollments</code></p>`;
            document.getElementById('bio-device-result').innerHTML = `<div class="alert alert-warning">${instructions}</div>`;
            document.getElementById('bio-device-name').value = ''; idInput.value = '';
            await this.loadBiometricSetup(); ui.showToast('success','Terminal registered','The terminal is now limited to the selected branches');
        } catch (err) {
            const message = /duplicate key|E11000|Duplicate value for deviceId/i.test(err.message)
                ? 'This device ID is already registered. Enter a different ID or clear the field to generate a new one.'
                : err.message;
            const result = document.getElementById('bio-device-result');
            if (result) result.innerHTML = `<div class="alert alert-danger">${utils.escapeHtml(message)}</div>`;
            ui.showToast('error', 'Could not register attendance device', message);
        }
    }

    async requestBiometricEnrollment() {
        const deviceId = document.getElementById('bio-enroll-device').value;
        const employeeId = document.getElementById('bio-enroll-employee-id').value.trim();
        if (!deviceId || !employeeId) { ui.showToast('warning','Choose a terminal and employee','Select both before requesting enrollment'); return; }
        try {
            const selectedDevice = (this.biometricDevices || []).find(device => device.deviceId === deviceId);
            if (selectedDevice?.type === 'phone') {
                if (!window.SimpleWebAuthnBrowser?.startRegistration) throw new Error('Passkey support is unavailable. Open this page on the shared phone over HTTPS or localhost.');
                const { options } = await api.post('/attendance/passkeys/shared/register/options', { deviceId, employeeId });
                const credential = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
                const enrolled = await api.post('/attendance/passkeys/shared/register/verify', { deviceId, employeeId, credential });
                ui.showToast('success','Employee registered',enrolled.message);
            } else {
                await api.post('/attendance/device-enrollments', { deviceId, employeeId, modality: document.getElementById('bio-modality').value });
                ui.showToast('success','Enrollment requested','Have the employee place their finger or face on the selected terminal when it prompts.');
            }
            await this.loadBiometricEnrollments();
        } catch (err) { ui.showToast('error','Could not request enrollment',err.message); }
    }

    async enrollEmployerOnSharedPhone() {
        const deviceId = document.getElementById('bio-enroll-device')?.value;
        const device = (this.biometricDevices || []).find(item => item.deviceId === deviceId);
        if (!deviceId || device?.type !== 'phone') { ui.showToast('warning', 'Choose a shared phone', 'Employer passkey enrollment is available on a shared attendance phone.'); return; }
        try {
            if (!window.SimpleWebAuthnBrowser?.startRegistration) throw new Error('Passkey support is unavailable. Open this page on the shared phone over HTTPS or localhost.');
            const { options } = await api.post('/attendance/passkeys/shared/register-self/options', { deviceId });
            const credential = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
            const result = await api.post('/attendance/passkeys/shared/register-self/verify', { deviceId, credential });
            ui.showToast('success', 'Employer attendance registered', result.message);
        } catch (err) { ui.showToast('error', 'Could not register employer', err.message); }
    }

    async loadBiometricEnrollments() {
        try {
            const [result, passkeys] = await Promise.all([api.get('/attendance/device-enrollments'), api.get('/attendance/passkeys/employees')]);
            const area = document.getElementById('bio-enrollments'); if (!area) return;
            const phoneRows = (passkeys.employees || []).flatMap(employee => (employee.passkeys || []).filter(key => key.enrollmentMode === 'shared_phone').map(key => `<div class="p-2 mb-2 rounded" style="background:var(--bg-primary)"><strong>${utils.escapeHtml(`${employee.firstName} ${employee.lastName}`)}</strong> · ${utils.escapeHtml(employee.employeeId || '')} · ${utils.escapeHtml(key.deviceName || 'Shared phone')}<br><span>Phone credential registered ${new Date(key.createdAt).toLocaleDateString()}</span><button class="btn btn-sm btn-danger ml-2" onclick="pageAttendance.revokeEmployeePasskey('${employee.id}','${encodeURIComponent(key.credentialId)}')">Remove</button></div>`));
            const terminalRows = (result.enrollments || []).map(e => `<div class="p-2 mb-2 rounded" style="background:var(--bg-primary)"><strong>${utils.escapeHtml(`${e.employee?.firstName || ''} ${e.employee?.lastName || ''}`.trim())}</strong> · ${utils.escapeHtml(e.employee?.employeeId || '')} · ${utils.escapeHtml(e.device?.name || '')}<br><span>Terminal enrollment: ${utils.escapeHtml(e.status)}</span>${e.failureReason ? ` · ${utils.escapeHtml(e.failureReason)}` : ''}</div>`);
            const rows = [...phoneRows, ...terminalRows];
            area.innerHTML = rows.join('') || '<p>No employee biometric enrollments have been requested.</p>';
        } catch (err) { const area = document.getElementById('bio-enrollments'); if (area) area.innerHTML = ui.errorState(err.message); }
    }

    async revokeEmployeePasskey(employeeId, credentialId) {
        if (!confirm('Remove this employee credential from the attendance phone?')) return;
        try { await api.del(`/attendance/passkeys/employees/${employeeId}/${credentialId}`); ui.showToast('success','Credential removed','It can no longer be used for attendance or policy acknowledgments.'); await this.loadBiometricEnrollments(); }
        catch (err) { ui.showToast('error','Could not remove credential',err.message); }
    }

    async loadToday() {
        try {
            const res = await attendanceApi.today();
            const attendanceRows = [...(res.present || []), ...(res.late || []), ...(res.absent || []), ...(res.onLeave || []), ...(res.earlyDeparture || []), ...(res.employerAttendance || [])];
            document.getElementById('attendance-summary').innerHTML = `
                <div class="stats-grid">
                    <div class="stat-card"><div class="stat-icon success"><i class="fas fa-user-check"></i></div><div class="stat-content"><div class="stat-value">${res.present?.length || 0}</div><div class="stat-label">Present</div></div></div>
                    <div class="stat-card"><div class="stat-icon warning"><i class="fas fa-user-clock"></i></div><div class="stat-content"><div class="stat-value">${res.late?.length || 0}</div><div class="stat-label">Late</div></div></div>
                    <div class="stat-card"><div class="stat-icon danger"><i class="fas fa-user-times"></i></div><div class="stat-content"><div class="stat-value">${res.absent?.length || 0}</div><div class="stat-label">Absent</div></div></div>
                    <div class="stat-card"><div class="stat-icon info"><i class="fas fa-question-circle"></i></div><div class="stat-content"><div class="stat-value">${res.notYetClocked?.length || 0}</div><div class="stat-label">Not Clocked</div></div></div>
                </div>
                <h4 class="mt-3">Today’s attendance records</h4>
                ${attendanceRows.length ? `<div class="table-container"><table><thead><tr><th>Employee</th><th>Branch</th><th>Clock in</th><th>Clock out</th><th>Status</th><th>Hours</th></tr></thead><tbody>${attendanceRows.map(a => `<tr><td>${utils.escapeHtml(`${a.employee?.firstName || ''} ${a.employee?.lastName || ''}`.trim() || '—')}</td><td>${utils.escapeHtml(a.branch?.name || '—')}</td><td>${a.clockIn?.time ? new Date(a.clockIn.time).toLocaleTimeString() : '—'}</td><td>${a.clockOut?.time ? new Date(a.clockOut.time).toLocaleTimeString() : '—'}</td><td>${utils.escapeHtml(a.status || '—')}</td><td>${Number(a.workingHours?.totalHours || 0).toFixed(2)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="text-secondary">No attendance records recorded today.</p>'}`;
        } catch (err) { document.getElementById('attendance-summary').innerHTML = ui.errorState(err.message); }
    }

    // ============ EMPLOYEE VIEW ============
    async renderEmployee(container) {
        const stationId = await this.getAuthorizedStationId();
        container.innerHTML = `
            <div class="card mb-4">
                <div class="card-header">
                    <h3><i class="fas fa-fingerprint"></i> My Attendance</h3>
                    <div class="flex gap-2">
                        ${stationId ? `<a class="btn btn-secondary" href="/attendance-kiosk.html?device=${encodeURIComponent(stationId)}"><i class="fas fa-fingerprint"></i> Shared kiosk</a>` : ''}
                        <button class="btn btn-secondary" id="passkey-enroll" onclick="pageAttendance.enrollPasskey()">Enroll device passkey</button>
                        <button class="btn btn-primary" onclick="pageAttendance.showClockInModal()"><i class="fas fa-fingerprint"></i> Clock In</button>
                        <button class="btn btn-success" onclick="pageAttendance.showClockOutModal()"><i class="fas fa-sign-out-alt"></i> Clock Out</button>
                    </div>
                </div>
            <div class="card-body"><p class="text-secondary">Use your own phone to clock in or out. If the employer configured an exact location, your browser will request GPS permission and reject punches outside the allowed radius. StockGuardPro stores a device key, not a biometric template.</p><div id="emp-att-summary">${ui.loader()}</div></div>
            </div>`;
        await this.loadPasskeyStatus();
        await this.loadEmployeeAttendance();
    }

    async getAuthorizedStationId() {
        const stationId = localStorage.getItem('stockguardproAttendanceDeviceId');
        if (!stationId) return null;
        try {
            const result = await fetch(`${CONFIG.API_BASE_URL}/attendance/kiosk/${encodeURIComponent(stationId)}`);
            if (!result.ok) { localStorage.removeItem('stockguardproAttendanceDeviceId'); return null; }
            return stationId;
        } catch (_) { return null; }
    }

    async loadPasskeyStatus() {
        try { const res = await api.get('/attendance/passkeys/status'); const button = document.getElementById('passkey-enroll'); if (button) button.textContent = res.enrolled ? `Passkey enrolled (${res.count}) — add another` : 'Enroll device passkey'; }
        catch (err) { console.warn('Passkey status unavailable', err.message); }
    }

    async enrollPasskey() {
        try {
            if (!window.SimpleWebAuthnBrowser?.startRegistration) throw new Error('Passkey browser support is unavailable. Use a modern browser over HTTPS.');
            const { options } = await api.post('/attendance/passkeys/register/options', {});
            const credential = await window.SimpleWebAuthnBrowser.startRegistration({ optionsJSON: options });
            const result = await api.post('/attendance/passkeys/register/verify', credential);
            ui.showToast('success', 'Passkey enrolled', result.message); await this.loadPasskeyStatus();
        } catch (err) { ui.showToast('error', 'Passkey enrollment failed', err.message); }
    }

    async clockWithPasskey(action) {
        try {
            const { options } = await api.post('/attendance/passkeys/clock/options', { action });
            const assertion = await window.SimpleWebAuthnBrowser.startAuthentication({ optionsJSON: options });
            const result = await api.post('/attendance/passkeys/clock/verify', assertion);
            ui.closeModal(); ui.showToast('success', action === 'clock_in' ? 'Clocked In' : 'Clocked Out', result.message || 'Passkey verified and attendance recorded');
            await this.loadEmployeeAttendance();
        } catch (err) { ui.showToast('error', 'Passkey attendance failed', err.message); }
    }

    async loadEmployeeAttendance() {
        try {
            const now = new Date();
            const res = await attendanceApi.employee(auth.user._id, { month: now.getMonth() + 1, year: now.getFullYear() });
            const s = res.summary || {};
            document.getElementById('emp-att-summary').innerHTML = `
                <div class="stats-grid">
                    <div class="stat-card"><div class="stat-icon success"><i class="fas fa-check"></i></div><div class="stat-content"><div class="stat-value">${s.present || 0}</div><div class="stat-label">Present Days</div></div></div>
                    <div class="stat-card"><div class="stat-icon danger"><i class="fas fa-times"></i></div><div class="stat-content"><div class="stat-value">${s.absent || 0}</div><div class="stat-label">Absent Days</div></div></div>
                    <div class="stat-card"><div class="stat-icon warning"><i class="fas fa-clock"></i></div><div class="stat-content"><div class="stat-value">${s.late || 0}</div><div class="stat-label">Late Days</div></div></div>
                    <div class="stat-card"><div class="stat-icon info"><i class="fas fa-hourglass"></i></div><div class="stat-content"><div class="stat-value">${(s.totalWorkingHours || 0).toFixed(1)}</div><div class="stat-label">Total Hours</div></div></div>
                </div>
                <h4 class="mt-3">Attendance records</h4>
                ${(res.attendances || []).length ? `<div class="table-container"><table><thead><tr><th>Date</th><th>Clock in</th><th>Clock out</th><th>Status</th><th>Hours</th></tr></thead><tbody>${res.attendances.map(a => `<tr><td>${a.date ? new Date(a.date).toLocaleDateString() : '—'}</td><td>${a.clockIn?.time ? new Date(a.clockIn.time).toLocaleTimeString() : '—'}</td><td>${a.clockOut?.time ? new Date(a.clockOut.time).toLocaleTimeString() : '—'}</td><td>${utils.escapeHtml(a.status || '—')}</td><td>${Number(a.workingHours?.totalHours || 0).toFixed(2)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="text-secondary">No attendance records for this month.</p>'}`;
        } catch (err) { document.getElementById('emp-att-summary').innerHTML = ui.errorState(err.message); }
    }

    showClockInModal() {
        ui.showModal('Clock In', `
            <div class="text-center p-4">
                <i class="fas fa-fingerprint fa-5x text-primary mb-3"></i>
                <p>Use your signed-in account, or your enrolled phone passkey for device verification.</p>
                <button class="btn btn-primary mt-3" onclick="pageAttendance.doClockIn()">Clock In</button>
                <button class="btn btn-secondary mt-3" onclick="pageAttendance.clockWithPasskey('clock_in')">Clock in with passkey</button>
            </div>`, '');
    }

    async doClockIn() {
        try {
            const location = await this.getPhoneLocation();
            await attendanceApi.clockIn({
                employeeId: auth.user._id, deviceKey: this.getDeviceKey(), location
            });
            ui.closeModal();
            ui.showToast('success', 'Clocked In', 'Attendance recorded');
            this.loadEmployeeAttendance();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }

    showClockOutModal() {
        ui.showModal('Clock Out', `
            <div class="text-center p-4">
                <i class="fas fa-fingerprint fa-5x text-success mb-3"></i>
                <p>Use your signed-in account, or your enrolled phone passkey for device verification.</p>
                <button class="btn btn-success mt-3" onclick="pageAttendance.doClockOut()">Clock Out</button>
                <button class="btn btn-secondary mt-3" onclick="pageAttendance.clockWithPasskey('clock_out')">Clock out with passkey</button>
            </div>`, '');
    }

    async doClockOut() {
        try {
            const location = await this.getPhoneLocation();
            await attendanceApi.clockOut({
                employeeId: auth.user._id, deviceKey: this.getDeviceKey(), location
            });
            ui.closeModal();
            ui.showToast('success', 'Clocked Out', 'Attendance recorded');
            this.loadEmployeeAttendance();
        } catch (err) { ui.showToast('error', 'Error', err.message); }
    }
    getDeviceKey() {
        const key = localStorage.getItem('sgp_attendance_device_key') || (crypto.randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`);
        localStorage.setItem('sgp_attendance_device_key', key);
        return key;
    }
    getPhoneLocation() {
        return new Promise((resolve, reject) => {
            if (!navigator.geolocation) return resolve(null);
            navigator.geolocation.getCurrentPosition(pos => resolve({ latitude: pos.coords.latitude, longitude: pos.coords.longitude }), err => {
                if (err.code === 1) reject(new Error('Location permission is required for phone attendance'));
                else resolve(null);
            }, { enableHighAccuracy: true, timeout: 10000, maximumAge: 30000 });
        });
    }
}
const pageAttendance = new AttendancePage();
window.pageAttendance = pageAttendance;
