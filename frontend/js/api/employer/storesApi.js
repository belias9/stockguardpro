const storesApi = {
    list: params => api.get(`/stores?${qs(params)}`),
    create: data => api.post('/stores', data),
    update: (id, data) => api.put(`/stores/${id}`, data),
    deactivate: id => api.del(`/stores/${id}`)
};
