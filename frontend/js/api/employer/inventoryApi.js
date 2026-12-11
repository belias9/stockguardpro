const inventoryApi = {
    list: (params) => api.get(`/inventory?${qs(params)}`),
    lowStock: () => api.get('/inventory/low-stock'),
    options: () => api.get('/inventory/options'),
    storeOptions: (params = {}) => api.get(`/inventory/store-options?${qs(params)}`),
    get: (id) => api.get(`/inventory/${id}`),
    create: (data) => api.post('/inventory', data),
    importItems: (data) => api.post('/inventory/import', data),
    update: (id, data) => api.put(`/inventory/${id}`, data),
    setSellingPrice: (id, sellingPrice) => api.patch(`/inventory/${id}/selling-price`, { sellingPrice }),
    adjust: (id, data) => api.post(`/inventory/${id}/adjust`, data),
    remove: (id) => api.del(`/inventory/${id}`)
};
