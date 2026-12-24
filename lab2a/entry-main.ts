import { run } from './runner'
import { mount } from './src/map'
import { lanePositionWorld, laneHeading } from './src/src/scene/coords'
run({ mount: (el, onPad) => mount(el, onPad), lanePositionWorld: (l, p) => lanePositionWorld(l, p), laneHeading: (l, p) => laneHeading(l, p) })
