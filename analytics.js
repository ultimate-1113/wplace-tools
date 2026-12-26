// Shared URLs can contain a link-only template ID. Keep those pages first-party.
if (!location.search && !location.hash) {
  const start = () => {
    const beacon = document.createElement("script");
    beacon.dataset.cfBeacon = '{"token":"d6bd2c0d2fca4165b0b5faa0d853c779"}';
    beacon.src = "https://static.cloudflareinsights.com/beacon.min.js";
    const tag = document.createElement("script");
    tag.src = "https://www.googletagmanager.com/gtag/js?id=G-FSQYW6S77K";
    window.dataLayer ??= [];
    window.gtag = function () { window.dataLayer.push(arguments); };
    window.gtag("js", new Date());
    window.gtag("config", "G-FSQYW6S77K");
    document.head.append(beacon, tag);
  };
  if (window.requestIdleCallback) window.requestIdleCallback(start, { timeout: 1500 });
  else setTimeout(start, 0);
}
