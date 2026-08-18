import { createRemoteProjectsApi } from './projectsApi';

describe('remote projects API school registry contract', () => {
  test('sends school preview as multipart and keeps commit JSON explicit', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      post: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const file = new File([new Uint8Array([1, 2])], 'schools.xlsx');

    await api.previewSiteImport(7, file);
    await api.commitSiteImport(7, {
      importId: 'id',
      expectedSourceRevision: 0,
      varianceReason: 'approved source',
    });

    expect(client.post).toHaveBeenNthCalledWith(
      1,
      '/projects/7/site-imports/preview',
      expect.any(FormData)
    );
    expect(client.post.mock.calls[0][1].get('file')).toBe(file);
    expect(client.post).toHaveBeenNthCalledWith(2, '/projects/7/site-imports/commit', {
      importId: 'id',
      expectedSourceRevision: 0,
      varianceReason: 'approved source',
    });
  });

  test('uses encoded project paths and preserves filters for school registry history', async () => {
    const client = {
      get: jest.fn().mockResolvedValue({ data: {} }),
      post: jest.fn().mockResolvedValue({ data: {} }),
    };
    const api = createRemoteProjectsApi(client);
    const params = { page: 2, pageSize: 25 };

    await api.listSites('north/7', params);
    await api.listSiteImports('north/7', params);
    await api.listSiteImportIssues('north/7', params);

    expect(client.get).toHaveBeenNthCalledWith(1, '/projects/north%2F7/sites', { params });
    expect(client.get).toHaveBeenNthCalledWith(2, '/projects/north%2F7/site-imports', { params });
    expect(client.get).toHaveBeenNthCalledWith(3, '/projects/north%2F7/site-import-issues', { params });
  });
});
