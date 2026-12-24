import { mount } from './src/map'
import { iceMap } from './src/src/scene/maps'
;(window as any).mountOnce = (el: HTMLElement) => mount(el, iceMap, () => {})
