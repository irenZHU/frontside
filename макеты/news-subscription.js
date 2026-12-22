(() => {
  const dialog = document.querySelector('#news-subscription');
  const form = dialog.querySelector('form');
  const email = form.elements.namedItem('email');
  const submit = form.querySelector('[type="submit"]');
  const error = dialog.querySelector('[role="alert"]');
  const success = dialog.querySelector('[role="status"]');

  document.querySelector('.news-intro__subscribe').addEventListener('click', () => dialog.showModal());
  dialog.querySelector('.form-modal__close').addEventListener('click', () => dialog.close());

  function showError(message) {
    error.textContent = message;
    error.hidden = false;
  }

  email.addEventListener('invalid', () => {
    email.setAttribute('aria-invalid', 'true');
    showError('Укажите корректный адрес электронной почты, например name@example.com.');
  });

  email.addEventListener('input', () => {
    email.removeAttribute('aria-invalid');
    error.hidden = true;
  });

  form.addEventListener('submit', async event => {
    event.preventDefault();
    error.hidden = true;
    const endpoint = form.dataset.subscriptionEndpoint;
    if (!endpoint) {
      showError('Подписка пока недоступна.');
      return;
    }

    submit.disabled = true;
    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify(Object.fromEntries(new FormData(form)))
      });
      if (!response.ok || (await response.json()).saved !== true) {
        showError('Не удалось оформить подписку. Попробуйте ещё раз.');
        return;
      }
      form.reset();
      form.hidden = true;
      success.hidden = false;
      success.tabIndex = -1;
      success.focus();
    } catch {
      showError('Не удалось оформить подписку. Попробуйте ещё раз.');
    } finally {
      submit.disabled = false;
    }
  });
})();
