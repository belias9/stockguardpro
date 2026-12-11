const branchesApi = {
    list: (params = {}) => api.get(`/branches?${qs(params)}`),
    get: (id) => api.get(`/branches/${id}`),
    create: (data) => api.post('/branches', data),
    update: (id, data) => api.put(`/branches/${id}`, data),
    assignManager: (id, managerId) => api.put(`/branches/${id}/manager-assignment`, { managerId }),
    deactivate: (id) => api.del(`/branches/${id}`)
};

const warehousesApi = {
    list: (params) => api.get(`/warehouses?${qs(params)}`),
    create: (data) => api.post('/warehouses', data),
    update: (id, data) => api.put(`/warehouses/${id}`, data),
    assignManager: (id, managerId) => api.put(`/warehouses/${id}/manager-assignment`, { managerId }),
    assignmentCandidates: (id) => api.get(`/warehouses/${id}/assignment-candidates`),
    deactivate: (id) => api.del(`/warehouses/${id}`)
};
