const subscriptionApi = {
    current: () => api.get('/subscription/current'),
    plans: () => api.get('/subscription/plans'),
    payments: () => api.get('/subscription/payments'),
    requestPayment: data => api.post('/subscription/payments', data),
    paymentStatus: id => api.get(`/subscription/payments/${id}/status`)
};
