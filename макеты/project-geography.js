'use strict';

const byId = id => document.getElementById('geography-' + id);
const place = byId('place');
const type = byId('type');
const typeOptions = ['', 'Коммерческая недвижимость', 'Промышленные объекты', 'Инфраструктурные объекты'];
const mapView = byId('map-view');
const listView = byId('list-view');
const preview = byId('preview');
const results = byId('results');
const loading = byId('loading');
const empty = byId('empty');
const noPhotos = byId('no-photos');
const reset = byId('reset');
const mapError = byId('map-error');
const loadError = byId('load-error');
const switches = [...document.querySelectorAll('[data-geography-view]')];
const desktop = matchMedia('(min-width: 768px)');
const params = new URLSearchParams(location.search);
const requestedView = params.get('view');
let view = ['map', 'list'].includes(requestedView) ? requestedView : desktop.matches ? 'map' : 'list';
let mapUnavailable = false;
let mapRequest;
let map;
let markers;
let yandexMap;
let yandexClusters;
let selected;
let lastMarker;
let projects = [];
let filtered = [];
let listDirty = true;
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
  for (const [key, value] of [['place', place.value.trim()], ['type', type.value], ['view', view]]) {
    if (value) url.searchParams.set(key, value);
    else url.searchParams.delete(key);
  }
  history.replaceState(history.state, '', url);
}

function resizeMap() {
  map?.invalidateSize({ pan: false });
  yandexMap?.container.fitToViewport();
}

function closePreview(restoreFocus = false) {
  preview.hidden = true;
  preview.replaceChildren();
  selected = null;
  resizeMap();
  if (map) {
    for (const marker of markers.getLayers()) {
      marker.getElement()?.classList.remove('is-selected');
    }
    if (restoreFocus) {
      const markerElement = lastMarker?.getElement();
      if (markerElement?.isConnected) markerElement.focus();
      else map.getContainer().focus();
    }
  } else if (restoreFocus && yandexMap) {
    byId('map').focus();
  }
  lastMarker = null;
}

function projectFacts(project) {
  const list = node('dl', 'geography-preview__facts');
  const facts = [{ label: 'Локация', parts: [project.address || project.location] }, ...(project.facts || [])];

  for (const { label, parts } of facts) {
    const row = node('div');
    const value = node('dd');
    for (const part of parts) {
      if (typeof part === 'string') value.append(part);
      else {
        const link = node('a', 'fs-link', part.text);
        link.href = part.href;
        value.append(link);
      }
    }
    row.append(node('dt', '', label + ': '), value);
    list.append(row);
  }
  return list;
}

function openPreview(project, marker) {
  closePreview();
  selected = project;
  lastMarker = marker;
  const card = node('div', 'geography-preview__card');
  const close = node('button', 'geography-preview__close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Закрыть карточку проекта');
  close.addEventListener('click', () => closePreview(true));
  const body = node('div', 'geography-preview__body');
  body.append(node('h2', '', project.title), projectFacts(project));
  if (project.href) {
    const link = node('a', 'category-systems__more geography-preview__link', 'О проекте');
    link.href = project.href;
    body.append(link);
  }
  if (project.image) {
    const photo = projectPhoto(project, true);
    photo.className = 'geography-preview__image';
    card.append(photo);
  }
  card.append(body, close);
  preview.append(card);
  preview.hidden = false;
  marker?.getElement()?.classList.add('is-selected');
  resizeMap();
  if (map) map.panTo(project.coordinates, { animate: false });
  else yandexMap.setCenter(project.coordinates, undefined, { duration: 0 });
  close.focus({ preventScroll: true });
  if (!desktop.matches) preview.scrollIntoView({ block: 'nearest' });
}

function showCluster(members, marker) {
  closePreview();
  lastMarker = marker;
  const card = node('div', 'geography-preview__card');
  const body = node('div', 'geography-preview__body');
  body.append(node('h2', '', 'Объекты на этой отметке'));
  const close = node('button', 'geography-preview__close', '×');
  close.type = 'button';
  close.setAttribute('aria-label', 'Закрыть список объектов');
  close.addEventListener('click', () => closePreview(true));
  const buttons = node('div', 'geography-cluster-list');
  for (const project of members) {
    const button = node('button', 'category-systems__more', project.title);
    button.type = 'button';
    button.addEventListener('click', () => openPreview(project, marker));
    buttons.append(button);
  }
  body.append(buttons);
  card.append(body, close);
  preview.append(card);
  preview.hidden = false;
  resizeMap();
  if (marker) map.panTo(marker.getLatLng(), { animate: false });
  close.focus({ preventScroll: true });
  if (!desktop.matches) preview.scrollIntoView({ block: 'nearest' });
}

function renderMarkers() {
  markers.clearLayers();
  const groups = [];
  for (const project of filtered) {
    const pixel = map.project(project.coordinates);
    const group = groups.find(item => item.pixel.distanceTo(pixel) < 40);
    if (group) group.projects.push(project);
    else groups.push({ pixel, projects: [project] });
  }

  for (const { projects: members } of groups) {
    const first = members[0];
    const cluster = members.length > 1;
    const bounds = L.latLngBounds(members.map(project => project.coordinates));
    const label = cluster ? 'Показать объекты, ' + members.length : first.title;
    const icon = L.divIcon({
      className: 'geography-marker',
      html: cluster ? '<span class="geography-marker__cluster">' + members.length + '</span>'
        : '<span class="geography-marker__dot"></span>',
      iconSize: [44, 44],
      iconAnchor: [22, 22]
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
    if (!cluster && filtered.length === 1) {
      const locality = node('span', '', first.places[0] || first.location);
      marker.bindTooltip(locality, {
        permanent: true, direction: 'top', offset: [0, -14], className: 'geography-marker-label'
      });
    }
    if (members.includes(selected)) {
      marker.getElement().classList.add('is-selected');
      lastMarker = marker;
    }
    marker.on('click', () => {
      if (!cluster) openPreview(first, marker);
      else if (map.getZoom() < map.getMaxZoom() && !bounds.getSouthWest().equals(bounds.getNorthEast())) {
        closePreview();
        const zoom = Math.min(map.getMaxZoom(), Math.max(map.getZoom() + 1, map.getBoundsZoom(bounds, false, L.point(96, 96))));
        const focused = document.activeElement === markerElement;
        map.setView(bounds.getCenter(), zoom, { animate: false });
        if (focused) {
          const firstVisible = markers.getLayers().find(pin => map.getBounds().contains(pin.getLatLng()));
          (firstVisible?.getElement() || map.getContainer()).focus({ preventScroll: true });
        }
      } else showCluster(members, marker);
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
  const placemarks = filtered.map(project => {
    const placemark = new api.Placemark(project.coordinates, { project }, {
      preset: 'islands#redDotIcon',
      openBalloonOnClick: false
    });
    placemark.events.add('click', () => openPreview(project));
    return placemark;
  });
  yandexClusters.removeAll();
  yandexClusters.add(placemarks);
  if (placemarks.length === 1) {
    yandexMap.setCenter(filtered[0].coordinates, 12, { duration: 0 });
  } else {
    yandexMap.setBounds(yandexClusters.getBounds(), { checkZoomRange: true, zoomMargin: 48, duration: 0 });
  }
}

async function loadYandexMap(key) {
  const api = await loadYandexApi(key);
  const container = byId('map');
  yandexMap = new api.Map(container, { center: [55, 52], zoom: 4, controls: ['zoomControl'] });
  container.tabIndex = 0;
  yandexMap.behaviors.disable('scrollZoom');
  yandexClusters = new api.Clusterer({
    preset: 'islands#redClusterIcons',
    clusterDisableClickZoom: true,
    clusterOpenBalloonOnClick: false
  });
  yandexClusters.events.add('click', event => {
    const cluster = event.get('target');
    if (typeof cluster.getGeoObjects !== 'function') return;
    const members = cluster.getGeoObjects().map(object => object.properties.get('project'));
    const [start, end] = cluster.getBounds();
    if (start[0] === end[0] && start[1] === end[1] || yandexMap.getZoom() >= 18) {
      showCluster(members);
      return;
    }
    closePreview();
    const center = cluster.geometry.getCoordinates();
    yandexMap.setCenter(center, yandexMap.getZoom() + 1, { checkZoomRange: true, duration: 0 });
  });
  yandexMap.geoObjects.add(yandexClusters);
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
        mapDirty = true;
        console.warn('Яндекс Карты недоступны. Загружаем обзорную карту.', error);
      }
    }
    const geography = await readJson('project-geography-basemap.geojson');
    if (!window.L) throw new Error('Leaflet');
    // The user may have selected the list while the map was loading.
    map = L.map(byId('map'), {
      zoomControl: false, scrollWheelZoom: false, minZoom: 2, maxZoom: 13, worldCopyJump: true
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
    switchView('list');
    saveState();
  }
}

function switchView(next) {
  view = next;
  const showMap = view === 'map' && filtered.length > 0;
  const cardProjects = view === 'list' ? filtered.filter(project => project.image) : [];
  mapView.hidden = !showMap;
  listView.hidden = cardProjects.length === 0;
  noPhotos.hidden = view !== 'list' || !filtered.length || cardProjects.length > 0;
  for (const button of switches) {
    const active = button.dataset.geographyView === view;
    button.classList.toggle('is-active', active);
    button.setAttribute('aria-pressed', String(active));
    button.disabled = mapUnavailable && button.dataset.geographyView === 'map';
  }
  if (showMap) {
    mapRequest ??= loadMap();
    renderMap();
  }
  if (view === 'list' && listDirty) {
    results.replaceChildren(...cardProjects.map(projectCard));
    listDirty = false;
  }
}

function applyFilters(writeState = true) {
  const query = normalizePlace(place.value);
  const exactPlace = knownPlaces.has(query);
  filtered = projects.filter(project =>
    (!type.value || project.type === type.value) &&
    (!query || project.placeKeys.some(key => exactPlace ? key === query : key.includes(query))));
  reset.hidden = !query && !type.value;
  empty.hidden = filtered.length > 0;
  closePreview();
  listDirty = true;
  mapDirty = true;
  switchView(view);
  if (writeState) saveState();
}

async function start() {
  try {
    const data = await readJson('project-geography-data.json');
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
  type.value = typeOptions.includes(requestedType) ? requestedType : '';
  const closePlaceOptions = setupDropdown(place, placeOptions.sort((a, b) => a.localeCompare(b, 'ru')));
  const closeTypeOptions = setupDropdown(type, typeOptions);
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
  preview.addEventListener('keydown', event => {
    if (event.key === 'Escape') closePreview(true);
  });
  for (const button of switches) {
    button.addEventListener('click', () => {
      switchView(button.dataset.geographyView);
      saveState();
    });
  }
  applyFilters(false);
}

start();
