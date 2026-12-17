export async function api(path, method = 'GET', body = {}) {
  const response = await fetch('/api/' + path, method === 'GET' ? {} : {
    method,
    headers: { 'Content-Type': 'application/json', 'X-BomDiaIA': '1' },
    body: JSON.stringify(body),
  });
  const data = await response.json();
  if (response.status === 401 && path !== 'login') location.assign('/login');
  if (!response.ok) throw new Error(data.error || 'A solicitação falhou.');
  return data;
}
