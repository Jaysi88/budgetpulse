'use strict';
/* CrewPulse branding. Change the name, short name and tagline here only.
   The page, service worker cache and manifest are all read from APP.
   manifest.webmanifest is the first-visit copy of appManifest() — tests keep them identical.
   Saved data stays under the existing budgetpulse.* storage keys so a rename does not wipe the phone. */
const APP = {
  name: 'CrewPulse',
  shortName: 'CrewPulse',
  tagline: 'Offline budget calendar'
};
const APP_CACHE_VERSION = 6;
function appSlug() {
  return String(APP.shortName || APP.name || 'app').toLowerCase().replace(/[^a-z0-9]+/g, '') || 'app';
}
function appCacheName() {
  return appSlug() + '-v' + APP_CACHE_VERSION;
}
function appManifest() {
  return {
    name: APP.name + ' — ' + APP.tagline,
    short_name: APP.shortName,
    description: APP.tagline,
    start_url: './',
    scope: './',
    display: 'standalone',
    orientation: 'portrait',
    background_color: '#150a35',
    theme_color: '#1b0d45',
    icons: [
      { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any maskable' }
    ]
  };
}
