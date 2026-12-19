// The form is present only while the host accepts requests.
const request = document.querySelector('#request');
const form = request.querySelector('form');
const alertBox = form.querySelector('[role=alert]');
if (location.hash === '#request') request.open = true;

form.addEventListener('submit', async (event) => {
  event.preventDefault();
  const button = form.querySelector('button');
  if (button.disabled) return;
  button.disabled = true;
  alertBox.hidden = true;
  try {
    const response = await fetch('/api/access-requests', {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(Object.fromEntries(new FormData(form))),
    });
    const data = await response.json();
    if (!response.ok || !data.ok) {
      alertBox.textContent = data.error || 'Could not send this request. Try again.';
      alertBox.hidden = false;
      return;
    }
    form.reset();
    form.hidden = true;
    request.querySelector('[role=status]').hidden = false;
  } catch {
    alertBox.textContent = 'Could not reach this server. Check your connection and try again.';
    alertBox.hidden = false;
  } finally {
    button.disabled = false;
  }
});
