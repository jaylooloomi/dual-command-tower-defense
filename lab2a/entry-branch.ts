import { run } from './runner'
import { mount } from './src/map'
import { iceMap } from './src/src/scene/maps'
import { lanePositionWorld, laneHeading } from './src/src/scene/coords'
run({ mount: (el, onPad) => mount(el, iceMap, onPad), lanePositionWorld: (l, p) => lanePositionWorld(iceMap, l, p), laneHeading: (l, p) => laneHeading(iceMap, l, p) })
