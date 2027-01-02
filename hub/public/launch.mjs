document.querySelector('#close-case').onclick = () => {
  window.close();
  document.querySelector('#message').textContent = 'If the window stays open, close this tab manually.';
};
const [, , id, view] = location.pathname.split('/');
const retry = document.querySelector('#retry');
retry.onclick = () => location.reload();
try {
  if (!['professor', 'participant', 'projection'].includes(view)) throw new Error();
  const response = await fetch(`/api/v1/sessions/${encodeURIComponent(id)}/launch`, {
    method: 'POST', signal: AbortSignal.timeout(10000), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ view }),
  });
  const data = await response.json();
  if (!response.ok) throw Object.assign(new Error(data.error), { status: response.status });
  if (!data.url || !data.code) throw new Error();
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
  document.querySelector('h1').textContent = 'Case unavailable';
  document.querySelector('#message').textContent = error.status < 500 && error.message
    ? error.message : 'The simulation could not be reached. Try again in a moment or close this window.';
  retry.hidden = false;
}
