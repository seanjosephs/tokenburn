// Who may talk to the store from a browser.
//
// The store binds to loopback and has no auth, which keeps other machines out
// and does nothing about the browser on this one: any page you visit can send a
// request to 127.0.0.1. So the two headers a browser sets and a page cannot
// forge are checked on every request. A request with no Origin (the helper,
// curl, a backup script) is not a browser and passes.
export function allowedOrigins(port) {
  return [`http://127.0.0.1:${port}`, `http://localhost:${port}`, 'tauri://localhost']
}

export function originAllowed(origin, port) {
  if (!origin) return true
  if (allowedOrigins(port).includes(origin)) return true
  // The Tokenburn extension. Chrome only lets an extension reach this host after
  // the person grants it, so the scheme is the check.
  return /^chrome-extension:\/\/[a-p]{32}$/.test(origin)
}

// DNS rebinding: a hostile page can point its own name at 127.0.0.1, which makes
// its requests same-origin to itself. The Host header still carries that name.
export function hostAllowed(host, port) {
  return host === `127.0.0.1:${port}` || host === `localhost:${port}`
}
