'use strict';

const byId = id => document.getElementById('geography-' + id);
const place = byId('place');
const type = byId('type');
// Категории и порядок совпадают с фильтром раздела «Проекты».
const categoryOptions = [
  '',
  'Производственные объекты',
  'Логистические центры и склады',
  'Спортивные сооружения',
  'Транспортная инфраструктура',
  'Торгово-развлекательные центры',
  'Административные и общественные здания',
  'Разное',
];
const mapView = byId('map-view');
const listView = byId('list-view');
const results = byId('results');
const loading = byId('loading');
const empty = byId('empty');
const noPhotos = byId('no-photos');
const reset = byId('reset');
const mapError = byId('map-error');
const loadError = byId('load-error');
const params = new URLSearchParams(location.search);
const clusterRevealLimit = 10;
let mapUnavailable = false;
let mapRequest;
let map;
let markers;
let yandexMap;
let yandexClusters;
let yandexPoints;
let zoomedCluster = new Set();
let revealedProjects = new Set();
let projects = [];
let filtered = [];
let mapDirty = true;
let knownPlaces;

const normalizePlace = value => value.toLocaleLowerCase('ru')
  .replaceAll('ё', 'е').replace(/[‐‑–—]/g, '-').replace(/\s+/g, ' ').trim();

function node(tag, className, content) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (content) element.textContent = content;
  return element;
}

function setupDropdown(field, values) {
  const toggle = document.getElementById(field.id + '-toggle');
  const list = document.getElementById(field.getAttribute('aria-controls'));
  let activeOption;

  function setExpanded(expanded) {
    list.hidden = !expanded;
    field.setAttribute('aria-expanded', String(expanded));
    toggle.setAttribute('aria-expanded', String(expanded));
    field.removeAttribute('aria-activedescendant');
    activeOption = undefined;
  }

  function showOptions() {
    const query = field.readOnly ? '' : normalizePlace(field.value);
    const matches = query ? values.filter(value => normalizePlace(value).includes(query)) : values;
    if (!matches.length) {
      setExpanded(false);
      return false;
    }

    const options = matches.map((value, index) => {
      const option = node('div', 'geography-option', value || field.placeholder);
      option.id = field.id + '-option-' + index;
      option.dataset.value = value;
      option.setAttribute('role', 'option');
      const current = value === field.value;
      option.setAttribute('aria-selected', String(current));
      option.toggleAttribute('data-current', current);
      return option;
    });
    list.replaceChildren(...options);
    setExpanded(true);
    list.scrollTop = 0;
    return true;
  }

  function chooseOption(option) {
    field.value = option.dataset.value;
    setExpanded(false);
    field.focus();
    applyFilters();
  }

  field.addEventListener('input', showOptions);
  field.addEventListener('click', () => {
    if (list.hidden) showOptions();
  });
  field.addEventListener('blur', () => setExpanded(false));
  toggle.addEventListener('mousedown', event => event.preventDefault());
  toggle.addEventListener('click', () => {
    field.focus();
    if (list.hidden) showOptions();
    else setExpanded(false);
  });

  list.addEventListener('mousedown', event => {
    if (event.target.closest('.geography-option')) event.preventDefault();
  });
  list.addEventListener('click', event => {
    const option = event.target.closest('.geography-option');
    if (option) chooseOption(option);
  });

  field.addEventListener('keydown', event => {
    if (event.isComposing) return;
    if (event.key === 'Escape' && !list.hidden) {
      event.preventDefault();
      setExpanded(false);
      return;
    }

    if (event.key === 'Enter' || (field.readOnly && event.key === ' ')) {
      if (activeOption) {
        event.preventDefault();
        chooseOption(activeOption);
      } else if (field.readOnly) {
        event.preventDefault();
        if (list.hidden) showOptions();
        else setExpanded(false);
      }
      return;
    }

    if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return;
    if (list.hidden && !showOptions()) return;

    event.preventDefault();
    const forward = event.key === 'ArrowDown';
    const next = forward ? activeOption?.nextElementSibling : activeOption?.previousElementSibling;
    activeOption = next || (forward ? list.firstElementChild : list.lastElementChild);
    for (const option of list.children) {
      option.setAttribute('aria-selected', String(option === activeOption));
    }
    field.setAttribute('aria-activedescendant', activeOption.id);
    activeOption.scrollIntoView({ block: 'nearest' });
  });

  field.disabled = false;
  toggle.disabled = false;
  return () => setExpanded(false);
}

function projectBadges(project) {
  const badges = node('div', 'project-card__badges');
  for (const system of project.systems) badges.append(node('span', '', system));
  return badges;
}

function projectPhoto(project, eager = false) {
  const photo = node('img');
  photo.src = project.image;
  photo.alt = '';
  photo.loading = eager ? 'eager' : 'lazy';
  photo.decoding = 'async';
  if (project.imagePosition) photo.style.objectPosition = project.imagePosition;
  return photo;
}

function projectCard(project) {
  const card = node('article', 'project-item');
  const title = node(project.href ? 'a' : 'span', 'project-card__name', project.title);
  if (project.href) title.href = project.href;
  const heading = node('h2', 'geography-project__name');
  heading.append(title);
  const details = node('div', 'project-card__details');
  details.append(heading, node('p', 'geography-project__location', project.location));
  if (project.systems.length) details.append(projectBadges(project));
  const cover = node(project.href ? 'a' : 'div', 'project-card');
  if (project.href) {
    cover.href = project.href;
    cover.setAttribute('aria-label', project.title);
    cover.tabIndex = -1;
  }
  cover.append(projectPhoto(project));
  card.append(cover, details);
  return card;
}

function saveState() {
  const url = new URL(location.href);
  url.searchParams.delete('view');
  for (const [key, value] of [['place', place.value.trim()], ['type', type.value]]) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  history.replaceState(history.state, '', url);
}

function resizeMap() {
  map?.invalidateSize({ pan: false });
  yandexMap?.container.fitToViewport();
}

const markerPreview = node('a', 'geography-marker-preview');
const markerPreviewFallback = 'img/geography-facade-placeholder.jpg';
let markerPreviewCloseTimer;
markerPreview.hidden = true;
document.body.append(markerPreview);

function hideMarkerPreview() {
  clearTimeout(markerPreviewCloseTimer);
  markerPreview.hidden = true;
}

function scheduleMarkerPreviewClose() {
  clearTimeout(markerPreviewCloseTimer);
  markerPreviewCloseTimer = setTimeout(() => {
    if (!markerPreview.matches(':hover, :focus-within')) hideMarkerPreview();
  }, 350);
}

function showMarkerPreview(project, x, y) {
  clearTimeout(markerPreviewCloseTimer);
  if (project.href) markerPreview.href = project.href;
  else markerPreview.removeAttribute('href');

  const copy = node('div', 'geography-marker-preview__copy');
  copy.append(node('strong', '', project.title), node('span', '', project.address || project.location));
  const photo = projectPhoto(project.image ? project : { image: markerPreviewFallback }, true);
  if (project.image) {
    photo.addEventListener('error', () => {
      photo.style.removeProperty('object-position');
      photo.src = markerPreviewFallback;
    }, { once: true });
  }

  markerPreview.replaceChildren(photo, copy);
  markerPreview.hidden = false;
  const { width, height } = markerPreview.getBoundingClientRect();
  markerPreview.style.left = Math.max(8, Math.min(x - width / 2, innerWidth - width - 8)) + 'px';
  markerPreview.style.top = Math.max(8, y - height - 24) + 'px';

  markerPreview.getAnimations().forEach(animation => animation.cancel());
  markerPreview.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: 320,
    easing: 'ease-in-out'
  });
}

markerPreview.addEventListener('mouseenter', () => clearTimeout(markerPreviewCloseTimer));
markerPreview.addEventListener('mouseleave', scheduleMarkerPreviewClose);
markerPreview.addEventListener('blur', scheduleMarkerPreviewClose);
addEventListener('keydown', event => {
  if (event.key === 'Escape' && !markerPreview.hidden) hideMarkerPreview();
});
addEventListener('scroll', hideMarkerPreview, { passive: true });
addEventListener('resize', hideMarkerPreview);

function revealOnClick(members) {
  return members.length <= clusterRevealLimit || members.some(project => zoomedCluster.has(project.id));
}

function separatePointOffsets(points) {
  const placed = [];
  const minDistance = 48;
  const isOccupied = (x, y) => placed.some(([otherX, otherY]) =>
    Math.hypot(x - otherX, y - otherY) < minDistance);

  return points.map(([x, y]) => {
    let dx = 0;
    let dy = 0;
    // Offsets are in screen pixels, so the project coordinates stay intact.
    for (let ring = 1; isOccupied(x + dx, y + dy); ring += 1) {
      const positions = ring * 6;
      const radius = ring * 50;
      for (let position = 0; position < positions; position += 1) {
        const angle = 2 * Math.PI * position / positions;
        dx = Math.round(radius * Math.cos(angle));
        dy = Math.round(radius * Math.sin(angle));
        if (!isOccupied(x + dx, y + dy)) break;
      }
    }
    placed.push([x + dx, y + dy]);
    return [dx, dy];
  });
}

function openLeafletCluster(members, marker, bounds) {
  const currentZoom = map.getZoom();
  const sameLocation = bounds.getSouthWest().equals(bounds.getNorthEast());
  const reveal = sameLocation || revealOnClick(members) || currentZoom >= map.getMaxZoom();
  const projectIds = new Set(members.map(project => project.id));
  const restoreFocus = document.activeElement === marker.getElement();
  const fitZoom = sameLocation ? currentZoom : map.getBoundsZoom(bounds, false, L.point(96, 96));
  const zoom = Math.min(map.getMaxZoom(), Math.max(currentZoom + (reveal ? 0 : 1), fitZoom));
  zoomedCluster = reveal ? new Set() : projectIds;
  if (reveal) revealedProjects = projectIds;
  hideMarkerPreview();
  map.setView(bounds.getCenter(), zoom, { animate: false });
  if (zoom === currentZoom) renderMarkers();

  if (restoreFocus) {
    const firstVisible = markers.getLayers().find(pin => map.getBounds().contains(pin.getLatLng()));
    (firstVisible?.getElement() || map.getContainer()).focus({ preventScroll: true });
  }
}

function renderMarkers() {
  markers.clearLayers();
  const groups = [];
  const singlePoints = [];
  for (const project of filtered) {
    if (revealedProjects.has(project.id)) {
      singlePoints.push({ projects: [project] });
      continue;
    }
    const pixel = map.project(project.coordinates);
    const group = groups.find(item => item.pixel.distanceTo(pixel) < 40);
    if (group) group.projects.push(project);
    else groups.push({ pixel, projects: [project] });
  }

  const offsets = separatePointOffsets(singlePoints.map(({ projects: [project] }) => {
    const { x, y } = map.project(project.coordinates);
    return [x, y];
  }));
  const offsetById = new Map(singlePoints.map(({ projects: [project] }, index) => [project.id, offsets[index]]));

  for (const { projects: members } of [...groups, ...singlePoints]) {
    const first = members[0];
    const cluster = members.length > 1;
    const bounds = L.latLngBounds(members.map(project => project.coordinates));
    const label = cluster ? 'Показать объекты, ' + members.length : first.title;
    const [dx, dy] = offsetById.get(first.id) || [0, 0];
    const icon = L.divIcon({
      className: 'geography-marker',
      html: cluster ? '<span class="geography-marker__cluster">' + members.length + '</span>'
        : '<span class="geography-marker__dot"></span>',
      iconSize: [44, 44],
      iconAnchor: [22 - dx, 22 - dy]
    });
    const marker = L.marker(bounds.getCenter(), { icon, title: label });
    marker.addTo(markers);
    const markerElement = marker.getElement();
    markerElement.setAttribute('aria-label', label);
    markerElement.addEventListener('keydown', event => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      event.preventDefault();
      event.stopPropagation();
      markerElement.click();
    });
    if (!cluster) {
      const show = () => {
        const rect = markerElement.getBoundingClientRect();
        showMarkerPreview(first, rect.left + rect.width / 2, rect.top + rect.height / 2);
      };
      markerElement.addEventListener('mouseenter', show);
      markerElement.addEventListener('focus', show);
      markerElement.addEventListener('mouseleave', scheduleMarkerPreviewClose);
      markerElement.addEventListener('blur', scheduleMarkerPreviewClose);
    }
    marker.on('click', () => {
      if (!cluster) location.assign(first.href);
      else openLeafletCluster(members, marker, bounds);
    });
  }
}

const mapBackgroundLabels = [
  ['Россия', [57.7, 58.7], true],
  ['Казахстан', [48.0, 67.4], true],
  ['Беларусь', [53.6, 27.4], true],
  ['Санкт-Петербург', [59.9386, 30.3141]],
  ['Москва', [55.7558, 37.6173]],
  ['Казань', [55.7961, 49.1064]],
  ['Екатеринбург', [56.8389, 60.6057]],
  ['Новосибирск', [55.0302, 82.9204]],
  ['Алматы', [43.2389, 76.8897]]
];

function renderMap() {
  if ((!map && !yandexMap) || mapView.hidden) return;
  resizeMap();
  if (!mapDirty || !filtered.length) return;
  mapDirty = false;
  if (yandexMap) {
    renderYandexProjects();
    return;
  }
  const bounds = L.latLngBounds(filtered.map(project => project.coordinates));
  map.fitBounds(bounds, {
    paddingTopLeft: [52, 68],
    paddingBottomRight: [52, 52],
    maxZoom: 10,
    animate: false
  });
  renderMarkers();
}

function readJson(path) {
  return fetch(path).then(response => {
    if (!response.ok) throw new Error(path);
    return response.json();
  });
}

function loadYandexApi(key) {
  return new Promise((resolve, reject) => {
    const url = new URL('https://api-maps.yandex.ru/2.1/');
    url.search = new URLSearchParams({ apikey: key, lang: 'ru_RU' });
    const script = document.createElement('script');
    script.src = url.href;
    const timeout = setTimeout(() => {
      script.remove();
      reject(new Error('Тайм-аут Яндекс Карт'));
    }, 10000);
    const failed = () => {
      clearTimeout(timeout);
      reject(new Error('Яндекс Карты недоступны'));
    };
    script.addEventListener('error', failed, { once: true });
    script.addEventListener('load', () => {
      if (!window.ymaps) return failed();
      window.ymaps.ready(() => {
        clearTimeout(timeout);
        resolve(window.ymaps);
      }, failed);
    }, { once: true });
    document.head.append(script);
  });
}

function renderYandexProjects() {
  const api = window.ymaps;
  const markerLayout = api.templateLayoutFactory.createClass(
    '<span class="geography-marker geography-marker--yandex" data-project-id="{{ properties.project.id }}"><span class="geography-marker__dot"></span></span>'
  );
  const placemarks = filtered.map(project => {
    const placemark = new api.Placemark(project.coordinates, { project }, {
      iconLayout: markerLayout,
      iconOffset: [-22, -22],
      iconShape: { type: 'Circle', coordinates: [22, 22], radius: 20 },
      openBalloonOnClick: false
    });
    const markerElement = () => byId('map').querySelector('.geography-marker[data-project-id="' + CSS.escape(project.id) + '"]');
    placemark.events.add('mouseenter', () => {
      const marker = markerElement();
      if (!marker) return;
      marker.classList.add('is-hovered');
      const rect = marker.getBoundingClientRect();
      showMarkerPreview(project, rect.left + rect.width / 2, rect.top + rect.height / 2);
    });
    placemark.events.add('mouseleave', () => {
      markerElement()?.classList.remove('is-hovered');
      scheduleMarkerPreviewClose();
    });
    placemark.events.add('click', () => location.assign(project.href));
    return placemark;
  });
  yandexPoints.removeAll();
  yandexClusters.removeAll();
  yandexClusters.add(placemarks);
  if (placemarks.length === 1) {
    yandexMap.setCenter(filtered[0].coordinates, 12, { duration: 0 });
  } else {
    yandexMap.setBounds(yandexClusters.getBounds(), { checkZoomRange: true, zoomMargin: 48, duration: 0 });
  }
}

function separateYandexPoints() {
  const placemarks = yandexPoints.toArray();
  if (!placemarks.length) return;
  const projection = yandexMap.options.get('projection');
  const zoom = yandexMap.getZoom();
  const offsets = separatePointOffsets(placemarks.map(placemark =>
    projection.toGlobalPixels(placemark.geometry.getCoordinates(), zoom)));
  placemarks.forEach((placemark, index) => {
    const [dx, dy] = offsets[index];
    placemark.options.set('iconOffset', [dx - 22, dy - 22]);
  });
}

function revealYandexPoints(placemarks) {
  const previousPoints = yandexPoints.toArray();
  yandexPoints.removeAll();
  for (const point of previousPoints) point.options.set('iconOffset', [-22, -22]);
  if (previousPoints.length) yandexClusters.add(previousPoints);
  yandexClusters.remove(placemarks);
  for (const placemark of placemarks) yandexPoints.add(placemark);
  separateYandexPoints();
}

async function openYandexCluster(cluster) {
  const placemarks = cluster.getGeoObjects();
  const members = placemarks.map(placemark => placemark.properties.get('project'));
  const bounds = cluster.getBounds();
  const center = cluster.geometry.getCoordinates();
  const [start, end] = bounds;
  const sameLocation = start[0] === end[0] && start[1] === end[1];
  const currentZoom = yandexMap.getZoom();
  const reveal = sameLocation || revealOnClick(members) || currentZoom >= 18;
  const activeCluster = reveal ? new Set() : new Set(members.map(project => project.id));
  zoomedCluster = activeCluster;
  hideMarkerPreview();
  if (reveal) revealYandexPoints(placemarks);
  if (sameLocation) return;

  try {
    await yandexMap.setBounds(bounds, { zoomMargin: 48, duration: 0 });
    if (zoomedCluster !== activeCluster) return;
    const zoom = Math.max(currentZoom + (reveal ? 0 : 1), yandexMap.getZoom());
    if (zoom > yandexMap.getZoom()) await yandexMap.setCenter(center, zoom, { duration: 0 });
  } catch {
    if (!reveal && zoomedCluster === activeCluster) revealYandexPoints(placemarks);
  }
}

async function loadYandexMap(key) {
  const api = await loadYandexApi(key);
  const container = byId('map');
  yandexMap = new api.Map(container, { center: [55, 52], zoom: 4, controls: ['zoomControl'] });
  container.tabIndex = 0;
  yandexMap.behaviors.enable('scrollZoom');
  yandexClusters = new api.Clusterer({
    preset: 'islands#redClusterIcons',
    clusterDisableClickZoom: true,
    clusterOpenBalloonOnClick: false
  });
  yandexClusters.events.add('click', event => {
    const cluster = event.get('target');
    if (typeof cluster.getGeoObjects === 'function') openYandexCluster(cluster);
  });
  yandexPoints = new api.GeoObjectCollection();
  yandexMap.geoObjects.add(yandexClusters);
  yandexMap.geoObjects.add(yandexPoints);
  yandexMap.events.add('boundschange', event => {
    if (event.get('oldZoom') !== event.get('newZoom')) separateYandexPoints();
  });
  new ResizeObserver(() => {
    if (!mapView.hidden) resizeMap();
  }).observe(container);
  renderMap();
}

async function loadMap() {
  try {
    // Use a browser key authorized for the preview or deployed domain.
    const key = document.querySelector('meta[name="yandex-maps-api-key"]')?.content.trim();
    if (key) {
      try {
        await loadYandexMap(key);
        return;
      } catch (error) {
        yandexMap?.destroy();
        yandexMap = undefined;
        yandexClusters = undefined;
        yandexPoints = undefined;
        mapDirty = true;
        console.warn('Яндекс Карты недоступны. Загружаем обзорную карту.', error);
      }
    }
    const geography = await readJson('project-geography-basemap.geojson');
    if (!window.L) throw new Error('Leaflet');
    // The user may have selected the list while the map was loading.
    map = L.map(byId('map'), {
      zoomControl: false, scrollWheelZoom: true, minZoom: 2, maxZoom: 13, worldCopyJump: true
    }).setView([55, 52], 3);
    L.control.zoom({ position: 'topright', zoomInTitle: 'Приблизить', zoomOutTitle: 'Отдалить' }).addTo(map);
    map.attributionControl.setPrefix(false);
    map.attributionControl.addAttribution('<a href="https://www.naturalearthdata.com/">Natural Earth</a>');
    map.getContainer().setAttribute('role', 'region');
    L.geoJSON(geography, {
      interactive: false,
      style: { color: '#c8cbc7', weight: 1, fillColor: '#ecece7', fillOpacity: 1 }
    }).addTo(map);
    const overviewLabels = L.layerGroup();
    for (const [name, coordinates, country] of mapBackgroundLabels) {
      L.marker(coordinates, {
        zIndexOffset: -1000,
        interactive: false,
        keyboard: false,
        icon: L.divIcon({
          className: country ? 'geography-map-label geography-map-label--country' : 'geography-map-label',
          html: name,
          iconSize: [112, 20],
          iconAnchor: country ? [56, 10] : [56, 31]
        })
      }).addTo(overviewLabels);
    }
    markers = L.layerGroup().addTo(map);
    const updateZoom = () => {
      if (map.getZoom() <= 6) overviewLabels.addTo(map);
      else overviewLabels.removeFrom(map);
      renderMarkers();
    };
    map.on('zoomend', updateZoom);
    updateZoom();
    new ResizeObserver(() => {
      if (!mapView.hidden) map.invalidateSize({ pan: false });
    }).observe(byId('map'));
    renderMap();
  } catch (error) {
    console.error(error);
    mapUnavailable = true;
    byId('map').hidden = true;
    mapError.hidden = false;
    renderResults();
  }
}

function renderResults() {
  const showMap = !mapUnavailable && filtered.length > 0;
  mapView.hidden = !showMap;
  if (showMap) {
    mapRequest ??= loadMap();
    renderMap();
  }
  if (mapUnavailable) {
    const cardProjects = filtered.filter(project => project.image);
    listView.hidden = !cardProjects.length;
    noPhotos.hidden = !filtered.length || cardProjects.length > 0;
    results.replaceChildren(...cardProjects.map(projectCard));
  }
}

function applyFilters(writeState = true) {
  const query = normalizePlace(place.value);
  const exactPlace = knownPlaces.has(query);
  filtered = projects.filter(project =>
    (!type.value || project.category === type.value || project.type === type.value) &&
    (!query || project.placeKeys.some(key => exactPlace ? key === query : key.includes(query))));
  reset.hidden = !query && !type.value;
  empty.hidden = filtered.length > 0;
  zoomedCluster = new Set();
  revealedProjects = new Set();
  hideMarkerPreview();
  mapDirty = true;
  renderResults();
  if (writeState) saveState();
}

async function start() {
  try {
    const data = await readJson('project-geography-data.json?v=20261209-categories');
    projects = data.map(project => ({
      ...project,
      placeKeys: project.places.map(normalizePlace)
    }));
  } catch (error) {
    console.error(error);
    loadError.hidden = false;
    return;
  } finally {
    loading.hidden = true;
  }

  const placeOptions = [...new Set(projects.flatMap(project => project.places))];
  knownPlaces = new Set(placeOptions.map(normalizePlace));
  place.value = params.get('place') || '';
  const requestedType = params.get('type');
  // Ранее сохранённые ссылки продолжают фильтровать по исходному типу объекта.
  const knownType = categoryOptions.includes(requestedType) || projects.some(project => project.type === requestedType);
  type.value = knownType ? requestedType : '';
  const closePlaceOptions = setupDropdown(place, placeOptions.sort((a, b) => a.localeCompare(b, 'ru')));
  const closeTypeOptions = setupDropdown(type, categoryOptions);
  place.addEventListener('input', () => applyFilters());
  const closeFilters = () => {
    closePlaceOptions();
    closeTypeOptions();
  };
  byId('filters').addEventListener('submit', event => {
    event.preventDefault();
    closeFilters();
    applyFilters();
  });
  const clear = () => {
    closeFilters();
    place.value = '';
    type.value = '';
    place.focus();
    applyFilters();
  };
  reset.addEventListener('click', clear);
  empty.querySelector('button')?.addEventListener('click', clear);
  applyFilters(false);
}

start();
