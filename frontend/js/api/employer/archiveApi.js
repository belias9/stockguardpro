const archiveApi = {
    status: () => api.get('/archive/status'),
    policy: () => api.get('/archive/policy'),
    updatePolicy: data => api.put('/archive/policy', data),
    search: params => api.get(`/archive?${qs(params)}`),
    retrieve: id => api.get(`/archive/${id}`)
};
