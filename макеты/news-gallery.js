const reduceGalleryMotion = matchMedia('(prefers-reduced-motion: reduce)');

document.querySelectorAll('.news-gallery, .news-related').forEach(gallery => {
  const track = gallery.querySelector('.news-gallery__track, .news-related__track');
  const slides = [...track.children];
  const navigation = gallery.querySelector('.news-gallery__nav, .news-related__nav');
  const counter = navigation.querySelector('[data-gallery-index]');
  const total = navigation.querySelector('[data-gallery-total]');
  if (total) total.textContent = String(slides.length).padStart(2, '0');

  const currentIndex = () => {
    const left = track.scrollLeft;
    return slides.reduce((nearest, slide, index) => {
      const distance = Math.abs(slide.offsetLeft - left);
      return distance < Math.abs(slides[nearest].offsetLeft - left) ? index : nearest;
    }, 0);
  };

  const showSlide = index => track.scrollTo({
    left: slides[index].offsetLeft,
    behavior: reduceGalleryMotion.matches ? 'instant' : 'smooth'
  });

  const step = direction => showSlide(
    (currentIndex() + direction + slides.length) % slides.length
  );

  navigation.querySelector('[data-slide-prev]')?.addEventListener('click', () => step(-1));
  navigation.querySelector('[data-slide-next]')?.addEventListener('click', () => step(1));

  track.addEventListener('scroll', () => {
    const label = String(currentIndex() + 1).padStart(2, '0');
    if (counter.textContent !== label) counter.textContent = label;
  }, { passive: true });

  track.addEventListener('keydown', event => {
    if (event.target !== track || track.scrollWidth <= track.clientWidth) return;
    const key = event.key;
    if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(key)) return;
    event.preventDefault();
    if (key === 'Home') showSlide(0);
    else if (key === 'End') showSlide(slides.length - 1);
    else step(key === 'ArrowLeft' ? -1 : 1);
  });

  track.classList.add('is-enhanced');
  navigation.hidden = false;
});
