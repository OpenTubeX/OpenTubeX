// Components that `_scripts/rspack/headlessVueLoader.js` compiles without their template.
declare module '*.vue?headless' {
  const component: import('vue').Component
  export default component
}
