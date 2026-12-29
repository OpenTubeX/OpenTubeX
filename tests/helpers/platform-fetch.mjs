/**
 * Answers requests with the response the handler returns for them.
 * @param {(url: URL) => Response} handler
 */
export function fakeFetch(handler) {
  const requests = []
  const fetch = async (url, init) => {
    requests.push({ url: new URL(url), init })
    return handler(new URL(url))
  }
  return { fetch, requests }
}
