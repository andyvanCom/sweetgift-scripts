/* SweetGift | New Year selection. Catalog facts and category membership are server-owned. */
(function () {
  'use strict';
  var API = 'https://app.sweetgift.ru/api/proposals/catalog';
  function esc(value) { return String(value == null ? '' : value).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#039;' }[c]; }); }
  function normalized(value) { return String(value || '').toLocaleLowerCase('ru-RU').replace(/ё/g, 'е').trim(); }
  function button(text, attributes) { return '<button type="button" class="vb-p9f__button t-btnflex t-btnflex_md" ' + (attributes || '') + '><span class="t-btnflex__text">' + esc(text) + '</span></button>'; }
  function init(root) {
    if (root.dataset.sgReady) return;
    root.dataset.sgReady = 'yes';
    var mount = root.querySelector('[data-sg-newyear-proposal]'), products = [], selected = new Map(), limit = 24, maximum = 48;
    var categories = new Set(['baskets', 'boxes']), ingredients = new Set(), perishable = 'all';
    mount.innerHTML = '<p role="status">Загружаем новогодние подарки…</p>';
    function publish() {
      var payload = { source: 'new_year', mount: root.querySelector('[data-sg-proposal-mount]'), productKeys: Array.from(selected.keys()) };
      if (window.SG && window.SG.proposal) window.SG.proposal.update(payload);
      else { window.SG = window.SG || {}; window.SG.proposalPending = (window.SG.proposalPending || []).filter(function (item) { return item.mount !== payload.mount; }); window.SG.proposalPending.push(payload); }
      document.dispatchEvent(new CustomEvent('sg:proposal-selection', { detail: payload }));
    }
    function renderResults() {
      var matches = products.filter(function (p) {
        return p.categories.some(function (c) { return categories.has(c); }) && (perishable === 'all' || p.perishable === (perishable === 'yes')) && Array.from(ingredients).every(function (i) { return p.ingredients.some(function (actual) { return normalized(actual) === i; }); });
      });
      root.querySelector('[data-sg-result-count]').textContent = 'Подходит подарков: ' + matches.length;
      root.querySelector('[data-sg-results]').innerHTML = matches.length ? matches.slice(0, limit).map(function (p) {
        var added = selected.has(p.productKey);
        return '<article class="vb-p9f__product"><a href="' + esc(p.url) + '" target="_blank" rel="noopener">' + (p.image ? '<img src="' + esc(p.image) + '" alt="' + esc(p.title) + '" loading="lazy" width="320" height="320">' : '') + '<h3>' + esc(p.title) + '</h3></a><p class="vb-p9f__price">' + esc(new Intl.NumberFormat('ru-RU').format(p.price)) + ' ₽</p>' + (p.perishable ? '<p class="vb-p9f__storage">❄️ Со скоропортящимися продуктами</p>' : '') + '<p class="vb-p9f__composition">' + esc(p.description || p.composition) + '</p>' + button(added ? 'Добавлено — удалить' : 'Добавить в презентацию', 'data-sg-toggle="' + esc(p.productKey) + '" aria-pressed="' + added + '"') + '</article>';
      }).join('') : '<p>Подходящих подарков нет. Измените категории или ингредиенты.</p>';
      root.querySelector('[data-sg-more]').hidden = matches.length <= limit;
      root.querySelector('[data-sg-chosen-count]').textContent = 'В презентации: ' + selected.size + ' из ' + maximum;
      root.querySelector('[data-sg-chosen]').innerHTML = selected.size ? Array.from(selected.values()).map(function (p) { return '<li><span>' + esc(p.title) + ' · ' + esc(new Intl.NumberFormat('ru-RU').format(p.price)) + ' ₽</span>' + button('Удалить', 'data-sg-toggle="' + esc(p.productKey) + '" aria-label="' + esc('Удалить ' + p.title) + '"') + '</li>'; }).join('') : '<li>Добавляйте понравившиеся подарки из списка. Выбор сохраняется при смене фильтров.</li>';
      publish();
    }
    function render() {
      var names = Array.from(new Set(products.flatMap(function (p) { return p.ingredients; }))).sort(function (a, b) { return a.localeCompare(b, 'ru'); });
      mount.innerHTML = '<div class="vb-p9f__filters"><fieldset><legend>Какие подарки показать</legend><label><input type="checkbox" data-sg-category="baskets" checked> Новогодние корзины</label><label><input type="checkbox" data-sg-category="boxes" checked> Новогодние наборы</label></fieldset><label>Скоропортящиеся<select data-sg-perishable><option value="all">Все</option><option value="yes">Со скоропортящимися продуктами</option><option value="no">Без скоропортящихся продуктов</option></select></label><details><summary>Подобрать по ингредиентам</summary><p class="vb-p9f__note">Покажем подарки со всеми выбранными ингредиентами.</p><label>Найти ингредиент<input type="search" data-sg-ingredient-search placeholder="Например, сыр или шоколад"></label><div class="vb-p9f__ingredients">' + names.map(function (name) { return '<label><input type="checkbox" data-sg-ingredient="' + esc(normalized(name)) + '"> ' + esc(name) + '</label>'; }).join('') + '</div></details>' + button('Сбросить фильтры', 'data-sg-reset') + '</div><div class="vb-p9f__selection"><h3 data-sg-chosen-count></h3><ul data-sg-chosen></ul><p role="status" data-sg-selection-status></p><div data-sg-proposal-mount></div></div><p role="status" data-sg-result-count></p><div class="vb-p9f__products" data-sg-results></div>' + button('Показать ещё', 'data-sg-more');
      renderResults();
    }
    function load() {
      fetch(API, { signal: AbortSignal.timeout(45_000) }).then(function (response) { if (!response.ok) throw new Error(); return response.json(); }).then(function (data) { products = data.products; maximum = data.maxSelection; render(); }).catch(function () { mount.innerHTML = '<p role="alert">Не удалось загрузить подарки. Попробуйте ещё раз.</p>' + button('Повторить загрузку', 'data-sg-retry'); });
    }
    root.addEventListener('change', function (event) {
      var el = event.target;
      if (el.hasAttribute('data-sg-category')) { var c = el.dataset.sgCategory; if (el.checked) categories.add(c); else categories.delete(c); }
      else if (el.hasAttribute('data-sg-ingredient')) { var i = el.dataset.sgIngredient; if (el.checked) ingredients.add(i); else ingredients.delete(i); }
      else if (el.hasAttribute('data-sg-perishable')) perishable = el.value;
      else return;
      limit = 24; renderResults();
    });
    root.addEventListener('input', function (event) {
      if (!event.target.hasAttribute('data-sg-ingredient-search')) return;
      var query = normalized(event.target.value);
      root.querySelectorAll('[data-sg-ingredient]').forEach(function (el) { el.parentElement.hidden = normalized(el.dataset.sgIngredient).indexOf(query) === -1; });
    });
    root.addEventListener('click', function (event) {
      var el = event.target.closest('button'); if (!el || !root.contains(el)) return;
      if (el.hasAttribute('data-sg-toggle')) {
        var key = el.dataset.sgToggle;
        if (selected.has(key)) selected.delete(key);
        else if (selected.size < maximum) selected.set(key, products.find(function (p) { return p.productKey === key; }));
        else { root.querySelector('[data-sg-selection-status]').textContent = 'В одну презентацию можно добавить до ' + maximum + ' подарков.'; return; }
        renderResults(); root.querySelector('[data-sg-selection-status]').textContent = 'Выбрано подарков: ' + selected.size;
      } else if (el.hasAttribute('data-sg-more')) { limit += 24; renderResults(); }
      else if (el.hasAttribute('data-sg-reset')) { ingredients.clear(); categories = new Set(['baskets', 'boxes']); perishable = 'all'; limit = 24; root.querySelectorAll('[data-sg-ingredient]').forEach(function (input) { input.checked = false; input.parentElement.hidden = false; }); root.querySelectorAll('[data-sg-category]').forEach(function (input) { input.checked = true; }); root.querySelector('[data-sg-perishable]').value = 'all'; root.querySelector('[data-sg-ingredient-search]').value = ''; renderResults(); }
      else if (el.hasAttribute('data-sg-retry')) load();
    });
    load();
  }
  function boot() { document.querySelectorAll('.vb-p9f').forEach(function (root) { if (root.querySelector('[data-sg-newyear-proposal]')) init(root); }); }
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', boot); else boot();
})();
