class DashboardPage {
    async render(container) {
        if (auth.user?.role === 'employer') return this.renderEmployer(container);
        return this.renderEmployee(container);
    }

    async renderEmployer(container) {
        container.innerHTML = ui.loader();
        try {
            const res = await dashboardApi.overview();
            const d = res.overview;
            container.innerHTML = `
                <div class="stats-grid">
                    <div class="stat-card">
                        <div class="stat-icon primary"><i class="fas fa-boxes"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${d.inventory.totalItems}</div>
                            <div class="stat-label">Inventory Items</div>
                            <div class="stat-change">${d.inventory.lowStock} low stock</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon warning"><i class="fas fa-dolly"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${d.withdrawals.pending}</div>
                            <div class="stat-label">Pending Withdrawals</div>
                            <div class="stat-change">${d.withdrawals.today} today</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon success"><i class="fas fa-users"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${d.attendance.presentToday}</div>
                            <div class="stat-label">Present Today</div>
                            <div class="stat-change">${d.attendance.attendanceRate}% rate</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon info"><i class="fas fa-money-bill-wave"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${d.salary.pendingPayments}</div>
                            <div class="stat-label">Pending Salaries</div>
                            <div class="stat-change">${d.salary.disputed} disputed</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon danger"><i class="fas fa-envelope"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${d.communication.unreadMessages}</div>
                            <div class="stat-label">Unread Messages</div>
                            <div class="stat-change">${d.communication.pendingComplaints} complaints</div>
                        </div>
                    </div>
                </div>
                <div class="card mt-4"><div class="card-header"><h3><i class="fas fa-chart-pie"></i> Operational analytics</h3></div><div class="card-body"><div class="grid-2 gap-3">${this.bar('Attendance rate', d.attendance.attendanceRate, 100, '%')}${this.bar('Inventory health', d.inventory.totalItems ? Math.max(0, 100 - (d.inventory.lowStock / d.inventory.totalItems * 100)) : 100, 100, '%')}${this.bar('Pending withdrawals', d.withdrawals.pending, Math.max(1, d.withdrawals.pending + d.withdrawals.today), '')}${this.bar('Pending salaries', d.salary.pendingPayments, Math.max(1, d.salary.pendingPayments + d.salary.disputed), '')}</div><div class="mt-3">${this.pie('Today attendance', [['Present',d.attendance.presentToday],['Absent',d.attendance.absentToday],['Not clocked',Math.max(0,(d.attendance.totalEmployees||0)-d.attendance.presentToday-d.attendance.absentToday)]])}</div><p class="text-secondary mt-2">These indicators are calculated from current company data and update when the dashboard refreshes.</p></div></div>
                <div class="grid-2 mt-4">
                    <div class="card">
                        <div class="card-header"><h3><i class="fas fa-bolt"></i> Quick Actions</h3></div>
                        <div class="card-body">
                            <div class="grid-2 gap-3">
                                <button class="btn btn-primary" onclick="router.navigate('inventory')"><i class="fas fa-plus"></i> Add Inventory</button>
                                <button class="btn btn-success" onclick="router.navigate('receipts')"><i class="fas fa-receipt"></i> New Receipt</button>
                                <button class="btn btn-info" onclick="router.navigate('withdrawals')"><i class="fas fa-dolly"></i> Withdrawals</button>
                                <button class="btn btn-warning" onclick="router.navigate('attendance')"><i class="fas fa-fingerprint"></i> Attendance</button>
                            </div>
                        </div>
                    </div>
                    <div class="card">
                        <div class="card-header"><h3><i class="fas fa-bell"></i> Alerts</h3></div>
                        <div class="card-body">
                            <p class="text-sm text-muted"><i class="fas fa-check-circle text-success"></i> All systems operational.</p>
                        </div>
                    </div>
                </div>
            `;
        } catch (err) {
            container.innerHTML = ui.errorState(err.message);
        }
    }

    bar(label, value, max, suffix) { const percent = Math.min(100, Math.max(0, Number(value || 0) / Math.max(1, Number(max || 1)) * 100)); return `<div><div class="flex justify-between"><span>${label}</span><strong>${Number(value || 0).toFixed(0)}${suffix}</strong></div><div style="height:10px;background:#e8edf5;border-radius:8px;overflow:hidden;margin-top:6px"><div style="height:100%;width:${percent}%;background:#165dca"></div></div></div>`; }
    pie(title, values) { const colors=['#165dca','#d63b3b','#f59e0b']; const total=values.reduce((s,x)=>s+Number(x[1]||0),0); let cursor=0; const stops=values.map((x,i)=>{const start=cursor/Math.max(1,total)*360;cursor+=Number(x[1]||0);return `${colors[i%colors.length]} ${start}deg ${cursor/Math.max(1,total)*360}deg`;}).join(','); return `<div><strong>${title}</strong><div style="display:flex;align-items:center;gap:16px;margin-top:8px"><div style="width:110px;height:110px;border-radius:50%;background:conic-gradient(${stops||'#e8edf5 0 360deg'});box-shadow:inset 0 0 0 28px #fff"></div><div>${values.map((x,i)=>`<div><span style="color:${colors[i%colors.length]}">●</span> ${x[0]}: <strong>${Number(x[1]||0)}</strong></div>`).join('')}</div></div></div>`; }

    async renderEmployee(container) {
        container.innerHTML = ui.loader();
        try {
            const data = await dashboardApi.employeeDash();
            container.innerHTML = `
                <div class="stats-grid">
                    <div class="stat-card">
                        <div class="stat-icon primary"><i class="fas fa-fingerprint"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${data.todayAttendance?.status === 'present' ? '✓' : '✗'}</div>
                            <div class="stat-label">Today's Attendance</div>
                            <div class="stat-change">${data.todayAttendance?.status || 'not_clocked'}</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon success"><i class="fas fa-clock"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${data.attendanceSummary.totalHours.toFixed(1)}</div>
                            <div class="stat-label">Hours This Month</div>
                            <div class="stat-change">${data.attendanceSummary.present} present days</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon info"><i class="fas fa-money-bill-wave"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${data.currentSalary ? ui.formatCurrency(data.currentSalary.netSalary) : 'N/A'}</div>
                            <div class="stat-label">Net Salary</div>
                            <div class="stat-change">${data.currentSalary ? data.currentSalary.payment.status : 'Not generated'}</div>
                        </div>
                    </div>
                    <div class="stat-card">
                        <div class="stat-icon warning"><i class="fas fa-envelope"></i></div>
                        <div class="stat-content">
                            <div class="stat-value">${data.unreadMessages}</div>
                            <div class="stat-label">Unread Messages</div>
                            <div class="stat-change">${data.pendingAdvances} pending advances</div>
                        </div>
                    </div>
                </div>
            `;
        } catch (err) {
            container.innerHTML = ui.errorState(err.message);
        }
    }
}

const pageDashboard = new DashboardPage();
