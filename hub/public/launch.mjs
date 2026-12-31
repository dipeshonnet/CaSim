const [, , id, view] = location.pathname.split('/');
try {
  const response = await fetch(`/api/v1/sessions/${encodeURIComponent(id)}/launch`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ view }),
  });
  const data = await response.json();
  if (!response.ok) throw new Error(data.error);
  const form = document.createElement('form');
  form.method = 'POST';
  form.action = data.url;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'code';
  field.value = data.code;
  form.append(field);
  document.body.append(form);
  form.submit();
} catch (error) {
  document.querySelector('#message').textContent = error.message;
}
