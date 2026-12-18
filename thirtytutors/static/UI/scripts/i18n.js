// ThirtyTutors - the interface language in the browser (classic script, loaded first on every page, see index.html).
//
// The server embeds the active language and English (the fallback) in <script type="application/json" id="i18nData">
// (see i18n.py), so t() works as soon as this script has run. Other scripts, ES modules included, call window.t.
//
//   t(key, params)   the message of `key` with its {name} placeholders filled from `params`: the active language, else
//                    English, else the key itself. A text value is wrapped in Unicode isolates, so that a name or a key
//                    name in another script (an Arabic sentence with a Latin profile name) cannot reorder the sentence.
//   tn(base, count, params)
//                    a sentence with a count: picks the message `<base>.<category>` of the plural category that the
//                    language gives `count` (zero, one, two, few, many or other; `<base>.other` is the one every language
//                    has) and fills {count} with the number written for the language, besides `params`.
//   window.i18n      { lang, dir, script, locale, has, formatNumber, formatList, formatShortDate, formatDateTime,
//                    formatDuration, formatPercent }: the language of the page and the formatters of numbers, lists,
//                    dates and durations for its locale.

(function () {
  const FIRST_STRONG_ISOLATE = '\u2068';
  const POP_ISOLATE = '\u2069';

  const element = document.getElementById('i18nData');
  const data = element ? JSON.parse(element.textContent) : { lang: 'en', dir: 'ltr', script: 'latin', messages: {}, fallback: {} };
  const reportedKeys = new Set();

  function interpolate(template, params) {
    return template.replace(/\{(\w+)\}/g, (placeholder, name) => {
      if (!params || !(name in params)) return placeholder;
      const value = params[name];
      return typeof value === 'string' && value !== '' ? FIRST_STRONG_ISOLATE + value + POP_ISOLATE : String(value);
    });
  }

  function t(key, params) {
    let message = data.messages[key];
    if (typeof message !== 'string') message = data.fallback[key];
    if (typeof message !== 'string') {
      if (!reportedKeys.has(key)) {
        reportedKeys.add(key);
        console.warn(`[i18n] missing translation key "${key}"`);
      }
      return key;
    }
    return interpolate(message, params);
  }

  // The language tag the Intl formatters use; English when the browser does not know the page's tag.
  const locale = (() => {
    try {
      return Intl.getCanonicalLocales(data.lang)[0];
    } catch (error) {
      return 'en';
    }
  })();

  function unitText(value, unit) {
    return new Intl.NumberFormat(locale, { style: 'unit', unit, unitDisplay: 'short' }).format(value);
  }

  const pluralRules = new Intl.PluralRules(locale);

  function formatNumber(value, options) {
    return new Intl.NumberFormat(locale, options).format(value);
  }

  function tn(base, count, params) {
    const category = pluralRules.select(count);
    const key = [`${base}.${category}`, `${base}.other`].find((candidate) => typeof data.messages[candidate] === 'string')
      || `${base}.other`;
    return t(key, { ...params, count: formatNumber(count) });
  }

  window.i18n = {
    lang: data.lang,
    dir: data.dir,
    script: data.script,
    locale,

    /** Whether a message exists (in the language or in English). */
    has(key) {
      return typeof data.messages[key] === 'string' || typeof data.fallback[key] === 'string';
    },

    /** A number written for the language; `options` are those of Intl.NumberFormat. */
    formatNumber,

    /** A list of texts joined the way the language does it ("A, B and C"). */
    formatList(items) {
      return new Intl.ListFormat(locale, { style: 'long', type: 'conjunction' }).format(items);
    },

    /** A date as day and short month (a Date, a timestamp or an ISO string). */
    formatShortDate(value) {
      return new Date(value).toLocaleDateString(locale, { month: 'short', day: 'numeric' });
    },
    /** A date and time (a Date, a timestamp or an ISO string) in the language of the page. */
    formatDateTime(value) {
      return new Date(value).toLocaleString(locale, { dateStyle: 'medium', timeStyle: 'short' });
    },

    /** A length of time given in seconds, in whole minutes, or hours and minutes: "42 min", "2 hr 5 min". */
    formatDuration(seconds) {
      const minutes = Math.floor((seconds || 0) / 60);
      if (minutes < 60) return unitText(minutes, 'minute');
      const hours = Math.floor(minutes / 60);
      const rest = minutes % 60;
      return rest === 0 ? unitText(hours, 'hour') : `${unitText(hours, 'hour')} ${unitText(rest, 'minute')}`;
    },

    /** A fraction (0 to 1) as a percentage: "45%". */
    formatPercent(fraction) {
      return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 0 }).format(fraction);
    },
  };
  window.t = t;
  window.tn = tn;
})();
