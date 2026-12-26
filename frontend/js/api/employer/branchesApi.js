const branchesApi = {
    list: (params = {}) => api.get(`/branches?${qs(params)}`),
    get: (id) => api.get(`/branches/${id}`),
    create: (data) => api.post('/branches', data),
    update: (id, data) => api.put(`/branches/${id}`, data),
    assignManager: (id, managerId) => api.put(`/branches/${id}/manager-assignment`, { managerId }),
    deactivate: (id, reason) => api.put(`/branches/${id}/deactivate`, { reason }),
    reactivate: (id, reason = '') => api.put(`/branches/${id}/reactivate`, { reason }),
    requestDelete: (id, reason) => api.del(`/branches/${id}`, { reason }),
    requestRestore: (id, reason) => api.post(`/branches/${id}/restore-request`, { reason })
};

const warehousesApi = {
    list: (params) => api.get(`/warehouses?${qs(params)}`),
    create: (data) => api.post('/warehouses', data),
    update: (id, data) => api.put(`/warehouses/${id}`, data),
    assignManager: (id, managerId) => api.put(`/warehouses/${id}/manager-assignment`, { managerId }),
    assignmentCandidates: (id) => api.get(`/warehouses/${id}/assignment-candidates`),
    deactivate: (id, reason) => api.put(`/warehouses/${id}/deactivate`, { reason }),
    reactivate: (id, reason = '') => api.put(`/warehouses/${id}/reactivate`, { reason }),
    requestDelete: (id, reason) => api.del(`/warehouses/${id}`, { reason }),
    requestRestore: (id, reason) => api.post(`/warehouses/${id}/restore-request`, { reason })
};
