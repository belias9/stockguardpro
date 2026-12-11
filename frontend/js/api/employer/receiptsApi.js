const receiptsApi = {
    list: (params) => api.get(`/receipts?${qs(params)}`),
    get: (id) => api.get(`/receipts/${id}`),
    create: (data) => api.post('/receipts', data),
    update: (id, data) => api.put(`/receipts/${id}`, data),
    priceApprovals: (params = {}) => api.get(`/receipts/price-approvals?${qs(params)}`),
    approvePrice: (id, data = {}) => api.put(`/receipts/price-approval/${id}/approve`, data),
    rejectPrice: (id, data) => api.put(`/receipts/price-approval/${id}/reject`, data),
    confirmPayment: (id, data) => api.put(`/receipts/${id}/confirm-payment`, data),
    disputePayment: (id, data) => api.put(`/receipts/${id}/dispute-payment`, data),
    cancel: (id, data) => api.put(`/receipts/${id}/cancel`, data),
    requestRefund: (id, data) => api.post(`/receipts/${id}/refund-request`, data),
    approveRefund: id => api.put(`/receipts/${id}/refund-approve`, {}),
    confirmRefundReturn: id => api.put(`/receipts/${id}/refund-confirm-return`, {}),
    sendWhatsApp: (id) => api.post(`/receipts/${id}/send-whatsapp`, {})
};
