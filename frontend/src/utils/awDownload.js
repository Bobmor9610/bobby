const readBlobText = (blob) => (typeof blob.text === 'function' ? blob.text() : new Promise((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(String(reader.result));
  reader.onerror = () => reject(reader.error);
  reader.readAsText(blob);
}));

// With responseType 'blob' an error body arrives as a Blob; parse it so the error code reaches the message map.
export async function parseBlobError(error) {
  const body = error?.response?.data;
  if (typeof Blob !== 'undefined' && body instanceof Blob) {
    try { error.response.data = JSON.parse(await readBlobText(body)); } catch { error.response.data = {}; }
  }
  return error;
}

// GET a blob; on failure rethrow with the JSON error body parsed.
export async function getBlob(api, path, config = {}) {
  try { return (await api.get(path, { ...config, responseType: 'blob' })).data; } catch (error) { throw await parseBlobError(error); }
}

export async function downloadBlob(api, path, filename, config = {}) {
  const blob = await getBlob(api, path, config);
  const url = URL.createObjectURL(blob);
  try { const a = document.createElement('a'); a.href = url; a.download = filename; document.body.appendChild(a); a.click(); a.remove(); }
  finally { window.setTimeout(() => URL.revokeObjectURL(url), 1000); }
}
