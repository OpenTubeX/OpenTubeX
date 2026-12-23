// themes.css sets the selection colors on the body, and highlight inheritance
// passes them on. A rule for every element makes each theme change restyle more,
// and on the root element it makes Chromium restyle the whole document as each
// view transition starts and ends. Engines without highlight inheritance, such
// as Chromium before 134, need that rule, which this class turns on. Import this
// before the app mounts.
if (!process.env.IS_ELECTRON) {
  const sheet = new CSSStyleSheet()
  sheet.replaceSync('.highlightProbe::selection { background-color: rgb(1 2 3); }')
  document.adoptedStyleSheets = [...document.adoptedStyleSheets, sheet]
  const probe = document.createElement('i')
  probe.className = 'highlightProbe'
  const child = document.createElement('i')
  probe.append(child)
  document.documentElement.append(probe)
  const inherited = getComputedStyle(child, '::selection').backgroundColor === 'rgb(1, 2, 3)'
  probe.remove()
  document.adoptedStyleSheets = document.adoptedStyleSheets.filter(adopted => adopted !== sheet)
  if (!inherited) document.documentElement.classList.add('noHighlightInheritance')
}
