/** the SPA's one way to move: push the path and let App's popstate listener re-render */
export function navigate(path: string, options?: { replace?: boolean }) {
  if (options?.replace) history.replaceState(null, '', path)
  else history.pushState(null, '', path)
  window.dispatchEvent(new PopStateEvent('popstate'))
}
