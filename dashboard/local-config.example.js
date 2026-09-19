// Copy to local-config.js (gitignored) only when serving this folder yourself —
// the local server at http://127.0.0.1:6601/ generates this for you, so the
// normal path needs no file at all. There is no key and no login: the store is
// a Postgres on your own machine, reachable on loopback only.
//
// `url` is whichever origin serves the API. Point it at your own static server
// (proxying /rest/v1/ and /auth/v1/ through to 6601) rather than at 6601
// directly — the client sends an x-retry-count header the API does not list in
// Access-Control-Allow-Headers, so a cross-origin page is refused at preflight.
window.TOKENTOOL_CONFIG = {
  url: "http://127.0.0.1:6699",
  anonKey: "local",
  email: "local@tokenburn",
  local: true
};
