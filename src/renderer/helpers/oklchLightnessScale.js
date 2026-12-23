// Chromium 119 computes a relative oklch() lightness that uses `l` on a 0 to 100
// scale, so the styles' `min(l, 0.5)` gives 0.5% lightness, nearly black. They
// multiply the numbers in such expressions by --oklch-l, which this raises to 100
// there. Import it before the app mounts.
// Electron ships modern Chromium where the specified 0..1 scale is always used,
// so skip the synchronous style probe there.
if (!process.env.IS_ELECTRON) {
  const probe = document.createElement('i')
  probe.style.color = 'oklch(from oklch(0.5 0 0) calc(l + 0.25) 0 0)'
  document.documentElement.append(probe)
  const lightness = Number(/oklch\(([\d.]+)/.exec(getComputedStyle(probe).color)?.[1])
  probe.remove()
  // The specified scale gives 0.75, the older one (50 + 0.25)%.
  if (lightness < 0.6) document.documentElement.style.setProperty('--oklch-l', '100')
}
