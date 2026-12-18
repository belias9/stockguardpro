const logsApi = {
    cashier: params => api.get(`/cashier/log?${qs(params || {})}`),
    stock: params => api.get(`/inventory/stock-log?${qs(params || {})}`)
};
