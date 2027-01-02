const cashierApi = {
    getSession: () => api.get('/cashier/session'),
    getPending: () => api.get('/cashier/pending'),
    confirm: (id, data) => api.post(`/cashier/confirm/${id}`, data),
    dispute: (id, data) => api.post(`/cashier/dispute/${id}`, data),
    confirmPurchasePayment: (id, data) => api.post(`/cashier/purchase/${id}/confirm-payment`, data),
    getPendingExpenses: () => api.get('/cashier/expenses/pending'),
    confirmExpensePayment: (id, data) => api.post(`/cashier/expenses/${id}/confirm-payment`, data),
    getReport: (date) => api.get(`/cashier/report?date=${date || ''}`),
    close: (data) => api.post('/cashier/close', data),
    listSessions: (params) => api.get(`/cashier/sessions?${qs(params)}`)
    ,confirmHandover: (id, data) => api.post(`/cashier/sessions/${id}/confirm-handover`, data),
    reopen: id => api.post(`/cashier/sessions/${id}/reopen`)
};
