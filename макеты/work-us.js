(() => {
  const photos = [...document.querySelectorAll('#careers-photos img')];
  const gallery = document.querySelector('[data-careers-gallery]');
  const progress = gallery.querySelector('.careers-hero__progress');
  const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
  const slideDuration = 6000;
  const indicators = photos.map(() => {
    const indicator = progress.appendChild(document.createElement('span'));
    indicator.appendChild(document.createElement('i'));
    return indicator;
  });
  let currentPhoto = 0;
  let timer;
  let progressAnimation;
  let photoAnimation;

  function stopAutoplay() {
    clearTimeout(timer);
    progressAnimation?.cancel();
  }

  function scheduleAutoplay() {
    stopAutoplay();
    if (reducedMotion.matches || document.hidden) return;
    photos[(currentPhoto + 1) % photos.length].loading = 'eager';
    progressAnimation = indicators[currentPhoto].firstElementChild.animate(
      [{ transform: 'scaleX(0)' }, { transform: 'scaleX(1)' }],
      { duration: slideDuration }
    );
    timer = setTimeout(changePhoto, slideDuration);
  }

  async function changePhoto() {
    if (reducedMotion.matches || document.hidden) return;
    const next = (currentPhoto + 1) % photos.length;
    const photo = photos[next];
    photo.loading = 'eager';

    try {
      await photo.decode();
    } catch {
      scheduleAutoplay();
      return;
    }
    if (reducedMotion.matches || document.hidden) return;

    const outgoing = photos[currentPhoto];
    photoAnimation?.cancel();
    photos.forEach(item => {
      item.classList.remove('is-outgoing');
      item.hidden = item !== photo && item !== outgoing;
    });
    if (photo !== outgoing && !reducedMotion.matches) {
      outgoing.classList.add('is-outgoing');
      photo.animate([{ transform: 'scale(1.06)' }, { transform: 'scale(1)' }], { duration: 7000, easing: 'ease-out' });
      photoAnimation = photo.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 1200, easing: 'ease' });
      photoAnimation.onfinish = () => {
        outgoing.classList.remove('is-outgoing');
        if (photos[currentPhoto] !== outgoing) outgoing.hidden = true;
      };
    } else {
      outgoing.hidden = outgoing !== photo;
    }
    currentPhoto = next;
    indicators.forEach((indicator, index) => {
      indicator.classList.toggle('is-active', index === next);
      indicator.classList.toggle('is-done', index < next);
    });
    scheduleAutoplay();
  }

  reducedMotion.addEventListener('change', scheduleAutoplay);
  document.addEventListener('visibilitychange', scheduleAutoplay);
  indicators[0].classList.add('is-active');
  gallery.hidden = false;
  scheduleAutoplay();

  const introduction = document.querySelector('.careers-values__intro p');
  if (!reducedMotion.matches && 'IntersectionObserver' in window) {
    let wordIndex = 0;
    const words = introduction.textContent.split(/(\s+)/).map(part => {
      if (!part.trim()) return document.createTextNode(part);
      const word = document.createElement('span');
      word.className = 'reveal-word';
      word.style.setProperty('--word-delay', `${wordIndex++ * 24}ms`);
      word.textContent = part;
      return word;
    });
    introduction.replaceChildren(...words);

    const observer = new IntersectionObserver(([entry]) => {
      if (!entry.isIntersecting) return;
      introduction.classList.add('is-revealed');
      observer.disconnect();
    }, { threshold: .25, rootMargin: '0px 0px -10% 0px' });
    observer.observe(introduction);
  }

  const params = new URLSearchParams(location.search);
  const jobs = document.querySelector('[data-careers-jobs]');
  const empty = document.querySelector('[data-careers-empty]');
  const video = document.querySelector('[data-careers-video]');
  jobs.hidden = params.get('vacancies') === 'empty';
  empty.hidden = !jobs.hidden;
  video.hidden = params.get('video') === 'off';
  if (!video.hidden) {
    const cover = video.querySelector('.careers-video__cover');
    const player = video.querySelector('video');
    cover.addEventListener('click', () => {
      player.hidden = false;
      cover.hidden = true;
      player.focus({ preventScroll: true });
      player.play().catch(() => {
        // The native controls remain available if playback cannot start automatically.
      });
    }, { once: true });
  }

  const dialog = document.getElementById('careers-apply');
  const form = dialog.querySelector('[data-careers-form]');
  const panel = dialog.querySelector('[data-careers-panel]');
  const success = dialog.querySelector('[data-careers-success]');
  const successTitle = document.getElementById('careers-success-title');
  const fields = [...form.querySelectorAll('input, textarea')];
  let opener;

  function setError(field, message) {
    const id = 'careers-error-' + field.name;
    let error = document.getElementById(id);
    if (message) {
      if (!error) {
        error = document.createElement('span');
        error.className = 'careers-dialog__error';
        error.id = id;
        const label = field.closest('label');
        if (field.type === 'checkbox') label.after(error);
        else label.append(error);
      }
      error.textContent = message;
      field.setAttribute('aria-invalid', 'true');
      field.setAttribute('aria-describedby', id);
      return;
    }
    error?.remove();
    field.removeAttribute('aria-invalid');
    field.removeAttribute('aria-describedby');
  }

  function validate(field) {
    if (field.name === 'privacy' && !field.checked) return 'Подтвердите согласие на обработку персональных данных.';
    if (field.required && !field.value.trim()) return 'Заполните это поле.';
    if (field.name === 'phone' && field.value.replace(/\D/g, '').length < 11) return 'Введите телефон полностью.';
    if (field.validity.typeMismatch) {
      return field.type === 'email' ? 'Введите адрес электронной почты.' : 'Введите ссылку целиком.';
    }
    return '';
  }

  function resetDialog() {
    form.reset();
    for (const field of fields) setError(field, '');
    panel.hidden = false;
    success.hidden = true;
    dialog.setAttribute('aria-labelledby', 'careers-dialog-title');
  }

  for (const trigger of document.querySelectorAll('[data-careers-apply]')) {
    trigger.addEventListener('click', () => {
      opener = trigger;
      resetDialog();
      form.elements.position.value = trigger.dataset.careersApply;
      dialog.showModal();
    });
  }

  for (const button of dialog.querySelectorAll('[data-careers-close]')) {
    button.addEventListener('click', () => dialog.close());
  }

  dialog.addEventListener('click', event => {
    if (event.target !== dialog) return;
    const bounds = dialog.getBoundingClientRect();
    if (event.clientX < bounds.left || event.clientX > bounds.right ||
        event.clientY < bounds.top || event.clientY > bounds.bottom) dialog.close();
  });

  dialog.addEventListener('close', () => opener?.focus({ preventScroll: true }));

  form.addEventListener('input', event => {
    const field = event.target;
    if (field.getAttribute('aria-invalid') === 'true') setError(field, validate(field));
  });

  form.addEventListener('submit', event => {
    event.preventDefault();
    let firstInvalid;
    for (const field of fields) {
      const message = validate(field);
      setError(field, message);
      if (message) firstInvalid ??= field;
    }
    if (firstInvalid) {
      firstInvalid.focus();
      return;
    }

    // Local design preview. The production careers form needs its own submission endpoint.
    form.reset();
    panel.hidden = true;
    success.hidden = false;
    dialog.setAttribute('aria-labelledby', successTitle.id);
    successTitle.focus();
  });
})();
