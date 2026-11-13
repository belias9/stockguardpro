const subscriptionApi = {
    current: () => api.get('/subscriptions/current'),
    plans: () => api.get('/subscriptions/plans'),
    payments: () => api.get('/subscriptions/payments'),
    requestPayment: data => api.post('/subscriptions/payments', data)
};
