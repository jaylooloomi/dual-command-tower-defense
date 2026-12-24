import { mount } from './src/map'
;(window as any).mountOnce = (el: HTMLElement) => mount(el, () => {})
