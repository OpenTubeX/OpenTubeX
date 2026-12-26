// YouTube redirects can point to a bare domain, such as `example.org/shop`
const SCHEMELESS_DOMAIN_URL_PATTERN = /^(?:\/\/)?[^./?#:@\s]+(?:\.[^./?#:@\s]+)+(?::\d+)?(?:[/?#]|$)/

function externalUrl(endpoint) {
  const rawUrl = endpoint?.toURL()
  if (!rawUrl) return null

  let url = URL.parse(rawUrl)
  if (['youtube.com', 'www.youtube.com'].includes(url?.hostname) && url.pathname === '/redirect') {
    const target = url.searchParams.get('q')
    url = URL.parse(SCHEMELESS_DOMAIN_URL_PATTERN.test(target) ? `https://${target.replace(/^\/\//, '')}` : target)
  }

  return ['http:', 'https:'].includes(url?.protocol) ? url.href : null
}

function proxiedFaviconUrl(icons) {
  const rawUrl = (icons.find(icon => icon.width >= 32) ?? icons.at(-1))?.url
  if (!rawUrl) return null

  const url = URL.parse(rawUrl)
  return url?.protocol === 'https:' && /^encrypted-tbn\d+\.gstatic\.com$/.test(url.hostname) && url.pathname === '/favicon-tbn'
    ? url.href
    : null
}

export function getChannelAboutLinks(about) {
  const links = about.primary_links ?? about.metadata?.links ?? []

  return links.flatMap(link => {
    const url = externalUrl(link.endpoint ?? link.link?.endpoint)
    const title = link.title?.text
    const iconUrl = proxiedFaviconUrl(link.icon ?? link.favicon ?? [])
    return url && title ? [{ title, url, iconUrl }] : []
  })
}
