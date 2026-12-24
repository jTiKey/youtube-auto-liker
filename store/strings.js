// Texts of the store images, from store/locales/<lang>.json. The language is
// the page's ?lang= (a folder name in _locales/, English by default).
// Loaded before fake-chrome.js. The file is read synchronously so the texts
// are there at render time. Exposes storeStrings.
const storeStrings = (() => {
  'use strict';

  const params = new URLSearchParams(location.search.slice(1).replace(/;/g, '&'));
  const lang = params.get('lang') || 'en';
  const locale = lang.replace('_', '-');

  function readJson(url) {
    const xhr = new XMLHttpRequest();
    xhr.open('GET', url, false);
    xhr.send();
    if (xhr.status !== 200) throw new Error(`${url}: ${xhr.status}`);
    return JSON.parse(xhr.responseText);
  }

  const strings = readJson(`/store/locales/${lang}.json`);
  document.documentElement.lang = locale; // fonts and line breaking

  // Fills in the data-t attributes; elements whose text is empty are removed.
  function apply() {
    document.querySelectorAll('[data-t]').forEach((el) => {
      const text = strings[el.dataset.t];
      if (text === undefined) throw new Error(`Missing text: ${el.dataset.t}`);
      if (text) el.innerHTML = text;
      else el.remove();
    });
  }

  // Shrinks the heading until fits() is true.
  function shrink(heading, fits) {
    let size = parseFloat(getComputedStyle(heading).fontSize);
    while (!fits() && size > 20) {
      size -= 1;
      heading.style.fontSize = `${size}px`;
    }
  }

  return { lang, locale, strings, readJson, apply, shrink };
})();
